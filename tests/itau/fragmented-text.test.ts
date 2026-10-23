import { describe, expect, it } from "vitest";
import { buildRows, readItemWords, resolveBlockSplit, buildColumnRows } from "../../src/institutions/itau/lines.js";
import { parseItauInvoiceWithAudit, diagnoseItauLayout, buildItauAuditReport } from "../../src/institutions/itau/index.js";

function sample(total = "1.2 34,56") {
  const rows: Array<Array<[string, number]>> = [
    [["Resumo da fatura em R$", 330]],
    [["Total desta fatura", 330], [total, 510]],
    [["Vencimento 12/04/2025", 330]],
    [["La nça mentos: com pras e sa ques", 50]],
    [["DATA ESTABELECIMENTO VALOR EM R$", 50]],
    [["03/03", 50], ["COMPRA FICTICIA", 95], ["1.2 34,56", 260]],
  ];
  return { pageCount: 1, pages: [{ page: 1, text: "", items: rows.flatMap((row, index) => row.map(([text, x]) => ({ text, x, y: 790 - index * 22 }))) }] };
}

describe("fragmentação interna em item PDF", () => {
  it.each(["1.2 34,56", "1.234 ,56", "1.2 34 ,5 6"])("reconhece total e compra sem alterar auditoria: %s", total => {
    const input = sample(total); const before = structuredClone(input);
    const result = parseItauInvoiceWithAudit(input);
    expect(result.outcome.ok).toBe(true);
    if (!result.outcome.ok) throw new Error("Layout sintético rejeitado");
    expect(result.outcome.value.summary.totalInvoice?.cents).toBe(123456);
    expect(result.outcome.value.transactions).toMatchObject([{ type: "PURCHASE", amountCents: 123456, description: "COMPRA FICTICIA" }]);
    expect(diagnoseItauLayout(input).layoutWouldBeDetected).toBe(true);
    const audit = buildItauAuditReport(result.audit);
    expect(audit.lines.some(line => line.text === `Total desta fatura ${total}`)).toBe(true);
    expect(audit.lines.some(line => line.text === "La nça mentos: com pras e sa ques")).toBe(true);
    expect(audit.lines.some(line => line.text === "03/03 COMPRA FICTICIA 1.2 34,56")).toBe(true);
    expect(input).toEqual(before);
  });
  it("não junta duas quantias, campos inteiros ambíguos, datas ou descrições", () => {
    for (const text of ["10,00 20,00", "10 20,00", "1 234,56", "03/03 04/03", "LOJA 1.2 34,56", "Pagamento Lançamentos: compras e saques"]) {
      expect(readItemWords(text)).toEqual(text.split(" "));
    }
    expect(readItemWords("123,4 5")).toEqual(["123,45"]);
    expect(readItemWords("-1.2 34,56")).toEqual(["-1.234,56"]);
  });
  it("não junta quantias que estão em itens diferentes da mesma linha", () => {
    const [row] = buildRows([{ x: 30, y: 90, text: "1.2" }, { x: 60, y: 90, text: "34,56" }], 2);
    expect(row!.cells.map(cell => cell.words)).toEqual([["1.2"], ["34,56"]]);
  });
  it("repara somente datas inteiras e cabeçalhos conhecidos, sem escolher ano ou parcela", () => {
    expect(readItemWords("03 / 04")).toEqual(["03/04"]);
    expect(readItemWords("03 / 04 / 2025")).toEqual(["03/04/2025"]);
    expect(readItemWords("VA LOR EM R$")).toEqual(["VALOR", "EM", "R$"]);
    expect(readItemWords("ESTA BELE CIMENTO")).toEqual(["ESTABELECIMENTO"]);
    expect(readItemWords("LO JA FICTI CIA")).toEqual(["LO", "JA", "FICTI", "CIA"]);
  });
  it("usa os cabeçalhos reparados no limite de colunas, preservando origem e lado do valor", () => {
    const items = [
      { x: 80, y: 700, text: "DA TA" }, { x: 320, y: 700, text: "VA LOR EM R$" },
      { x: 390, y: 700, text: "DA TA" },
      { x: 80, y: 680, text: "03 / 04" }, { x: 120, y: 680, text: "COMPRA FICTICIA" },
      { x: 340, y: 680, text: "1.2 34,56" },
    ];
    const split = resolveBlockSplit(items, 2, 297.5);
    expect(split).toBe(365);
    const rows = buildColumnRows(items, 2, split);
    expect(rows.LEFT[1]!.cells.at(-1)?.words).toEqual(["1.234,56"]);
    expect(rows.LEFT[1]!.cells.at(-1)?.originalWords).toEqual(["1.2", "34,56"]);
  });
  it("total ambíguo continua recusado pelo parser e pelo diagnóstico", () => {
    const input = sample("1.234,56 2.345,67");
    const result = parseItauInvoiceWithAudit(input);
    expect(result.outcome.ok).toBe(false);
    expect(diagnoseItauLayout(input).layoutWouldBeDetected).toBe(false);
  });
});
