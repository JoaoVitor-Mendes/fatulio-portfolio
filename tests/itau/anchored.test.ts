import { describe, expect, it } from "vitest";
import { diagnoseItauLayout, parseItauInvoice } from "../../src/institutions/itau/index.js";

type It = { text: string; x: number; y: number };
type Cells = Array<[string, number]>;
/** Cada linha em um y distinto; cada célula [texto, x]. */
const doc = (rows: Cells[]) => ({
  pageCount: 1,
  pages: [{ page: 1, text: "", items: rows.flatMap((cells, i): It[] => cells.map(([text, x]) => ({ text, x, y: 700 - i * 20 }))) }],
});
const L = 40;
const R = 400;
const PURCHASES: Cells = [["LANÇAMENTOS: COMPRAS E SAQUES", L]];

const cond = (d: ReturnType<typeof diagnoseItauLayout>, id: string) => d.conditions.find((c) => c.id === id)!;
const total = (r: ReturnType<typeof parseItauInvoice>) => (r.ok ? r.value.summary.totalInvoice?.cents ?? null : "FAIL");
const missing = (r: ReturnType<typeof parseItauInvoice>) => (r.ok ? [] : r.error.missing);

describe("HEADING_SUMMARY ancorado", () => {
  const ok = (rows: Cells[]) => {
    const x = doc(rows);
    const r = parseItauInvoice(x);
    const d = diagnoseItauLayout(x);
    expect(cond(d, "HEADING_SUMMARY").wouldPass).toBe(true);
    expect(r.ok).toBe(true);
    return { r, d };
  };
  const rejected = (rows: Cells[]) => {
    const x = doc(rows);
    expect(missing(parseItauInvoice(x))).toContain("HEADING_SUMMARY");
    expect(cond(diagnoseItauLayout(x), "HEADING_SUMMARY")).toMatchObject({ wouldPass: false, anchoredMatch: false });
  };
  const TOTAL: Cells = [["Total desta fatura 123,45", L]];

  it("fragmentado em itens na mesma linha", () => {
    ok([[["RESUMO DA", L], ["FATURA", 120], ["EM R$", 200]], TOTAL, PURCHASES]);
  });
  it("fragmentado em linhas adjacentes (mesma coluna)", () => {
    const { d } = ok([[["RESUMO DA FATURA", L]], [["EM R$", L]], TOTAL, PURCHASES]);
    expect(cond(d, "HEADING_SUMMARY")).toMatchObject({ exactLine: false, anchoredMatch: true });
  });
  it("contido no início ou no fim da linha com conteúdo adicional; extras viram pendência (não descartados)", () => {
    const { r } = ok([[["RESUMO DA FATURA EM R$ MES 2026", L]], TOTAL, PURCHASES]);
    if (!r.ok) throw new Error("x");
    expect(r.value.pending.map((p) => p.reason)).toContain("UNRECOGNIZED_LINE");
    ok([[["Fatura Fictícia RESUMO DA FATURA EM R$", L]], TOTAL, PURCHASES]);
    ok([[["resumo da fatura em r$", L], ["Outro bloco", R]], TOTAL, PURCHASES]);
  });
  it("variante Unicode (NBSP, dois pontos largos) continua válida", () => {
    ok([[["RESUMO\u00A0DA FATURA\u00A0EM R$", L]], TOTAL, PURCHASES]);
  });
  it("falsos positivos: no meio de texto corrido, no meio de palavra, colunas distintas", () => {
    rejected([[["veja o RESUMO DA FATURA EM R$ abaixo", L]], TOTAL, PURCHASES]);
    rejected([[["XRESUMO DA FATURA EM R$", L]], TOTAL, PURCHASES]);
    rejected([[["RESUMO DA FATURA EM R$X", L]], TOTAL, PURCHASES]);
    rejected([[["RESUMO DA FATURA", L], ["EM R$ X", R]], TOTAL, PURCHASES]);
    rejected([[["RESUMO DA FATURA", L]], [["EM R$", R]], TOTAL, PURCHASES]);
    rejected([[["RESUMO DA", L]], [["FATURA", L]], [["EM R$", L]], TOTAL, PURCHASES]);
  });
});

