import { describe, expect, it } from "vitest";
import { parseItauInvoice } from "../../src/institutions/itau/index.js";
import { buildColumnRows, cellsText } from "../../src/institutions/itau/lines.js";
import { geometricItauExtraction } from "../fixtures/synthetic/itau-geometric.js";

const parsed = () => {
  const result = parseItauInvoice(geometricItauExtraction);
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.missing.join(",")}`);
  return result.value;
};

describe("disposicao geometrica sintetica Itaú", () => {
  it("separa colunas e continua compras por página sem misturar linhas com y semelhante", () => {
    const result = parsed();
    const purchases = result.transactions
      .map((transaction, index) => ({ transaction, meta: result.transactionMeta[index]! }))
      .filter(({ meta }) => meta.section === "PURCHASES");
    expect(purchases.map(({ transaction }) => transaction.description)).toEqual([
      "COMPRA COLUNA ESQUERDA",
      "COMPRA COLUNA DIREITA",
      "CONTINUA ESQUERDA",
      "CONTINUA DIREITA",
    ]);
    expect(purchases.map(({ meta }) => [meta.page, meta.column])).toEqual([
      [2, "LEFT"], [2, "RIGHT"], [3, "LEFT"], [3, "RIGHT"],
    ]);
    expect(purchases.map(({ transaction }) => [transaction.amountCents, transaction.type])).toEqual([
      [2000, "PURCHASE"], [3000, "PURCHASE"], [4000, "PURCHASE"], [5000, "PURCHASE"],
    ]);
  });

  it("emite um único pagamento e não duplica resumo, internacional, conversão ou IOF", () => {
    const result = parsed();
    const payments = result.transactions.filter((transaction) => transaction.type === "PAYMENT");
    const international = result.transactions.filter((_, index) => result.transactionMeta[index]?.section === "INTERNATIONAL");
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amountCents: -10000, type: "PAYMENT" });
    expect(result.summary.payment?.cents).toBe(-10000);
    expect(international).toHaveLength(1);
    expect(international[0]).toMatchObject({ amountCents: 5000, type: "PURCHASE" });
    expect(result.international.details).toHaveLength(1);
    expect(result.international.details[0]?.amountBrlCents).toBe(5000);
    expect(result.international.iof?.cents).toBe(325);
    expect(result.transactions.filter((transaction) => /iof/i.test(transaction.description ?? ""))).toHaveLength(0);
    expect(result.reconciliation.status).toBe("NOT_VERIFIABLE");
  });

  it("mantém parcelas futuras como projeção e encargos cobrados como FEE", () => {
    const result = parsed();
    expect(result.futureInstallments.items.map((item) => [item.dueMonth, item.amountCents])).toEqual([
      ["2025-04", 2500], ["2025-05", 2500],
    ]);
    expect(result.transactions.filter((transaction) => transaction.installment)).toHaveLength(0);
    const fees = result.transactions.filter((_, index) => result.transactionMeta[index]?.section === "CHARGES");
    expect(fees).toHaveLength(3);
    expect(fees.every((transaction) => transaction.type === "FEE")).toBe(true);
  });

  it("preserva compras incompletas e linhas não reconhecidas como pendências", () => {
    const result = parsed();
    expect(result.pending).toEqual(expect.arrayContaining([
      expect.objectContaining({ page: 2, section: "PURCHASES", column: "LEFT", reason: "MISSING_AMOUNT" }),
      expect.objectContaining({ page: 3, section: "PURCHASES", column: "LEFT", reason: "UNRECOGNIZED_LINE" }),
      expect.objectContaining({ page: 4, section: "CHARGES", column: "LEFT", reason: "MISSING_AMOUNT" }),
    ]));
  });

  it("linha de parcela futura incompleta permanece pendente, nao é ignorada nem vira transação", () => {
    const incomplete = structuredClone(geometricItauExtraction);
    incomplete.pages[3]!.items.push({ x: 143, y: 842 - 150, text: "06/2025 TV TESTE 06/10" });
    const result = parseItauInvoice(incomplete);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.pending.some((item) => item.page === 4 && item.reason === "MISSING_AMOUNT")).toBe(true);
      expect(result.value.futureInstallments.items.map((item) => item.dueMonth)).toEqual(["2025-04", "2025-05"]);
      expect(result.value.classificationDiagnostics.totals.classified).toBe(result.value.classificationDiagnostics.totals.inputLines);
    }
  });

  it("linhas reconhecidas parcialmente têm um só destino quando sobram tokens", () => {
    const extra = structuredClone(geometricItauExtraction);
    extra.pages[0]!.items.find((item) => item.text === "Resumo da fatura em R$")!.text += " complemento";
    extra.pages[0]!.items.find((item) => item.text === "Total desta fatura 250,00")!.text += " complemento";
    const result = parseItauInvoice(extra);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.classificationDiagnostics.totals.classified).toBe(result.value.classificationDiagnostics.totals.inputLines);
      expect(result.value.ignored.some((item) => item.page === 1 && item.ruleId === "SECTION_HEADING")).toBe(false);
      expect(result.value.pending.filter((item) => item.page === 1)).toHaveLength(2);
    }
  });

  it("gera contagens seguras e auditáveis sem exigir pagamentos nem internacionais", () => {
    const result = parsed();
    expect(result.classificationDiagnostics.totals).toMatchObject({
      purchases: 5,
      currentInstallments: 0,
      internationalTransactions: 1,
      payments: 1,
      futureProjections: 2,
      pending: 3,
    });
    expect(result.classificationDiagnostics.totals.ignored).toBe(result.ignored.length);
    expect(result.classificationDiagnostics.totals.classified).toBe(
      result.transactions.length + result.futureInstallments.items.length + result.pending.length + result.ignored.length,
    );
    expect(result.classificationDiagnostics.byPageSectionReason).toContainEqual({
      page: 4, section: "CHARGES", reason: "MISSING_AMOUNT", count: 1,
    });
    expect(result.ignored.every((item) =>
      item.classification === "IGNORED_BY_RULE" && item.ruleId.length > 0 && item.reason.length > 0)).toBe(true);
    expect(JSON.stringify(result.classificationDiagnostics)).not.toMatch(/COMPRA|INFORMATIVO|50,00|TESTE/i);
  });

  it("fatura sem pagamentos e sem compras internacionais é válida; cabeçalhos não criam transações", () => {
    const localOnly = structuredClone(geometricItauExtraction);
    localOnly.pages[2]!.items = localOnly.pages[2]!.items.filter((item) =>
      !item.text.startsWith("Lançamentos internacionais") && !item.text.startsWith("08/02 SERVICO") &&
      !item.text.startsWith("Repasse de IOF") && !item.text.startsWith("Total transações inter.") &&
      !item.text.startsWith("Total lançamentos inter."));
    localOnly.pages[1]!.items = localOnly.pages[1]!.items.filter((item) =>
      !item.text.startsWith("10/02 PAGAMENTO") && !item.text.startsWith("Total dos pagamentos"));
    const result = parseItauInvoice(localOnly);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.classificationDiagnostics.totals.payments).toBe(0);
      expect(result.value.classificationDiagnostics.totals.internationalTransactions).toBe(0);
      expect(result.value.transactions.some((transaction) => transaction.type === "PAYMENT")).toBe(false);
      expect(result.value.transactionMeta.some((meta) => meta.section === "INTERNATIONAL")).toBe(false);
    }
  });

  it("isola uma linha de cada lado mesmo com y divergente acima da tolerância", () => {
    const shifted = structuredClone(geometricItauExtraction);
    const items = shifted.pages[1]!.items;
    items.find((item) => item.text.startsWith("03/02 COMPRA COLUNA"))!.y += 4;
    items.find((item) => item.text.startsWith("04/02 COMPRA COLUNA"))!.y -= 4;
    const result = parseItauInvoice(shifted);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const purchases = result.value.transactionMeta
        .map((meta, index) => ({ meta, transaction: result.value.transactions[index]! }))
        .filter(({ meta }) => meta.section === "PURCHASES" && meta.page === 2);
      expect(purchases.map(({ meta }) => meta.column)).toEqual(["LEFT", "RIGHT"]);
      expect(purchases.map(({ transaction }) => transaction.amountCents)).toEqual([2000, 3000]);
    }
  });

  it("mantém descrição e valor da mesma compra ligados quando fragmentos cruzam columnSplitX", () => {
    const fragmented = structuredClone(geometricItauExtraction);
    const items = fragmented.pages[1]!.items;
    const originalIndex = items.findIndex((item) => item.text === "03/02 COMPRA COLUNA ESQUERDA 20,00");
    const original = items[originalIndex]!;
    items.splice(originalIndex, 1,
      { x: 290, y: original.y, text: "03/02 COMPRA BORDA" },
      { x: 300, y: original.y, text: "65,00" },
    );
    const result = parseItauInvoice(fragmented);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const matched = result.value.transactions
      .map((transaction, index) => ({ transaction, meta: result.value.transactionMeta[index]! }))
      .filter(({ transaction }) => transaction.description === "COMPRA BORDA");
    expect(matched).toHaveLength(1);
    expect(matched[0]).toMatchObject({
      transaction: { amountCents: 6500, type: "PURCHASE" },
      meta: { page: 2, column: "LEFT", section: "PURCHASES" },
    });
    expect(result.value.pending.some((line) => line.rawText === "03/02 COMPRA BORDA")).toBe(false);
    expect(result.value.pending.some((line) => line.rawText === "65,00")).toBe(false);
  });

  it("o limite x configurável separa a coordenada exata sem misturar linhas", () => {
    const rows = buildColumnRows([
      { text: "L", x: 297.49, y: 600 },
      { text: "R", x: 297.5, y: 600 },
    ], 2, 297.5);
    expect(rows.LEFT).toHaveLength(1);
    expect(rows.RIGHT).toHaveLength(1);
    expect(cellsText(rows.LEFT[0]!.cells)).toBe("L");
    expect(cellsText(rows.RIGHT[0]!.cells)).toBe("R");
    expect([rows.LEFT[0]!.y, rows.RIGHT[0]!.y]).toEqual([600, 600]);
    const jittered = buildColumnRows([
      { text: "A", x: 100, y: 600 },
      { text: "B", x: 120, y: 599 },
    ], 2, 297.5);
    expect(jittered.LEFT[0]!.cells.map(({ x, y }) => [x, y])).toEqual([[100, 600], [120, 599]]);
  });

  it("nao propaga FUTURE para a coluna vizinha quando ela volta a PURCHASES abaixo do cabecalho", () => {
    const mixed = structuredClone(geometricItauExtraction);
    mixed.pages[2]!.items.push(
      { x: 143, y: 842 - 710, text: "Lançamentos: compras e saques" },
      { x: 143, y: 842 - 728, text: "07/02 COMPRA APOS TRANSICAO 60,00" },
    );
    const result = parseItauInvoice(mixed);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.transactions.some((transaction, index) =>
        result.value.transactionMeta[index]?.page === 3 &&
        result.value.transactionMeta[index]?.section === "PURCHASES" &&
        transaction.amountCents === 6000)).toBe(true);
      expect(result.value.futureInstallments.items.map((item) => item.dueMonth)).toEqual(["2025-04"]);
      expect(result.value.pending.some((item) => item.page === 4 && item.section === "PURCHASES")).toBe(true);
    }
  });

  it("mantém ordem geométrica determinística com itens de entrada embaralhados e jitter x/y", () => {
    const shuffled = structuredClone(geometricItauExtraction);
    for (const page of shuffled.pages) {
      page.items = page.items
        .map((item, index) => ({ ...item, y: item.y + (index % 2 === 0 ? 0.7 : -0.7) }))
        .reverse();
    }
    const result = parseItauInvoice(shuffled);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.transactions.map((transaction) => transaction.description)).toEqual(
        parsed().transactions.map((transaction) => transaction.description),
      );
      const semantic = (items: typeof result.value.futureInstallments.items) => items.map(({sourceRegion, ...item}) => item);
      expect(semantic(result.value.futureInstallments.items)).toEqual(semantic(parsed().futureInstallments.items));
    }
  });
});
