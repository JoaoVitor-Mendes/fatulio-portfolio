import { describe, expect, it } from "vitest";
import { buildItauGeometryReport, ItauGeometryReportSchema, parseSerializedItauGeometryReport, serializeItauGeometryReport } from "../../src/institutions/itau/geometry.js";
import { parseItauInvoiceWithAudit } from "../../src/institutions/itau/parse.js";
import { geometricItauExtraction } from "../fixtures/synthetic/itau-geometric.js";

function fragmented(amountX: number) {
  const extraction = structuredClone(geometricItauExtraction);
  const items = extraction.pages[1]!.items;
  const index = items.findIndex((item) => item.text === "03/02 COMPRA COLUNA ESQUERDA 20,00");
  const y = items[index]!.y;
  items.splice(index, 1,
    { x: 133, y, text: "03/02" },
    { x: 165, y: y - 0.5, text: "COMPRA COLUNA ESQUERDA" },
    { x: amountX, y: y - 1, text: "20,00" },
  );
  return extraction;
}

describe("geometria sanitizada Itaú", () => {
  it("associa DATE + DESCRIPTION + MONEY separados dentro da LEFT e preserva RIGHT", () => {
    const { outcome, audit } = parseItauInvoiceWithAudit(fragmented(280));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.transactions.filter((t) => t.description === "COMPRA COLUNA ESQUERDA")).toMatchObject([
      { amountCents: 2000, provenance: { page: 2, excerpt: "03/02 COMPRA COLUNA ESQUERDA 20,00" } },
    ]);
    expect(outcome.value.transactions.filter((t) => t.description === "COMPRA COLUNA DIREITA")).toMatchObject([{ amountCents: 3000 }]);
    const line = audit.lines.find((line) => line.text === "03/02 COMPRA COLUNA ESQUERDA 20,00")!;
    expect(line).toMatchObject({ column: "LEFT", classification: "TRANSACTION" });
    expect(new Set(audit.lines.map((line) => line.sourceId)).size).toBe(audit.lines.length);
  });

  it("reúne valor além do split por âncoras DATE + DESCRIPTION + MONEY e preserva RIGHT", () => {
    const extraction = fragmented(310);
    const report = buildItauGeometryReport(extraction);
    const page = report.pages[1]!;
    const left = page.rows.find((row) => row.classification === "TRANSACTION" && row.column === "LEFT" && row.itemIds.length === 3)!;
    expect(left.column).toBe("LEFT");
    const moneyItem = page.items.find((item) => item.x === 310 && item.tokens[0] === "MONEY")!;
    const moneyRow = page.rows.find((row) => row.itemIds.includes(moneyItem.itemId))!;
    expect(moneyRow).toBe(left);
    expect(Math.abs(left.y - moneyItem.y)).toBe(1);
    const { outcome } = parseItauInvoiceWithAudit(extraction);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const baseline = parseItauInvoiceWithAudit(geometricItauExtraction).outcome;
    if (!baseline.ok) throw new Error("Fixture inválida");
    const right = (value: typeof outcome.value) => value.transactions.filter((_, i) => value.transactionMeta[i]!.column === "RIGHT");
    expect(right(outcome.value)).toEqual(right(baseline.value));
    expect(outcome.value.transactions.filter((t) => t.description === "COMPRA COLUNA ESQUERDA")).toMatchObject([
      { amountCents: 2000, provenance: { page: 2, excerpt: "03/02 COMPRA COLUNA ESQUERDA 20,00" } },
    ]);
  });

  it("rastreia cada item exatamente uma vez, inclusive duplicados coincidentes, blanks e junção no split", () => {
    const extraction = fragmented(280);
    extraction.pages[1]!.items.push(
      { x: 290, y: 550, text: "03/02 BORDA" },
      { x: 300, y: 550, text: "65,00" },
      { x: 150, y: 400, text: "REPETIDO" },
      { x: 150, y: 400, text: "REPETIDO" },
      { x: 100, y: 300, text: " \u00a0 " },
    );
    const report = buildItauGeometryReport(extraction);
    const audit = parseItauInvoiceWithAudit(extraction).audit;
    expect(report.pages.flatMap((page) => page.rows.map((row) => row.sourceId))).toEqual(audit.lines.map((line) => line.sourceId));
    for (const page of report.pages) {
      const used = [...page.rows.flatMap((row) => row.itemIds), ...page.blankItemIds];
      expect(new Set(used).size).toBe(page.items.length);
      expect(used.length).toBe(page.items.length);
    }
    const page = report.pages[1]!;
    const crossing = page.items.find((item) => item.x === 300 && item.y === 550)!;
    expect(page.rows.find((row) => row.itemIds.includes(crossing.itemId))!.column).toBe("LEFT");
    expect(page.blankItemIds).toHaveLength(1);
  });

  it("não exporta texto, datas, valores, caminhos, hashes ou trechos; preserva posições e tipos", () => {
    const extraction = fragmented(280);
    extraction.pages[1]!.items.push({ x: 100, y: 100, text: "SEGREDO-CPF-TOKEN 23/08/2024 08/2024 -9.876,54" });
    extraction.pages[1]!.text = "CAMINHO-PRIVADO SENHA-SECRETA";
    const report = buildItauGeometryReport(extraction);
    const json = serializeItauGeometryReport(report);
    for (const forbidden of ["SEGREDO", "CPF", "TOKEN", "23/08/2024", "08/2024", "-9.876,54", "CAMINHO", "SENHA", "COMPRA COLUNA", "20,00", "excerpt", "rawText", "hash"]) {
      expect(json).not.toContain(forbidden);
    }
    expect(report.pages[1]!.items.at(-1)).toMatchObject({ x: 100, y: 100, tokens: ["TEXT", "FULL_DATE", "MONTH_YEAR", "MONEY"] });
    expect(parseSerializedItauGeometryReport(json)).toEqual(report);
    expect(buildItauGeometryReport(extraction)).toEqual(report);
  });

  it("exporta mesmo sem layout suportado, sem classificações parciais", () => {
    const report = buildItauGeometryReport({ pageCount: 1, pages: [{ page: 1, text: "", items: [{ x: 133, y: 700, text: "03/02 DESCRICAO 12,34" }] }] });
    expect(report.parsingSucceeded).toBe(false);
    expect(report.pages[0]!.rows[0]).toMatchObject({ section: null, classification: null, reasonCode: null, logicalRecordId: null });
    expect(report.pages[0]!.items[0]!.tokens).toEqual(["DATE_OR_INSTALLMENT", "TEXT", "MONEY"]);
  });

  it("rejeita campos livres e proveniência duplicada, ausente ou com página incorreta", () => {
    const report = buildItauGeometryReport(fragmented(280));
    const mutated = structuredClone(report);
    mutated.pages[0]!.rows[0]!.itemIds.push(mutated.pages[0]!.rows[0]!.itemIds[0]!);
    expect(ItauGeometryReportSchema.safeParse(mutated).success).toBe(false);
    const missing = structuredClone(report);
    missing.pages[0]!.rows.pop();
    expect(ItauGeometryReportSchema.safeParse(missing).success).toBe(false);
    const wrongPage = structuredClone(report);
    wrongPage.pages[0]!.items[0]!.itemId = "p99-i1";
    expect(ItauGeometryReportSchema.safeParse(wrongPage).success).toBe(false);
    expect(ItauGeometryReportSchema.safeParse({ ...report, text: "segredo" }).success).toBe(false);
    const leaked = structuredClone(report);
    Object.assign(leaked.pages[0]!.items[0]!, { text: "segredo" });
    expect(() => serializeItauGeometryReport(leaked)).toThrow();
    expect(() => buildItauGeometryReport(fragmented(280), { yTolerance: -1 })).toThrow("configuração");
  });
});