describe("LABEL_TOTAL_INVOICE ancorado", () => {
  const SUMMARY: Cells = [["RESUMO DA FATURA EM R$", L]];
  const run = (rows: Cells[]) => {
    const x = doc([SUMMARY, ...rows, PURCHASES]);
    return { r: parseItauInvoice(x), d: diagnoseItauLayout(x) };
  };

  it("rótulo contido com R$ e símbolo na frente", () => {
    const { r, d } = run([[["(=) Total desta fatura R$ 123,45", L]]]);
    expect(total(r)).toBe(12345);
    expect(cond(d, "LABEL_TOTAL_INVOICE")).toMatchObject({ exactLine: false, anchoredMatch: true, wouldPass: true });
  });
  it("rótulo fragmentado em itens, valor na mesma linha e coluna", () => {
    const { r } = run([[["Total", L], ["desta", 80], ["fatura", 120], ["1.234,56", 200], ["Pagar em 10/02", 250]]]);
    expect(total(r)).toBe(123456);
  });
  it("rótulo dividido em linhas adjacentes; valor na linha final", () => {
    const { r, d } = run([[["Total desta", L]], [["fatura 123,45", L]]]);
    expect(total(r)).toBe(12345);
    expect(cond(d, "LABEL_TOTAL_INVOICE").anchoredMatch).toBe(true);
  });
  it("coluna esquerda reconhece somente os itens da coluna; outra coluna nao fornece valor", () => {
    const { r } = run([[["Total desta fatura 10,00", L], ["Total 55,00", R]]]);
    expect(total(r)).toBe(1000);
  });
  it("coluna direita: rótulo e valor do mesmo lado", () => {
    const x = doc([[["RESUMO DA FATURA EM R$", R]], [["Outro 1,00", L], ["Total desta fatura 77,00", R]], PURCHASES]);
    const r = parseItauInvoice(x);
    expect(total(r)).toBe(7700);
  });
  it("valor de outra coluna não é usado", () => {
    const { r, d } = run([[["Total desta fatura", L], ["99,00 ref", R]]]);
    expect(missing(r)).toContain("LABEL_TOTAL_INVOICE");
    expect(cond(d, "LABEL_TOTAL_INVOICE")).toMatchObject({ wouldPass: false, anchoredMatch: false });
  });
  it("ambíguo (2+ valores à direita na mesma coluna): não reconhece e o diagnóstico informa", () => {
    const { r, d } = run([[["Total desta fatura 10,00 20,00", L]]]);
    expect(missing(r)).toContain("LABEL_TOTAL_INVOICE");
    expect(cond(d, "LABEL_TOTAL_INVOICE")).toMatchObject({ wouldPass: false, ambiguousValue: true });
  });
  it("falsos positivos: prefixo textual, rótulo estendido, valor não adjacente, valor em outra linha", () => {
    for (const row of [
      [["Pagamento do total desta fatura 10,00", L]],
      [["Total desta fatura anterior 10,00", L]],
      [["Total desta fatura vence 10,00", L]],
      [["XTotal desta fatura 10,00", L]],
    ] as Cells[]) {
      const { r, d } = run([row]);
      expect(missing(r), JSON.stringify(row)).toContain("LABEL_TOTAL_INVOICE");
      expect(cond(d, "LABEL_TOTAL_INVOICE").wouldPass).toBe(false);
    }
    expect(missing(run([[["Total desta fatura", L]], [["123,45", L]]]).r)).toContain("LABEL_TOTAL_INVOICE");
  });
});

describe("preservação", () => {
  it("documento realmente incompatível continua UNSUPPORTED_LAYOUT com os 3 identificadores", () => {
    const x = doc([[["EXTRATO GENERICO", L]], [["TOTAL GERAL 10,00", L]], [["Resumo e fatura em reais 5,00", L]]]);
    expect(parseItauInvoice(x)).toMatchObject({
      ok: false,
      error: { code: "UNSUPPORTED_LAYOUT", missing: ["HEADING_SUMMARY", "HEADING_PURCHASES", "LABEL_TOTAL_INVOICE"] },
    });
    expect(diagnoseItauLayout(x).layoutWouldBeDetected).toBe(false);
  });
  it("diagnóstico novo não vaza texto/valores", () => {
    const x = doc([[["SEGREDO RESUMO DA FATURA EM R$", L]], [["(=) Total desta fatura 4.321,09", L]], PURCHASES]);
    const json = JSON.stringify(diagnoseItauLayout(x));
    for (const s of ["SEGREDO", "4.321", "09"]) expect(json).not.toContain(s);
  });
});

