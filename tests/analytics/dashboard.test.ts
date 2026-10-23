import { beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { extractPdfText } from "../../src/pdf/index.js";
import { buildItauAuditReport, parseItauInvoiceWithAudit } from "../../src/institutions/itau/index.js";
import { buildParseReport } from "../../src/cli/parse-report.js";
import type { StoredInvoice } from "../../src/local/library.js";
import { initialCategories, assignmentKey, type CategoryState } from "../../src/categories/schema.js";
import { buildDashboard } from "../../src/analytics/dashboard.js";

let invoice: StoredInvoice;
function state(): CategoryState { return { categories: initialCategories(), assignments: {}, revision: 0 }; }
beforeAll(async () => {
  const bytes = await readFile("tests/fixtures/synthetic/itau-like/itau-like-invoice.pdf");
  const extracted = await extractPdfText(bytes, { password: "senha-ficticia-itau-like-02" });
  const parsed = parseItauInvoiceWithAudit(extracted);
  invoice = { id: "a".repeat(64), importedAt: "2026-10-17T12:00:00.000Z", reviews: [],
    report: buildParseReport(extracted, parsed.outcome, { includeText: false }), audit: buildItauAuditReport(parsed.audit) };
});

describe("indicadores ADR-005", () => {
  it("compras brutas incluem parcela do ciclo; excluem pagamentos/créditos/encargos/IOF/projeções", () => {
    const result = buildDashboard([invoice], state(), {});
    // Referência manual: 13 compras da fixture; parcela 3/10 vale 25.000 centavos, não 250.000.
    expect(result.totals).toEqual({ purchaseCents: 241498, purchaseCount: 13, uncategorizedCents: 241498, uncategorizedCount: 13 });
    expect(result.categories).toMatchObject([{ id: null, amountCents: 241498, shareBasisPoints: 10000 }]);
    expect(result.months).toEqual([{ competence: "2025-03", count: 13, amountCents: 241498 }]);
    expect(result.scope.partial).toBe(true);
    expect(invoice.report.financial!.completeness).toBe("INCOMPLETE");
  });
  it("categorias particionam exatamente o mesmo conjunto da lista, incluindo Sem categoria", () => {
    const categories = state();
    const index = invoice.report.financial!.transactions.findIndex(t => t.description === "LOJA EXEMPLO 01");
    categories.assignments[assignmentKey(invoice.id, invoice.report.financial!.transactionMeta[index]!.sourceId!)] = "cat-food";
    const result = buildDashboard([invoice], categories, {});
    expect(result.categories.find(group => group.id === "cat-food")?.amountCents).toBe(12345);
    expect(result.totals.uncategorizedCents).toBe(229153);
    expect(result.categories.reduce((sum, group) => sum + group.amountCents, 0)).toBe(241498);
    const filtered = buildDashboard([invoice], categories, { categoryId: "cat-food" });
    expect(filtered.purchases.map(purchase => purchase.description)).toEqual(["LOJA EXEMPLO 01"]);
    expect(filtered.totals.purchaseCents).toBe(12345);
    expect(buildDashboard([invoice], categories, { categoryId: "UNCATEGORIZED" }).totals.purchaseCount).toBe(12);
  });
  it("usa mês do vencimento e permite filtrar competência/fatura sem inferir mês da compra", () => {
    const second = structuredClone(invoice); second.id = "b".repeat(64);
    second.report.financial!.summary.dueDate!.iso = "2025-04-10";
    expect(buildDashboard([invoice, second], state(), {}).months.map(month => month.competence)).toEqual(["2025-03", "2025-04"]);
    expect(buildDashboard([invoice, second], state(), { competence: "2025-04" }).purchases.every(row => row.invoiceId === second.id)).toBe(true);
    expect(buildDashboard([invoice, second], state(), { invoiceIds: [invoice.id] }).totals.purchaseCents).toBe(241498);
    expect(buildDashboard([invoice, second], state(), { invoiceIds: [] }).totals.purchaseCents).toBe(0);
  });
  it("competência ausente não vira data estimada nem impede que a compra apareça", () => {
    const missing = structuredClone(invoice); missing.report.financial!.summary.dueDate = null;
    const result = buildDashboard([missing], state(), { competence: "UNKNOWN" });
    expect(result.months[0]?.competence).toBe("UNKNOWN");
    expect(result.scope.missingCompetenceCount).toBe(1);
    expect(result.totals.purchaseCount).toBe(13);
  });
  it("mantém classificação arquivada e sinaliza faturas indisponíveis/repetição de vencimento", () => {
    const categories = state(); categories.categories[0]!.archived = true;
    const sourceId = invoice.report.financial!.transactionMeta.find((_, index) => invoice.report.financial!.transactions[index]!.type === "PURCHASE")!.sourceId!;
    categories.assignments[assignmentKey(invoice.id, sourceId)] = "cat-food";
    const second = structuredClone(invoice); second.id = "b".repeat(64);
    const result = buildDashboard([invoice, second], categories, {}, 1);
    expect(result.categories.find(group => group.id === "cat-food")?.archived).toBe(true);
    expect(result.scope.overlappingDueDates).toEqual(["2025-03-10"]);
    expect(result.scope.unavailableCount).toBe(1); expect(result.scope.partial).toBe(true);
  });
  it("conjunto vazio não divide por zero nem inventa categorias/meses", () => {
    const result = buildDashboard([], state(), {});
    expect(result.categories).toEqual([]); expect(result.months).toEqual([]);
    expect(result.totals.purchaseCount).toBe(0);
  });
  it("recusa filtro/identidade inválidos, categoria desconhecida e documento duplicado", () => {
    expect(() => buildDashboard([invoice], state(), { competence: "2025-99" })).toThrow();
    expect(() => buildDashboard([invoice], state(), { categoryId: "cat-absent" })).toThrow();
    expect(() => buildDashboard([invoice, invoice], state(), {})).toThrow();
    expect(() => buildDashboard([invoice], state(), { invoiceIds: ["b".repeat(64)] })).toThrow();
  });
  it("não arredonda soma além do limite de inteiro exato", () => {
    const large = structuredClone(invoice);
    for (const transaction of large.report.financial!.transactions) if (transaction.type === "PURCHASE") transaction.amountCents = Number.MAX_SAFE_INTEGER;
    expect(() => buildDashboard([large], state(), {})).toThrow(expect.objectContaining({ code: "TOTAL_LIMIT_EXCEEDED" }));
  });
});
