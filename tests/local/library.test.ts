import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { extractPdfText } from "../../src/pdf/index.js";
import { parseItauInvoiceWithAudit, buildItauAuditReport, type ItauAuditReport } from "../../src/institutions/itau/index.js";
import { buildParseReport, type ParseReport } from "../../src/cli/parse-report.js";
import { InvoiceLibrary } from "../../src/local/library.js";
import { importInvoice, publicError } from "../../src/local/import.js";

const temporaryRoot = resolve("tmp");
let root: string;
let bytes: Buffer;
let report: ParseReport;
let audit: ItauAuditReport;
beforeAll(async () => {
  bytes = await readFile("tests/fixtures/synthetic/itau-like/itau-like-invoice.pdf");
  const extracted = await extractPdfText(bytes, { password: "senha-ficticia-itau-like-02" });
  const parsed = parseItauInvoiceWithAudit(extracted);
  report = buildParseReport(extracted, parsed.outcome, { includeText: false });
  audit = buildItauAuditReport(parsed.audit);
});
beforeEach(async () => { await mkdir(temporaryRoot, { recursive: true }); root = await mkdtemp(join(temporaryRoot, "local-library-test-")); });
afterEach(async () => {
  if (dirname(root) !== temporaryRoot || !basename(root).startsWith("local-library-test-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});

describe("biblioteca privada", () => {
  it("ordena vencimentos entre anos, independente da importação; sem data ao final e empate estável", async () => {
    const library = new InvoiceLibrary(root);
    const records = [];
    for (const [index, dueDate] of ["2026-01-15", "2025-12-15", null, "2026-02-15", "2026-01-15"].entries()) {
      const changed = structuredClone(report);
      changed.financial!.summary.dueDate = dueDate === null ? null : { ...changed.financial!.summary.dueDate!, iso: dueDate };
      const saved = await library.save(Buffer.from(`documento fictício ${index}`), changed, audit);
      records.push({ id: saved.invoice.id, dueDate });
    }
    const januaryIds = records.filter(item => item.dueDate === "2026-01-15").map(item => item.id).sort();
    const invoices = (await library.list()).invoices;
    expect(invoices.map(item => item.dueDate)).toEqual(["2026-02-15", "2026-01-15", "2026-01-15", "2025-12-15", null]);
    expect(invoices.slice(1, 3).map(item => item.id)).toEqual(januaryIds);
  });
  it("publica par consistente, reabre após reinício e não guarda PDF, senha ou texto opcional", async () => {
    const saved = await new InvoiceLibrary(root).save(bytes, report, audit);
    expect(saved.duplicate).toBe(false);
    const reopened = await new InvoiceLibrary(root).get(saved.invoice.id);
    expect(reopened.report).toEqual(report);
    expect(reopened.audit).toEqual(audit);
    expect(reopened.report.includesText).toBe(false);
    expect(await readdir(root)).toEqual([saved.invoice.id]);
    expect(await readdir(join(root, saved.invoice.id))).toEqual(["bundle.json"]);
    expect(await readFile(join(root, saved.invoice.id, "bundle.json"), "utf8")).not.toContain("senha-ficticia-itau-like-02");
  });
  it("reimportação retorna original; não remove transações com valores iguais", async () => {
    const library = new InvoiceLibrary(root);
    const first = await library.save(bytes, report, audit);
    const second = await library.save(bytes, report, audit);
    expect(second.duplicate).toBe(true);
    expect(second.invoice).toEqual(first.invoice);
    expect(second.invoice.report.financial?.transactions.length).toBe(report.financial?.transactions.length);
    expect((await library.list()).invoices).toHaveLength(1);
  });
  it("anotações preservam original e incompletude e mantêm histórico vinculado à origem", async () => {
    const library = new InvoiceLibrary(root);
    const { invoice } = await library.save(bytes, report, audit);
    const original = await readFile(join(root, invoice.id, "bundle.json"), "utf8");
    const sourceId = audit.lines[0]!.sourceId;
    await library.annotate(invoice.id, { sourceId, note: "Conferido no documento", checked: true });
    await library.annotate(invoice.id, { sourceId, note: "Reabrir conferência", checked: false });
    const reopened = await new InvoiceLibrary(root).get(invoice.id);
    expect(reopened.reviews.map(r => r.checked)).toEqual([true, false]);
    expect(reopened.report.financial?.completeness).toBe("INCOMPLETE");
    expect(await readFile(join(root, invoice.id, "bundle.json"), "utf8")).toBe(original);
  });
  it("não aceita anotação com fonte inexistente ou campos financeiros", async () => {
    const library = new InvoiceLibrary(root);
    const { invoice } = await library.save(bytes, report, audit);
    await expect(library.annotate(invoice.id, { sourceId: "p99-LEFT-l1", note: "", checked: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(library.annotate(invoice.id, { sourceId: audit.lines[0]!.sourceId, note: "", checked: true, amountCents: 1 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
  it("recusa caminhos e arquivos incompletos, sem apresentar temporários como faturas", async () => {
    const library = new InvoiceLibrary(root);
    await expect(library.get("../segredo")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await mkdir(join(root, ".pending-abandoned"));
    const brokenId = "a".repeat(64);
    await mkdir(join(root, brokenId));
    expect(await library.list()).toEqual({ invoices: [], unavailableCount: 1 });
    await expect(library.get(brokenId)).rejects.toMatchObject({ code: "CORRUPT_RECORD" });
  });
  it("detecta adulteração do bundle sem revelar conteúdo na mensagem pública", async () => {
    const library = new InvoiceLibrary(root);
    const { invoice } = await library.save(bytes, report, audit);
    const path = join(root, invoice.id, "bundle.json");
    const bundle = JSON.parse(await readFile(path, "utf8"));
    bundle.report.financial.transactions[0].description = "segredo-adulterado";
    await writeFile(path, JSON.stringify(bundle));
    await expect(library.get(invoice.id)).rejects.toMatchObject({ code: "CORRUPT_RECORD" });
    expect((await library.list()).unavailableCount).toBe(1);
    expect(publicError(new Error("senha e caminho privados"))).toEqual({ code: "INTERNAL_ERROR", message: "Não foi possível concluir a operação local.", status: 500 });
  });
  it("falha de armazenamento não publica uma importação parcial", async () => {
    const blocked = join(root, "arquivo");
    await writeFile(blocked, "");
    await expect(new InvoiceLibrary(blocked).save(bytes, report, audit)).rejects.toMatchObject({ code: "STORAGE_ERROR" });
    expect(await readdir(root)).toEqual(["arquivo"]);
  });
  it("recusa import/audit incoerentes antes da publicação", async () => {
    await expect(new InvoiceLibrary(root).save(bytes, { ...report, includesText: true }, audit)).rejects.toBeDefined();
    expect(await readdir(root)).toEqual([]);
  });
  it("recusa vínculo de compra com uma linha informativa mesmo com contagens iguais", async () => {
    const changed = structuredClone(report);
    changed.financial!.transactionMeta[0]!.sourceId = audit.lines.find(line => line.classification === "IGNORED_BY_RULE")!.sourceId;
    await expect(new InvoiceLibrary(root).save(bytes, changed, audit)).rejects.toMatchObject({ code: "CORRUPT_RECORD" });
    expect(await readdir(root)).toEqual([]);
  });
  it("recusa PDF acima do limite antes da extração ou escrita", async () => {
    await expect(importInvoice(new InvoiceLibrary(root), new Uint8Array(20 * 1024 * 1024 + 1))).rejects.toMatchObject({ code: "TOO_LARGE" });
    expect(await readdir(root)).toEqual([]);
  });
  it("senha incorreta e PDF corrompido não criam faturas", async () => {
    const library = new InvoiceLibrary(root);
    await expect(importInvoice(library, bytes, "incorreta")).rejects.toMatchObject({ code: "PASSWORD_INCORRECT" });
    await expect(importInvoice(library, Buffer.from("não é PDF"))).rejects.toMatchObject({ code: "CORRUPT_DOCUMENT" });
    expect((await library.list()).invoices).toEqual([]);
  });
});
