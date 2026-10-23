import { describe, expect, it } from "vitest";
import type { ExtractedPdf } from "../../src/pdf/index.js";
import { buildItauAuditReport, parseItauInvoiceWithAudit } from "../../src/institutions/itau/index.js";
import { buildItauGeometryReport } from "../../src/institutions/itau/geometry.js";

type Item = { x: number; y: number; text: string };
const at = (x: number, y: number, text: string): Item => ({ x, y, text });
const summary = [at(400, 820, "Resumo da fatura em R$"), at(400, 800, "Total desta fatura 100,00"), at(400, 780, "Vencimento 10/03/2025")];
const header = (x: number, descriptionX: number, valueX: number, y: number): Item[] => [
  at(x, y, "DATA"), at(descriptionX, y, "ESTABELECIMENTO"), at(valueX, y, "VALOR EM R$"),
];
const purchase = (x: number, descriptionX: number, amountX: number, y: number, description: string, amount: string): Item[] => [
  at(x, y, "03/02"), at(descriptionX, y, description), at(amountX, y, amount),
];
const extraction = (...pages: Item[][]): ExtractedPdf => ({ pageCount: pages.length, pages: pages.map((items, i) => ({ page: i + 1, text: "", items })) });
const parsed = (input: ExtractedPdf) => {
  const result = parseItauInvoiceWithAudit(input);
  if (!result.outcome.ok) throw new Error("Fixture inválida");
  const report = buildItauAuditReport(result.audit);
  expect(report.totals.physicalLines).toBe(result.outcome.value.classificationDiagnostics.totals.inputLines);
  expect(report.lines.every(line => line.logicalRecordId !== null)).toBe(true);
  return { value: result.outcome.value, report };
};

