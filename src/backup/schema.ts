import { z } from "zod";
import { annotationSchema, bundleSchema, consistent, digest } from "../local/library.js";
import { storedCategoryEventSchema } from "../categories/schema.js";
import { categoryIntegrity, replayCategories } from "../categories/repository.js";
import { LocalError } from "../local/errors.js";

export const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
export const MAX_INVOICES = 500;
export const MAX_EVENTS = 50_000;
export const backupIdSchema = z.string().uuid();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const invoiceSnapshotSchema = z.strictObject({ bundle: bundleSchema, reviews: z.array(annotationSchema).max(MAX_EVENTS) });
export const backupPayloadSchema = z.strictObject({
  version: z.literal(1), kind: z.literal("fatulio-local-backup"), createdAt: z.iso.datetime(),
  invoices: z.array(invoiceSnapshotSchema).max(MAX_INVOICES),
  categories: z.array(storedCategoryEventSchema).max(MAX_EVENTS),
  manifest: z.strictObject({
    algorithm: z.literal("SHA-256"), invoiceCount: z.number().int().nonnegative(), reviewCount: z.number().int().nonnegative(), categoryEventCount: z.number().int().nonnegative(),
    invoices: z.array(z.strictObject({ id: z.string().regex(/^[a-f0-9]{64}$/), hash })).max(MAX_INVOICES), categoriesHash: hash,
  }),
});
export const backupSchema = backupPayloadSchema.extend({ integrity: hash });
export type BackupPackage = z.infer<typeof backupSchema>;
export type InvoiceSnapshot = z.infer<typeof invoiceSnapshotSchema>;

/** Valida o pacote inteiro antes de qualquer restauração, sem usar caminhos do conteúdo. */
export function validateBackup(input: unknown): BackupPackage {
  try {
    const value = backupSchema.parse(input);
    const { integrity, ...payload } = value;
    if (digest(payload) !== integrity || value.manifest.invoiceCount !== value.invoices.length ||
        value.manifest.categoryEventCount !== value.categories.length || digest(value.categories) !== value.manifest.categoriesHash) throw new Error();
    const reviewCount = value.invoices.reduce((sum, snapshot) => sum + snapshot.reviews.length, 0);
    if (reviewCount > MAX_EVENTS || value.manifest.reviewCount !== reviewCount || value.manifest.invoices.length !== value.invoices.length) throw new Error();
    const invoices = new Map<string, InvoiceSnapshot>();
    const reviewIds = new Set<string>();
    for (const [index, snapshot] of value.invoices.entries()) {
      const { bundle, reviews } = snapshot;
      if (invoices.has(bundle.id) || !consistent(bundle.report, bundle.audit) || bundle.integrity !== digest({ report: bundle.report, audit: bundle.audit }) ||
          value.manifest.invoices[index]?.id !== bundle.id || value.manifest.invoices[index]?.hash !== digest(snapshot)) throw new Error();
      const sources = new Set(bundle.audit.lines.map(line => line.sourceId));
      for (const review of reviews) {
        if (review.id !== review.id.toLowerCase() || reviewIds.has(review.id) || !sources.has(review.sourceId)) throw new Error();
        reviewIds.add(review.id);
      }
      invoices.set(bundle.id, snapshot);
    }
    const events = value.categories.map(stored => {
      if (stored.integrity !== categoryIntegrity(stored.event)) throw new Error();
      if (stored.event.type === "ASSIGN") {
        const assignment = stored.event.assignment;
        const invoice = invoices.get(assignment.invoiceId)?.bundle.report.financial;
        if (!invoice) throw new Error();
        const purchases = new Set(invoice.transactions.flatMap((transaction, index) => transaction.type === "PURCHASE" ? [invoice.transactionMeta[index]?.sourceId] : []));
        if (!assignment.sourceIds.every(sourceId => purchases.has(sourceId))) throw new Error();
      }
      return stored.event;
    });
    replayCategories(events);
    return value;
  } catch { throw new LocalError("INVALID_BACKUP"); }
}

export function backupSummary(value: BackupPackage) {
  return { createdAt: value.createdAt, invoiceCount: value.invoices.length, reviewCount: value.manifest.reviewCount, categoryEventCount: value.categories.length };
}
