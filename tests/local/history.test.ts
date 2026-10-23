import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { buildHistoryPdf } from "../fixtures/synthetic/itau-history.js";
import { InvoiceLibrary } from "../../src/local/library.js";
import { importInvoice } from "../../src/local/import.js";
import { CategoryRepository } from "../../src/categories/repository.js";
import { buildDashboard } from "../../src/analytics/dashboard.js";

const parent = resolve("tmp"); let root: string;
beforeEach(async () => { await mkdir(parent, { recursive: true }); root = await mkdtemp(join(parent, "history-test-")); });
afterEach(async () => {
  if (dirname(root) !== parent || !basename(root).startsWith("history-test-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});
describe("histórico multi-PDF real sintético", () => {
  it("preserva competências, compras iguais, categorias e origem após reimportar e reiniciar", async () => {
    const library = new InvoiceLibrary(root), categories = new CategoryRepository(library);
    const bytes = await buildHistoryPdf("january");
    const january = (await importInvoice(library, bytes)).invoice;
    const february = (await importInvoice(library, await buildHistoryPdf("february"))).invoice;
    const original = await readFile(join(root, january.id, "bundle.json"), "utf8");
    expect(january.report.financial!.transactions).toHaveLength(3);
    const first = january.report.financial!.transactionMeta[0]!.sourceId!;
    const sameSource = february.report.financial!.transactionMeta[0]!.sourceId!;
    expect(first).toBe(sameSource);
    await categories.classify({ invoiceId: january.id, sourceIds: [first], categoryId: "cat-food" });
    await categories.classify({ invoiceId: february.id, sourceIds: [sameSource], categoryId: "cat-transport" });
    await library.annotate(january.id, { sourceId: first, note: "Conferência sintética", checked: true });
    expect((await importInvoice(library, bytes)).duplicate).toBe(true);
    const reopened = new InvoiceLibrary(root), state = await new CategoryRepository(reopened).state();
    const invoices = await Promise.all((await reopened.list()).invoices.map(item => reopened.get(item.id)));
    const result = buildDashboard(invoices, state, {});
    expect(result.totals.purchaseCents).toBe(8000);
    expect(result.months).toEqual([{ competence: "2026-01", count: 3, amountCents: 3000 }, { competence: "2026-02", count: 2, amountCents: 5000 }]);
    expect(result.purchases.filter(item => item.description === "COMPRA FICTICIA IGUAL")).toHaveLength(4);
    expect(buildDashboard(invoices, state, { categoryId: "cat-food" }).purchases.map(item => item.invoiceId)).toEqual([january.id]);
    expect(buildDashboard(invoices, state, { categoryId: "cat-transport" }).purchases.map(item => item.invoiceId)).toEqual([february.id]);
    expect((await reopened.get(january.id)).reviews).toHaveLength(1);
    expect((await reopened.get(february.id)).reviews).toHaveLength(0);
    for (const purchase of result.purchases) expect(invoices.find(item => item.id === purchase.invoiceId)!.audit.lines.some(line => line.sourceId === purchase.sourceId && line.classification === "TRANSACTION")).toBe(true);
    expect(await readFile(join(root, january.id, "bundle.json"), "utf8")).toBe(original);
  });
  it("documentos distintos com mesmo vencimento avisam sem fusão; ausência de data é explícita", async () => {
    const library = new InvoiceLibrary(root);
    const invoices = [];
    for (const variant of ["january", "february", "january-copy", "unknown"] as const) invoices.push((await importInvoice(library, await buildHistoryPdf(variant))).invoice);
    expect(new Set(invoices.map(invoice => invoice.id)).size).toBe(4);
    const categories = await new CategoryRepository(library).state();
    expect(buildDashboard(invoices, categories, {}).scope.overlappingDueDates).toEqual(["2026-01-15"]);
    expect(buildDashboard(invoices, categories, {}).totals.purchaseCents).toBe(14000);
    const selected = buildDashboard(invoices, categories, { invoiceIds: invoices.slice(0, 2).map(invoice => invoice.id) });
    expect(selected.totals.purchaseCents).toBe(8000); expect(selected.scope.overlappingDueDates).toEqual([]);
    expect(buildDashboard(invoices, categories, { invoiceIds: [] }).totals.purchaseCount).toBe(0);
    const unknown = buildDashboard(invoices, categories, { competence: "UNKNOWN" });
    expect(unknown.totals.purchaseCents).toBe(3000); expect(unknown.scope.missingCompetenceCount).toBe(1);
  });
});
