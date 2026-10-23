import { describe, expect, it } from "vitest";
import { diagnoseItauLayout, parseItauInvoice } from "../../src/institutions/itau/index.js";
import { fold } from "../../src/institutions/itau/lines.js";

type It = { text: string; x: number; y: number };
const doc = (items: It[]) => ({ pageCount: 1, pages: [{ page: 1, text: "", items }] });
const SUMMARY = "RESUMO DA FATURA EM R$";
const PURCHASES = "LANÇAMENTOS: COMPRAS E SAQUES";
const TOTAL = "Total desta fatura";
/** Documento mínimo sintético; cada linha em um y distinto. */
const lines = (rows: string[], x = 40): It[] => rows.map((text, i) => ({ text, x, y: 700 - i * 20 }));
const base = () => lines([SUMMARY, `${TOTAL} 123,45`, PURCHASES, "03/02 LOJA FICTICIA 9,99"]);

const cond = (d: ReturnType<typeof diagnoseItauLayout>, id: string) => d.conditions.find((c) => c.id === id)!;
const parses = (items: It[]) => parseItauInvoice(doc(items)).ok;

describe("diagnoseItauLayout", () => {
  it("documento compatível: tudo PASS e contagens por página", () => {
    const d = diagnoseItauLayout(doc(base()));
    expect(d.layoutWouldBeDetected).toBe(true);
    for (const id of ["HEADING_SUMMARY", "HEADING_PURCHASES", "LABEL_TOTAL_INVOICE"]) {
      expect(cond(d, id)).toMatchObject({ required: true, exactLine: true, wouldPass: true });
    }
    expect(d.pages).toEqual([{ page: 1, lineCount: 4, itemCount: 4, moneyTokenCount: 2 }]);
    expect(parses(base())).toBe(true);
  });

  it("título com texto extra na mesma linha: contido, mas não exato", () => {
    const d = diagnoseItauLayout(doc(lines(["Fatura Fictícia " + SUMMARY + " 2026", `${TOTAL} 1,00`, PURCHASES])));
    expect(cond(d, "HEADING_SUMMARY")).toMatchObject({ exactLine: false, containedInLine: true, wouldPass: false });
    expect(d.layoutWouldBeDetected).toBe(false);
  });

  it("valor em linha separada do rótulo", () => {
    const items = lines([SUMMARY, TOTAL, "123,45", PURCHASES]);
    const d = diagnoseItauLayout(doc(items));
    expect(cond(d, "LABEL_TOTAL_INVOICE")).toMatchObject({
      exactLine: false,
      containedInLine: true,
      foundAcrossAdjacentRows: true,
      valueTokenOnSameRow: false,
      wouldPass: false,
    });
    expect(parseItauInvoice(doc(items))).toMatchObject({ ok: false, error: { code: "UNSUPPORTED_LAYOUT", missing: ["LABEL_TOTAL_INVOICE"] } });
  });

  it("título dividido em itens (mesma linha) passa; dividido em linhas é reportado", () => {
    const items: It[] = [
      { text: "RESUMO DA", x: 40, y: 700 },
      { text: "FATURA", x: 100, y: 700 },
      { text: "EM R$", x: 150, y: 700 },
      { text: `${TOTAL} 5,00`, x: 40, y: 680 },
      { text: "LANÇAMENTOS: COMPRAS", x: 40, y: 660 },
      { text: "E SAQUES", x: 40, y: 640 },
    ];
    const d = diagnoseItauLayout(doc(items));
    expect(cond(d, "HEADING_SUMMARY").exactLine).toBe(true);
    expect(cond(d, "HEADING_PURCHASES")).toMatchObject({ exactLine: false, splitAcrossAdjacentRows: true, wouldPass: false });
  });

  it("espaçamento: NBSP e espaços múltiplos", () => {
    const items = lines(["RESUMO\u00A0DA   FATURA  EM\u00A0R$", `Total\u00A0desta   fatura\u00A0123,45`, "LANÇAMENTOS:\u00A0COMPRAS  E SAQUES"]);
    expect(diagnoseItauLayout(doc(items)).layoutWouldBeDetected).toBe(true);
    expect(parses(items)).toBe(true);
  });

  it("acentuação: NFC, NFD e sem acento", () => {
    for (const purchases of [PURCHASES.normalize("NFC"), PURCHASES.normalize("NFD"), "LANCAMENTOS: COMPRAS E SAQUES"]) {
      const items = lines([SUMMARY, `${TOTAL} 1,00`, purchases]);
      expect(diagnoseItauLayout(doc(items)).layoutWouldBeDetected).toBe(true);
      expect(parses(items)).toBe(true);
    }
  });

  it("pontuação Unicode: ':' de largura total, hífen suave, largura zero (defeito genérico corrigido em fold)", () => {
    for (const purchases of ["LANÇAMENTOS： COMPRAS E SAQUES", "LANÇAMEN\u00ADTOS: COMPRAS E\u200B SAQUES"]) {
      const items = lines([SUMMARY, `${TOTAL} 1,00`, purchases]);
      expect(diagnoseItauLayout(doc(items)).layoutWouldBeDetected).toBe(true);
      expect(parses(items)).toBe(true);
    }
    expect(fold("A\u2013B\u2212")).toBe("a-b\u2212".normalize("NFKC") === "a-b-" ? "a-b-" : "a-b\u2212");
    expect(fold("PROXIMAS – FATURAS")).toBe("proximas - faturas");
  });

  it("jitter em y: dentro da tolerância passa; fora falha e aparece nas contagens", () => {
    const mk = (dy: number): It[] => [
      { text: "RESUMO DA FATURA", x: 40, y: 700 },
      { text: "EM R$", x: 200, y: 700 - dy },
      { text: "Total desta fatura", x: 40, y: 680 },
      { text: "123,45", x: 200, y: 680 - dy },
      { text: PURCHASES, x: 40, y: 660 },
    ];
    expect(diagnoseItauLayout(doc(mk(1.5))).layoutWouldBeDetected).toBe(true);
    expect(parses(mk(1.5))).toBe(true);
    const out = diagnoseItauLayout(doc(mk(5)));
    expect(out.layoutWouldBeDetected).toBe(false);
    expect(out.pages[0]!.lineCount).toBe(5); // nada agrupado
    expect(parses(mk(5))).toBe(false);
    // com tolerância maior o diagnóstico mostra que passaria
    expect(diagnoseItauLayout(doc(mk(5)), { yTolerance: 6 }).layoutWouldBeDetected).toBe(true);
    expect(parseItauInvoice(doc(mk(5)), { yTolerance: 6 }).ok).toBe(true);
  });

  it("tolerância x do limite é validada e compartilhada entre parser e diagnóstico", () => {
    const items = [
      { text: SUMMARY, x: 40, y: 700 },
      { text: `${TOTAL} 123,45`, x: 40, y: 680 },
      { text: PURCHASES, x: 40, y: 660 },
      { text: "03/02 COMPRA FICTICIA", x: 290, y: 640 },
      { text: "1,00", x: 300, y: 640 },
    ];
    const joined = parseItauInvoice(doc(items), { splitXTolerance: 8 });
    const separated = parseItauInvoice(doc(items), { splitXTolerance: 4 });
    expect(joined.ok).toBe(true);
    expect(separated.ok).toBe(true);
    if (joined.ok && separated.ok) {
      expect(joined.value.transactions).toHaveLength(1);
      expect(separated.value.transactions).toHaveLength(0);
      expect(separated.value.pending.length).toBeGreaterThan(0);
    }
    expect(diagnoseItauLayout(doc(items), { splitXTolerance: -1 }).configValid).toBe(false);
    expect(parseItauInvoice(doc(items), { splitXTolerance: -1 })).toMatchObject({
      ok: false,
      error: { code: "INVALID_CONFIG" },
    });
  });

  it("ordem de itens embaralhada não altera o resultado (ordenação por y/x)", () => {
    const items = base().reverse();
    expect(diagnoseItauLayout(doc(items)).layoutWouldBeDetected).toBe(true);
    expect(parses(items)).toBe(true);
  });

  it("documento realmente incompatível continua UNSUPPORTED_LAYOUT", () => {
    const items = lines(["EXTRATO GENERICO FICTICIO", "CAFE DELTA FICTICIO 0,01", "TOTAL GERAL 10,00"]);
    const d = diagnoseItauLayout(doc(items));
    expect(d.layoutWouldBeDetected).toBe(false);
    expect(d.conditions.filter((c) => c.required).every((c) => !c.containedInLine)).toBe(true);
    expect(parseItauInvoice(doc(items))).toMatchObject({
      ok: false,
      error: { code: "UNSUPPORTED_LAYOUT", missing: ["HEADING_SUMMARY", "HEADING_PURCHASES", "LABEL_TOTAL_INVOICE"] },
    });
  });

  it("entrada malformada: inputValid=false sem lançar", () => {
    for (const bad of [null, {}, { pageCount: 1, pages: [] }, "x"]) {
      const d = diagnoseItauLayout(bad);
      expect(d.inputValid).toBe(false);
      expect(d.layoutWouldBeDetected).toBe(false);
    }
  });

  it("não vaza texto, valores, trechos: só booleanos, números e IDs constantes", () => {
    const items = lines(["SEGREDO-ABC FICTICIO 7.777,77", SUMMARY, `${TOTAL} 4.321,09`, PURCHASES, "03/02 ESTABELECIMENTO-XYZ 8.888,88"]);
    const json = JSON.stringify(diagnoseItauLayout(doc(items)));
    for (const s of ["SEGREDO", "ABC", "7.777", "4.321", "XYZ", "8.888", "ESTABELECIMENTO", "FICTICIO", "LOJA"]) expect(json).not.toContain(s);
    // todo valor é boolean, número ou string do conjunto constante de IDs/kind
    const walk = (v: unknown): void => {
      if (typeof v === "string") expect(v).toMatch(/^(HEADING|LABEL)(_[A-Z0-9]+)*$/);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(JSON.parse(json));
  });
});