describe("precisão conservadora Itaú — evidência geométrica sanitizada", () => {
  it("texto negativo datado em PAYMENTS não é PAYMENT sem rótulo explícito", () => {
    const input = extraction([...summary, at(133, 720, "Pagamentos efetuados"), ...purchase(133, 160, 280, 698.7405619, "INFORMATIVO", "-10,00"), at(133, 660, "Lançamentos: compras e saques")]);
    const { value, report } = parsed(input);
    expect(value.transactions).toHaveLength(0);
    expect(value.pending).toContainEqual({ page: 1, column: "LEFT", section: "PAYMENTS", reason: "UNRECOGNIZED_LINE", rawText: "03/02 INFORMATIVO -10,00" });
    expect(report.lines.find(line => line.text === "03/02 INFORMATIVO -10,00")!.classification).toBe("PENDING");
  });

  it("não completa pagamento com valor de outra coluna", () => {
    const input = extraction([...summary,
      at(133, 720, "Pagamentos efetuados"), at(351, 720, "Lançamentos: compras e saques"),
      at(133, 700, "03/02 PAGAMENTO EFETUADO"), at(304, 700, "-10,00"), at(351, 700, "04/02 LOJA RIGHT 30,00"),
    ]);
    const { value } = parsed(input);
    expect(value.transactions.some(t => t.type === "PAYMENT")).toBe(false);
    expect(value.pending.some(p => p.rawText === "03/02 PAGAMENTO EFETUADO" && p.reason === "MISSING_AMOUNT")).toBe(true);
  });

  it.each(["DATA ESTABELECIMENTO VALOR EM R$", "DATA VALOR EM R$", "Lançamentos: compras e saques", "Total dos pagamentos"])("não cria compra de rótulo/cabeçalho datado: %s", (text) => {
    const { value } = parsed(extraction([...summary, at(133, 720, "Lançamentos: compras e saques"), at(133, 700, `03/02 ${text} 10,00`)]));
    expect(value.transactions).toHaveLength(0);
    expect(value.pending).toMatchObject([{ reason: "UNRECOGNIZED_LINE" }]);
  });

  it("linha com dois valores não vira transação nem parcela fabricada", () => {
    const { value } = parsed(extraction([...summary, at(133, 720, "Lançamentos: compras e saques"), at(133, 700, "03/02 LOJA A 10,00 04/02 LOJA B 02/06 20,00")]));
    expect(value.transactions).toHaveLength(0);
    expect(value.pending).toMatchObject([{ reason: "UNRECOGNIZED_LINE" }]);
  });

  it("atribui MONEY ao campo da LEFT comprovado pelo cabeçalho, mesmo sem linha RIGHT no mesmo y", () => {
    const input = extraction([...summary,
      at(133, 720, "Lançamentos: compras e saques"), at(351, 720, "Lançamentos: compras e saques"),
      ...header(133, 160, 289, 710), ...header(351, 379, 507, 710),
      ...purchase(133, 160, 311, 629.5049307, "LOJA LEFT A 02/06", "20,00"),
      ...purchase(351, 379, 536, 632.3395707, "LOJA RIGHT A", "30,00"),
      ...purchase(133, 160, 318, 611.2295307, "LOJA LEFT B", "40,00"),
      ...purchase(351, 379, 536, 600, "LOJA RIGHT B", "50,00"),
    ]);
    const { value } = parsed(input);
    expect(value.transactions.map((t, i) => [t.description, t.amountCents, value.transactionMeta[i]!.column])).toEqual([
      ["LOJA LEFT A", 2000, "LEFT"], ["LOJA LEFT B", 4000, "LEFT"], ["LOJA RIGHT A", 3000, "RIGHT"], ["LOJA RIGHT B", 5000, "RIGHT"],
    ]);
    expect(value.transactions[0]!.installment).toEqual({ number: 2, total: 6 });
    expect(value.pending).toHaveLength(0);
    const geometry = buildItauGeometryReport(input);
    const item = geometry.pages[0]!.items.find(i => i.x === 311)!;
    expect(geometry.pages[0]!.rows.find(row => row.itemIds.includes(item.itemId))!.column).toBe("LEFT");
  });

  it("não associa por campo se os cabeçalhos não comprovam o layout", () => {
    const input = extraction([...summary, at(133, 720, "Lançamentos: compras e saques"), ...header(133, 160, 289, 710), ...purchase(133, 160, 311, 700, "LOJA LEFT", "20,00")]);
    const { value } = parsed(input);
    expect(value.transactions).toHaveLength(0);
    expect(value.pending.some(p => p.reason === "MISSING_AMOUNT")).toBe(true);
  });

  it("mantém ambígua a continuação LEFT quando RIGHT terminou em FUTURE e LEFT ainda tinha compras", () => {
    const input = extraction([...summary,
      at(143, 720, "Lançamentos: compras e saques"), at(359, 720, "Lançamentos: compras e saques"),
      ...header(143, 170, 292, 710), ...header(359, 385, 507, 710),
      at(359, 158, "Compras parceladas - próximas faturas"),
      ...purchase(143, 170, 321, 127.7881619, "LOJA CURRENT A 02/06", "20,00"),
      ...purchase(143, 170, 322, 109.5127619, "LOJA CURRENT B 03/06", "25,00"),
    ], [...header(143, 170, 292, 772), ...purchase(143, 170, 314, 761.9451909, "LOJA CONTINUADA 04/06", "30,00")]);
    const { value } = parsed(input);
    expect(value.transactions.map(t => [t.description, t.amountCents, t.installment])).toEqual([
      ["LOJA CURRENT A", 2000, { number: 2, total: 6 }], ["LOJA CURRENT B", 2500, { number: 3, total: 6 }],
    ]);
    expect(value.pending).toContainEqual(expect.objectContaining({ page: 2, column: "LEFT", reason: "OUTSIDE_SECTION" }));
  });

  it("repetições continuam candidatas auditáveis; quatro parcelas sintéticas têm referência explícita", () => {
    const input = extraction([...summary, at(133, 720, "Lançamentos: compras e saques"),
      at(133, 700, "03/02 LOJA A 02/06 20,00"), at(133, 680, "03/02 LOJA A 02/06 20,00"),
      at(133, 660, "04/02 LOJA B 03/06 25,00"), at(133, 640, "04/02 LOJA B 03/06 25,00"),
    ]);
    const { value, report } = parsed(input);
    expect(value.transactions.map(t => [t.amountCents, t.installment])).toEqual([
      [2000, { number: 2, total: 6 }], [2000, { number: 2, total: 6 }], [2500, { number: 3, total: 6 }], [2500, { number: 3, total: 6 }],
    ]);
    expect(report.totals.possibleDuplicates).toBe(2);
    expect(new Set(report.lines.filter(line => line.classification === "TRANSACTION").map(line => line.sourceId)).size).toBe(4);
    expect(value.futureInstallments.items).toHaveLength(0);
  });
});
