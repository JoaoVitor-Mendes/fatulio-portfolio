import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, lstat, readdir, rename, unlink, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { parseReportSchema, type ParseReport } from "../cli/parse-report.js";
import { ItauAuditReportSchema, type ItauAuditReport } from "../institutions/itau/index.js";
import { LocalError } from "./errors.js";

const idSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const annotationInputSchema = z.strictObject({
  sourceId: z.string().regex(/^p\d+-(LEFT|RIGHT|FULL)-l\d+$/),
  note: z.string().trim().max(2000),
  checked: z.boolean(),
});
export const annotationSchema = annotationInputSchema.extend({
  id: z.string().uuid(), createdAt: z.iso.datetime(),
});
export type AnnotationInput = z.infer<typeof annotationInputSchema>;
export type Annotation = z.infer<typeof annotationSchema>;
export const bundleSchema = z.strictObject({
  version: z.literal(1), id: idSchema, importedAt: z.iso.datetime(),
  report: parseReportSchema, audit: ItauAuditReportSchema,
  integrity: z.string().regex(/^[a-f0-9]{64}$/),
});
export interface StoredInvoice {
  id: string; importedAt: string; report: ParseReport; audit: ItauAuditReport; reviews: Annotation[];
}
export interface InvoiceSummary {
  id: string; importedAt: string; dueDate: string | null; status: string;
  purchases: number; pending: number; metadataReviewRequired: boolean;
}
export function digest(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
export function consistent(report: ParseReport, audit: ItauAuditReport): boolean {
  const f = report.financial;
  if (!f || f.completeness === undefined || report.includesText || audit.totals.transactions !== f.transactions.length ||
    audit.totals.pending !== f.pending.length || audit.totals.ignored !== f.ignored.length ||
    audit.totals.physicalLines !== f.classificationDiagnostics.totals.inputLines ||
    audit.totals.futureProjections !== f.futureInstallments.items.length) return false;
  const sources = new Map(audit.lines.map(line => [line.sourceId, line]));
  return f.transactionMeta.every(meta => {
    const line = meta.sourceId === undefined ? undefined : sources.get(meta.sourceId);
    return line !== undefined && line.classification === "TRANSACTION" && line.page === meta.page &&
      line.column === meta.column && line.section === meta.section &&
      (meta.supplementalSourceIds ?? []).every(source => sources.has(source));
  });
}
/** Leitura limitada também para arquivos adulterados no disco. */
export async function boundedRead(path: string, limit = 64 * 1024 * 1024): Promise<string> {
  if ((await lstat(path)).isSymbolicLink()) throw new LocalError("CORRUPT_RECORD");
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new LocalError("CORRUPT_RECORD");
    const buffer = Buffer.alloc(Math.min(stat.size + 1, limit + 1));
    let size = 0;
    while (size < buffer.length) {
      const result = await handle.read(buffer, size, buffer.length - size, null);
      if (!result.bytesRead) break;
      size += result.bytesRead;
    }
    if (size > limit || size > stat.size) throw new LocalError("CORRUPT_RECORD");
    return buffer.subarray(0, size).toString("utf8");
  } finally { await handle.close(); }
}

