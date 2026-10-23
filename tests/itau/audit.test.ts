import { describe, expect, it } from "vitest";
import {
  buildItauAuditReport,
  formatItauAuditSummary,
  parseSerializedItauAuditReport,
  serializeItauAuditReport,
  ItauAuditReportSchema,
} from "../../src/institutions/itau/audit.js";
import { parseItauInvoice, parseItauInvoiceWithAudit } from "../../src/institutions/itau/index.js";
import { geometricItauExtraction } from "../fixtures/synthetic/itau-geometric.js";

describe("auditoria sintética Itaú", () => {
  it("vincula uma origem física a cada classificação lógica", () => {
    const result = parseItauInvoiceWithAudit(geometricItauExtraction);
    expect(result.outcome.ok).toBe(true);
    const report = buildItauAuditReport(result.audit);
    if (result.outcome.ok) {
      expect(result.outcome).toEqual(parseItauInvoice(geometricItauExtraction));
      expect(report.totals.transactions).toBe(result.outcome.value.transactions.length);
      expect(report.totals.pending).toBe(result.outcome.value.pending.length);
      expect(report.totals.futureProjections).toBe(result.outcome.value.futureInstallments.items.length);
      expect(report.totals.ignored).toBe(result.outcome.value.ignored.length);
      expect(report.totals.physicalLines).toBe(result.outcome.value.classificationDiagnostics.totals.inputLines);
    }

    expect(report.totals.physicalLines).toBe(result.audit.lines.length);
    expect(report.lines.map((line) => line.sourceId)).toHaveLength(new Set(report.lines.map((line) => line.sourceId)).size);
    expect(report.lines).toContainEqual(expect.objectContaining({
      sourceId: "p2-LEFT-l7",
      page: 2,
      column: "LEFT",
      section: "PURCHASES",
      classification: "TRANSACTION",
      text: "03/02 COMPRA COLUNA ESQUERDA 20,00",
    }));
    expect(report.groups).toContainEqual(expect.objectContaining({
      page: 2,
      column: "LEFT",
      section: "PURCHASES",
      physicalLines: expect.any(Number),
      transactions: expect.any(Number),
    }));
  });

  it("conta fragmentos do extrator como uma linha física e não como lançamentos separados", () => {
    const fragmented = structuredClone(geometricItauExtraction);
    const items = fragmented.pages[1]!.items;
    const index = items.findIndex((item) => item.text === "03/02 COMPRA COLUNA ESQUERDA 20,00");
    const source = items[index]!;
    items.splice(index, 1,
      { x: source.x, y: source.y, text: "03/02 COMPRA COLUNA ESQUERDA" },
      { x: source.x + 120, y: source.y, text: "20,00" },
    );
    const result = parseItauInvoiceWithAudit(fragmented);
    expect(result.outcome.ok).toBe(true);
    const report = buildItauAuditReport(result.audit);
    const matching = report.lines.filter((line) => line.text === "03/02 COMPRA COLUNA ESQUERDA 20,00");

    expect(matching).toHaveLength(1);
    const original = parseItauInvoice(geometricItauExtraction);
    expect(original.ok).toBe(true);
    if (original.ok) expect(report.totals.transactions).toBe(original.value.transactions.length);
  });

  it("marca texto reconstruído exatamente repetido sem deduplicar compras", () => {
    const duplicate = structuredClone(geometricItauExtraction);
    const original = duplicate.pages[1]!.items.find((item) => item.text === "03/02 COMPRA COLUNA ESQUERDA 20,00")!;
    duplicate.pages[1]!.items.push({ ...original, y: original.y - 30 });
    const result = parseItauInvoiceWithAudit(duplicate);
    expect(result.outcome.ok).toBe(true);
    const report = buildItauAuditReport(result.audit);

    const purchases = report.lines.filter((line) => line.text === original.text && line.classification === "TRANSACTION");
    expect(purchases).toHaveLength(2);
    expect(purchases.filter((line) => line.possibleDuplicateOf !== null)).toHaveLength(1);
    expect(report.totals.possibleDuplicates).toBe(1);
  });

  it("não considera equivalência Unicode como igualdade textual exata", () => {
    const trace = parseItauInvoiceWithAudit(geometricItauExtraction).audit;
    const purchase = trace.lines.find((line) => line.section === "PURCHASES" && line.classification === "TRANSACTION");
    const other = trace.lines.find((line) =>
      line.section === "PURCHASES" && line.classification === "TRANSACTION" && line.sourceId !== purchase?.sourceId);
    expect(purchase).toBeDefined();
    expect(other).toBeDefined();
    const changed = structuredClone(trace);
    const target = changed.lines.find((line) => line.sourceId === other?.sourceId)!;
    target.text = (purchase?.text ?? "").replace(/^03\/02/u, "０３/０２");
    expect(buildItauAuditReport(changed).totals.possibleDuplicates).toBe(0);
  });

  it("identifica pendências na seção de compras como candidatas não reconhecidas", () => {
    const result = parseItauInvoiceWithAudit(geometricItauExtraction);
    const report = buildItauAuditReport(result.audit);
    expect(report.lines).toContainEqual(expect.objectContaining({
      page: 2,
      column: "LEFT",
      section: "PURCHASES",
      classification: "PENDING",
      reasonCode: "MISSING_AMOUNT",
      unrecognizedPurchaseCandidate: true,
    }));
  });

  it("serializa e revalida o sidecar, rejeitando contagens adulteradas", () => {
    const report = buildItauAuditReport(parseItauInvoiceWithAudit(geometricItauExtraction).audit);
    const json = serializeItauAuditReport(report);
    expect(parseSerializedItauAuditReport(json)).toEqual(report);
    expect(ItauAuditReportSchema.safeParse({
      ...report,
      totals: { ...report.totals, physicalLines: report.totals.physicalLines + 1 },
    }).success).toBe(false);
  });

  it("resume agrupamentos e rastreabilidade sem imprimir conteúdo financeiro", () => {
    const report = buildItauAuditReport(parseItauInvoiceWithAudit(geometricItauExtraction).audit);
    const summary = formatItauAuditSummary(report);
    expect(summary).toContain("TRANSACTIONS_BY_PAGE_COLUMN_SECTION ");
    expect(summary).toContain("p2|LEFT|PURCHASES=1");
    expect(summary).toContain("PENDING_BY_PAGE_COLUMN_SECTION_REASON p2|LEFT|PURCHASES|MISSING_AMOUNT=1");
    expect(summary).toContain("INFORMATIONAL_BY_PAGE_COLUMN_SECTION_CODE ");
    expect(summary).toContain("p2|LEFT|PURCHASES|STRUCTURAL_HEADER=2");
    expect(summary).toContain("POSSIBLE_DUPLICATES=");
    expect(summary).toContain("COVERAGE physical_lines=");
    expect(summary).toContain("TRACEABILITY unique_source_ids=");
    expect(summary).not.toContain("COMPRA COLUNA");
    expect(summary).not.toMatch(/\d+,\d{2}/u);
  });
});