describe("caminho exato não mistura colunas (QA)", () => {
  const SUMMARY: Cells = [["RESUMO DA FATURA EM R$", L]];
  it("título 'RESUMO DA FATURA' à esquerda + 'EM R$' à direita NÃO valida o cabeçalho (parse e diagnose)", () => {
    const x = doc([[["RESUMO DA FATURA", L], ["EM R$", R]], [["Total desta fatura 1,00", L]], PURCHASES]);
    expect(missing(parseItauInvoice(x))).toContain("HEADING_SUMMARY");
    expect(cond(diagnoseItauLayout(x), "HEADING_SUMMARY")).toMatchObject({ exactLine: false, wouldPass: false });
  });
  it("título inteiro de um lado só continua válido (esquerda ou direita)", () => {
    for (const x of [L, R]) {
      const d = doc([[["RESUMO DA FATURA EM R$", x]], [["Total desta fatura 1,00", x]], PURCHASES]);
      expect(parseItauInvoice(d).ok).toBe(true);
      expect(cond(diagnoseItauLayout(d), "HEADING_SUMMARY").exactLine).toBe(true);
    }
  });
  it("rótulo 'total desta' à esquerda + 'fatura 9,00' à direita NÃO preenche totalInvoice", () => {
    const x = doc([SUMMARY, [["Total desta", L], ["fatura 9,00", R]], PURCHASES]);
    const r = parseItauInvoice(x);
    expect(missing(r)).toContain("LABEL_TOTAL_INVOICE");
    expect(cond(diagnoseItauLayout(x), "LABEL_TOTAL_INVOICE")).toMatchObject({ exactLine: false, wouldPass: false });
  });
  it("rejeita rótulo e valor em colunas distintas", () => {
    const x = doc([SUMMARY, [["Total desta fatura", L], ["2.608,33", 400]], PURCHASES]);
    expect(missing(parseItauInvoice(x))).toContain("LABEL_TOTAL_INVOICE");
    expect(cond(diagnoseItauLayout(x), "LABEL_TOTAL_INVOICE")).toMatchObject({ wouldPass: false });
  });
  it("totalInvoice em PURCHASES não satisfaz o rótulo obrigatório de SUMMARY", () => {
    const x = doc([[["RESUMO DA FATURA EM R$", L]], PURCHASES, [["Total desta fatura 9,00", L]]]);
    expect(missing(parseItauInvoice(x))).toContain("LABEL_TOTAL_INVOICE");
    expect(cond(diagnoseItauLayout(x), "LABEL_TOTAL_INVOICE")).toMatchObject({ exactLine: false, wouldPass: false });
  });
  it("splitX customizado vale para parse e diagnose de forma consistente", () => {
    const x = doc([[["RESUMO DA FATURA", L], ["EM R$", 120]], [["Total desta fatura 1,00", L]], PURCHASES]);
    expect(parseItauInvoice(x).ok).toBe(true); // 40 e 120 do mesmo lado de 297,5
    expect(parseItauInvoice(x, { columnSplitX: 100 }).ok).toBe(false);
    expect(diagnoseItauLayout(x).layoutWouldBeDetected).toBe(true);
    expect(diagnoseItauLayout(x, { columnSplitX: 100 }).layoutWouldBeDetected).toBe(false);
  });
});

describe("diagnoseItauLayout valida opções como o parser", () => {
  const x = doc([[["RESUMO DA FATURA EM R$", L]], [["Total desta fatura 1,00", L]], PURCHASES]);
  const bad: Array<Record<string, unknown>> = [
    { yTolerance: -1 },
    { yTolerance: Number.NaN },
    { yTolerance: Number.POSITIVE_INFINITY },
    { yTolerance: "2" },
    { yTolerance: undefined },
    { columnSplitX: -5 },
    { columnSplitX: Number.NaN },
    { columnSplitX: null },
  ];
  it("opções inválidas: configValid=false, nada detectado, e o parser dá INVALID_CONFIG", () => {
    for (const o of bad) {
      const d = diagnoseItauLayout(x, o as never);
      expect(d.configValid, JSON.stringify(o)).toBe(false);
      expect(d.layoutWouldBeDetected).toBe(false);
      expect(d.pages).toEqual([]);
      expect(parseItauInvoice(x, o as never)).toMatchObject({ ok: false, error: { code: "INVALID_CONFIG" } });
    }
  });
  it("opções válidas (inclusive 0) e padrão: configValid=true", () => {
    expect(diagnoseItauLayout(x).configValid).toBe(true);
    expect(diagnoseItauLayout(x, { yTolerance: 0, columnSplitX: 0 }).configValid).toBe(true);
    expect(diagnoseItauLayout(x).yTolerance).toBe(2);
  });
});