/** Bundle imutável publicado por rename; revisões são eventos separados e versionados. */
export class InvoiceLibrary {
  readonly root: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(root: string) { this.root = root; }
  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const next = this.queue.then(action, action);
    this.queue = next.catch(() => undefined);
    return next;
  }
  async save(bytes: Uint8Array, reportInput: ParseReport, auditInput: ItauAuditReport): Promise<{ invoice: StoredInvoice; duplicate: boolean }> {
    return this.serialize(async () => {
      const report = parseReportSchema.parse(reportInput);
      const audit = ItauAuditReportSchema.parse(auditInput);
      if (!consistent(report, audit)) throw new LocalError("CORRUPT_RECORD");
      const id = createHash("sha256").update(bytes).digest("hex");
      try { await mkdir(this.root, { recursive: true, mode: 0o700 }); }
      catch { throw new LocalError("STORAGE_ERROR"); }
      try { return { invoice: await this.get(id), duplicate: true }; }
      catch (error) { if (!(error instanceof LocalError) || error.code !== "NOT_FOUND") throw error; }
      const temporary = join(this.root, `.pending-${randomUUID()}`);
      const importedAt = new Date().toISOString();
      try {
        await mkdir(temporary, { mode: 0o700 });
        const bundle = bundleSchema.parse({ version: 1, id, importedAt, report, audit, integrity: digest({ report, audit }) });
        await writeFile(join(temporary, "bundle.json"), JSON.stringify(bundle), { flag: "wx", mode: 0o600 });
        // Leitura e validação antes da publicação; diretórios .pending nunca aparecem no histórico.
        bundleSchema.parse(JSON.parse(await boundedRead(join(temporary, "bundle.json"))));
        await rename(temporary, join(this.root, id));
        return { invoice: { id, importedAt, report, audit, reviews: [] }, duplicate: false };
      } catch {
        // Remover somente o temporário criado por esta operação, sem exclusão recursiva.
        await unlink(join(temporary, "bundle.json")).catch(() => undefined);
        await rmdir(temporary).catch(() => undefined);
        throw new LocalError("STORAGE_ERROR");
      }
    });
  }
  async get(inputId: string): Promise<StoredInvoice> {
    const parsedId = idSchema.safeParse(inputId);
    if (!parsedId.success) throw new LocalError("INVALID_INPUT");
    const directory = join(this.root, parsedId.data);
    try {
      const directoryInfo = await lstat(directory);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) throw new LocalError("CORRUPT_RECORD");
      const bundle = bundleSchema.parse(JSON.parse(await boundedRead(join(directory, "bundle.json"))));
      if (bundle.id !== parsedId.data || bundle.integrity !== digest({ report: bundle.report, audit: bundle.audit }) ||
        !consistent(bundle.report, bundle.audit)) throw new LocalError("CORRUPT_RECORD");
      const entries = await readdir(directory, { withFileTypes: true });
      const reviews: Annotation[] = [];
      for (const entry of entries) {
        if (!/^review-[a-f0-9-]{36}\.json$/.test(entry.name)) continue;
        if (!entry.isFile()) throw new LocalError("CORRUPT_RECORD");
        const review = annotationSchema.parse(JSON.parse(await boundedRead(join(directory, entry.name), 16 * 1024)));
        if (entry.name !== `review-${review.id}.json` || !bundle.audit.lines.some(line => line.sourceId === review.sourceId)) {
          throw new LocalError("CORRUPT_RECORD");
        }
        reviews.push(review);
      }
      reviews.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      return { id: bundle.id, importedAt: bundle.importedAt, report: bundle.report, audit: bundle.audit, reviews };
    } catch (error) {
      if (error instanceof LocalError) throw error;
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        // Um diretório existente sem bundle é corrupção, não uma fatura ausente.
        try { await readdir(directory); } catch { throw new LocalError("NOT_FOUND"); }
      }
      throw new LocalError("CORRUPT_RECORD");
    }
  }
  async list(): Promise<{ invoices: InvoiceSummary[]; unavailableCount: number }> {
    let entries;
    try { entries = await readdir(this.root, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { invoices: [], unavailableCount: 0 };
      throw new LocalError("STORAGE_ERROR");
    }
    const invoices: InvoiceSummary[] = [];
    let unavailableCount = 0;
    for (const entry of entries) {
      if (!idSchema.safeParse(entry.name).success) continue;
      if (!entry.isDirectory()) { unavailableCount++; continue; }
      try {
        const invoice = await this.get(entry.name);
        const f = invoice.report.financial!;
        invoices.push({ id: invoice.id, importedAt: invoice.importedAt, dueDate: f.summary.dueDate?.iso ?? null,
          status: f.completeness ?? "INCOMPLETE", purchases: f.transactions.filter(t => t.type === "PURCHASE").length,
          pending: f.pending.length, metadataReviewRequired: f.metadataReviewRequired ?? false });
      } catch { unavailableCount++; }
    }
    invoices.sort((a, b) => (b.dueDate ?? "").localeCompare(a.dueDate ?? "") || a.id.localeCompare(b.id));
    return { invoices, unavailableCount };
  }
  async annotate(id: string, input: unknown): Promise<Annotation> {
    return this.serialize(async () => {
      const parsed = annotationInputSchema.safeParse(input);
      if (!parsed.success) throw new LocalError("INVALID_INPUT");
      const invoice = await this.get(id);
      if (!invoice.audit.lines.some(line => line.sourceId === parsed.data.sourceId)) throw new LocalError("INVALID_INPUT");
      const previousTime = invoice.reviews.at(-1)?.createdAt;
      const timestamp = Math.max(Date.now(), previousTime === undefined ? 0 : Date.parse(previousTime) + 1);
      const review = annotationSchema.parse({ ...parsed.data, id: randomUUID(), createdAt: new Date(timestamp).toISOString() });
      const directory = join(this.root, id);
      const temporary = join(directory, `.review-${review.id}.tmp`);
      try {
        await writeFile(temporary, JSON.stringify(review), { flag: "wx", mode: 0o600 });
        await rename(temporary, join(directory, `review-${review.id}.json`));
      } catch {
        await unlink(temporary).catch(() => undefined);
        throw new LocalError("STORAGE_ERROR");
      }
      return review;
    });
  }
}
