import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { extractPdfText, type ExtractedPdf } from "../../src/pdf/index.js";
import { ItauInvoiceSchema, ItauTransactionSchema } from "../../src/schemas/index.js";
import { parseItauInvoice, type ItauParseValue } from "../../src/institutions/itau/index.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD } from "../fixtures/synthetic/itau-like/build.mjs";

const dir = (f: string) => fileURLToPath(new URL(`../fixtures/synthetic/itau-like/${f}`, import.meta.url));
const expected = JSON.parse(readFileSync(dir("expected.json"), "utf8"));

let base: ExtractedPdf;
let baseValue: ItauParseValue;

function parseOk(x: ExtractedPdf, o = {}): ItauParseValue {
  const r = parseItauInvoice(x, o);
  if (!r.ok) throw new Error(`parse falhou: ${r.error.code} ${r.error.missing.join(",")}`);
  return r.value;
}

// A interpretação financeira permanece igual; as regiões devem refletir a geometria
// da variante, e portanto mudam quando o teste desloca ou reagrupa os itens.
function withoutRegions(v: ItauParseValue) {
  return {...v,
    transactionMeta:v.transactionMeta.map(({sourceRegion,...meta})=>meta),
    futureInstallments:{...v.futureInstallments,items:v.futureInstallments.items.map(({sourceRegion,...item})=>item)},
  };
}

beforeAll(async () => {
  base = await extractPdfText(dir("itau-like-invoice.pdf"), { password: USER_PASSWORD as string });
  baseValue = parseOk(base);
});

// ---- ordem esperada: página -> seção (pagamentos, compras, internacionais, encargos) -> coluna -> linha ----
interface ExpTx {
  page: number; column: "LEFT" | "RIGHT"; row: number; rawLine: string; date: string; description: string;
  amountCents: number; type: string; installment: { number: number; total: number } | null;
  reviewReasons: string[]; requiresReview: boolean;
}
const expPurchases = (expected.transactions as ExpTx[])
  .slice()
  .sort((a, b) => a.page - b.page || (a.column === b.column ? 0 : a.column === "LEFT" ? -1 : 1) || a.row - b.row);

const bySection = (v: ItauParseValue, s: string) =>
  v.transactions.map((t, i) => ({ t, m: v.transactionMeta[i]! })).filter((x) => x.m.section === s);

describe("transações contra a referência independente (expected.json)", () => {
  it("compras/saques: tipo, valor, parcela, página, coluna e ordem", () => {
    const got = bySection(baseValue, "PURCHASES");
    expect(got).toHaveLength(expPurchases.length);
    got.forEach(({ t, m }, i) => {
      const e = expPurchases[i]!;
      expect(t.rawExtracted.date, e.rawLine).toBe(e.date);
      expect(t.description).toBe(e.description);
      expect(t.amountCents).toBe(e.amountCents);
      expect(t.type).toBe(e.type);
      expect(t.installment).toEqual(e.installment);
      expect(m.page).toBe(e.page);
      expect(t.provenance.page).toBe(e.page);
      expect(m.column).toBe(e.column);
      expect(t.provenance.excerpt).toBe(e.rawLine);
      expect(t.reviewReasons).toEqual(e.reviewReasons);
      expect(t.requiresReview).toBe(e.requiresReview);
      expect(t.cardLastFour).toBeNull();
    });
  });

  it("tipos: compra, parcela do ciclo, estorno negativo, tarifa e desconhecido com revisão", () => {
    const p = bySection(baseValue, "PURCHASES").map((x) => x.t);
    expect(new Set(p.map((t) => t.type))).toEqual(new Set(["PURCHASE", "REFUND", "FEE", "UNKNOWN"]));
    expect(p.filter((t) => t.installment)).toHaveLength(1);
    const inst = p.find((t) => t.installment)!;
    expect(inst).toMatchObject({ amountCents: 25000, installment: { number: 3, total: 10 }, type: "PURCHASE" });
    const refund = p.find((t) => t.type === "REFUND")!;
    expect(refund.amountCents).toBe(-5000);
    const unk = p.filter((t) => t.type === "UNKNOWN");
    expect(unk).toHaveLength(1);
    expect(unk[0]).toMatchObject({ reviewReasons: ["UNKNOWN_TYPE"], requiresReview: true });
    expect(p.find((t) => t.type === "FEE")).toMatchObject({ amountCents: 1990, description: "ANUIDADE EXEMPLO" });
  });

  it("pagamento listado: um PAYMENT negativo, sem duplicar o resumo nem virar consumo", () => {
    const pay = bySection(baseValue, "PAYMENTS");
    expect(pay).toHaveLength(expected.payments.items.length);
    expect(pay[0]?.t).toMatchObject({ type: "PAYMENT", amountCents: -100000, description: "PAGAMENTO EFETUADO" });
    expect(baseValue.transactions.filter((t) => t.type === "PAYMENT")).toHaveLength(1);
    expect(baseValue.summary.payment).toMatchObject({ cents: -100000, date: "10/02" });
  });

  it("encargos > 0 viram FEE; totais e linhas de total nunca viram transação", () => {
    const ch = bySection(baseValue, "CHARGES").map((x) => x.t);
    expect(ch.map((t) => [t.description, t.amountCents, t.type])).toEqual([
      ["Juros do rotativo", 612, "FEE"],
      ["Juros de mora", 85, "FEE"],
      ["Multa por atraso", 400, "FEE"],
    ]);
    for (const t of ch) expect(t.reviewReasons).toEqual(["MISSING_DATE"]);
    for (const t of baseValue.transactions) {
      expect(t.description ?? "").not.toMatch(/^total|^repasse|^saldo|^limite|^pr[óo]xima|^demais/i);
    }
    expect(baseValue.transactions).toHaveLength(14 + 1 + 2 + 3);
  });

  it("nenhuma transação tem valor zero e todas passam em ItauTransactionSchema", () => {
    for (const t of baseValue.transactions) {
      expect(t.amountCents).not.toBe(0);
      expect(Number.isInteger(t.amountCents)).toBe(true);
      expect(ItauTransactionSchema.safeParse(t).success).toBe(true);
      expect(t.institution).toBe("ITAU");
      expect(t.reviewReasons).not.toContain("CARD_NOT_IDENTIFIED");
    }
  });

  it("datas: ano inferido do vencimento (hipótese) e registrado em warnings", () => {
    const t = bySection(baseValue, "PURCHASES")[0]!.t;
    expect(t.date).toBe("2025-02-03");
    expect(baseValue.warnings.some((w) => w.startsWith("YEAR_INFERRED_FROM_DUE_DATE"))).toBe(true);
  });
});

describe("internacional, projeção e pendências", () => {
  it("internacional: UMA transação BRL por compra, detalhes vinculados, IOF fora das transações", () => {
    const intl = bySection(baseValue, "INTERNATIONAL");
    expect(intl).toHaveLength(2);
    const d = baseValue.international.details;
    expect(d).toHaveLength(expected.international.transactions.length);
    d.forEach((x, i) => {
      const e = expected.international.transactions[i];
      expect(x).toMatchObject({
        currency: e.currency, foreignAmount: e.foreignAmount, exchangeRate: e.exchangeRate, amountBrlCents: e.amountBrlCents,
      });
      const tx = baseValue.transactions[x.transactionIndex]!;
      expect(tx).toMatchObject({ type: "PURCHASE", amountCents: e.amountBrlCents, description: e.description });
      expect(baseValue.transactionMeta[x.transactionIndex]?.section).toBe("INTERNATIONAL");
    });
    expect(new Set(d.map((x) => x.currency)).size).toBe(2); // moedas distintas nunca somadas
    expect(baseValue.international.iof?.cents).toBe(expected.international.iofCents);
    expect(baseValue.transactions.some((t) => /iof/i.test(t.description ?? ""))).toBe(false);
    expect(baseValue.summary.internationalTransactionsTotal?.cents).toBe(expected.international.totalTransactionsBrlCents);
    expect(baseValue.summary.internationalLaunchesTotal?.cents).toBe(expected.international.totalLaunchesBrlCents);
    expect(baseValue.warnings.some((w) => w.startsWith("IOF_NOT_TRANSACTION"))).toBe(true);
  });

  it("parcelas futuras: projeção fora das transações", () => {
    const f = baseValue.futureInstallments;
    const e = expected.futureInstallments;
    expect(f.isProjection).toBe(true);
    expect(f.isExpense).toBe(false);
    expect(f.items.map((i) => [i.installment.number, i.installment.total, i.amountCents])).toEqual(
      e.items.map((i: { installment: { number: number; total: number }; amountCents: number }) => [i.installment.number, i.installment.total, i.amountCents]),
    );
    expect(f.items.map((i) => i.dueMonth)).toEqual(["2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10"]);
    expect([f.nextInvoice?.cents, f.otherInvoices?.cents, f.total?.cents]).toEqual([e.nextInvoiceCents, e.otherInvoicesCents, e.totalFutureCents]);
    // só a parcela 03/10 do ciclo existe como transação; nenhuma das futuras
    expect(baseValue.transactions.filter((t) => t.installment)).toHaveLength(1);
    expect(baseValue.transactions.filter((t) => t.installment)[0]?.installment?.number).toBe(3);
  });

  it("pendências: incompleta e não reconhecida, sem valor inventado", () => {
    expect(baseValue.pending).toHaveLength(2);
    const [a, b] = expected.pending;
    expect(baseValue.pending[0]).toEqual({ page: a.page, section: "PURCHASES", column: a.column, rawText: a.rawLine, reason: "MISSING_AMOUNT" });
    expect(baseValue.pending[1]).toEqual({ page: b.page, section: "PURCHASES", column: b.column, rawText: b.rawLine, reason: "UNRECOGNIZED_LINE" });
    for (const p of baseValue.pending) expect(Object.keys(p).sort()).toEqual(["column", "page", "rawText", "reason", "section"]);
    expect(baseValue.transactions.some((t) => /LOJA EXEMPLO 09|ITEM NAO CLASSIFICADO/.test(t.description ?? ""))).toBe(false);
  });
});

describe("resumo, conciliação e checks", () => {
  it("campos do resumo em centavos com proveniência", () => {
    const s = baseValue.summary;
    const e = expected.summary;
    expect(s.previousInvoice?.cents).toBe(e.previousInvoiceCents);
    expect(s.payment?.cents).toBe(e.paymentCents);
    expect(s.financedBalance?.cents).toBe(e.financedBalanceCents);
    expect(s.currentLaunches?.cents).toBe(e.currentLaunchesCents);
    expect(s.totalInvoice?.cents).toBe(e.totalInvoiceCents);
    expect(s.minimumPayment?.cents).toBe(e.minimumPaymentCents);
    expect(s.dueDate).toMatchObject({ iso: "2025-03-10", raw: e.dueDate });
    expect(s.limitTotal?.cents).toBe(e.creditLimitCents);
    expect(s.limitUsed?.cents).toBe(expected.limits.usedCents);
    expect(s.limitAvailable?.cents).toBe(expected.limits.availableCents);
    expect(s.paymentsTotal?.cents).toBe(expected.payments.totalCents);
    expect(s.currentLaunchesTotal?.cents).toBe(expected.totalCurrentLaunchesPrintedCents);
    expect([s.charges.revolvingInterest?.cents, s.charges.lateInterest?.cents, s.charges.lateFee?.cents, s.charges.total?.cents]).toEqual([612, 85, 400, 1097]);
    expect(s.totalInvoice?.provenance.page).toBe(1);
    expect(s.currentLaunchesTotal?.provenance.page).toBe(3);
    expect(s.charges.total?.provenance.page).toBe(4);
  });

  it("conciliação conservadora: NOT_VERIFIABLE, sem total computado nem diferença", () => {
    expect(baseValue.reconciliation).toEqual({
      status: "NOT_VERIFIABLE", statedTotalCents: expected.summary.totalInvoiceCents, computedTotalCents: null, differenceCents: null,
    });

    expect(baseValue.warnings.some((w) => w.startsWith("FORMULAS_PENDING_HUMAN_APPROVAL"))).toBe(true);
    const inv = {
      institution: "ITAU", dueDate: baseValue.summary.dueDate?.iso ?? null, closingDate: null,
      statedTotalCents: baseValue.summary.totalInvoice?.cents ?? null,
      transactions: baseValue.transactions, reconciliation: baseValue.reconciliation, warnings: baseValue.warnings,
    };
    expect(ItauInvoiceSchema.safeParse(inv).success).toBe(true);
  });

  it("diagnóstico de classificação conta a parcela atual, projeções e destinos sem sobreposição", () => {
    const d = baseValue.classificationDiagnostics;
    expect(d.totals.currentInstallments).toBe(1);
    expect(d.totals.futureProjections).toBe(expected.futureInstallments.items.length);
    expect(d.totals.purchases).toBe(baseValue.transactions.filter((transaction) => transaction.type === "PURCHASE").length);
    expect(d.totals.classified).toBe(d.totals.inputLines);
    expect(d.totals.classified).toBe(
      baseValue.transactions.length + baseValue.futureInstallments.items.length + baseValue.pending.length + baseValue.ignored.length,
    );
    expect(JSON.stringify(d)).not.toMatch(/LOJA|2\.608|25000/);
  });

  it("sem checks comparativos: só o total impresso e o aviso de fórmulas pendentes", () => {
    expect(Object.keys(baseValue)).not.toContain("checks");
    expect(baseValue.reconciliation.computedTotalCents).toBeNull();
    expect(baseValue.reconciliation.differenceCents).toBeNull();
    // totais impressos seguem no resumo apenas como dados extraídos
    expect(baseValue.summary.paymentsTotal?.cents).toBe(-100000);
    expect(baseValue.summary.charges.total?.cents).toBe(1097);
    expect(baseValue.warnings.some((w) => w.startsWith("FORMULAS_PENDING_HUMAN_APPROVAL"))).toBe(true);
  });
});

// ---- variantes sintéticas em memória ----
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const clone = (x: ExtractedPdf): ExtractedPdf => structuredClone(x);
const shuffle = <T,>(a: T[], r: () => number): T[] => {
  const o = a.slice();
  for (let i = o.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [o[i], o[j]] = [o[j]!, o[i]!];
  }
  return o;
};

describe("variantes de extração (granularidade, ordem, espaços, y)", () => {
  it("itens embaralhados", () => {
    const v = clone(base);
    const r = rng(7);
    for (const p of v.pages) p.items = shuffle(p.items, r);
    expect(withoutRegions(parseOk(v))).toEqual(withoutRegions(baseValue));
  });

  it("frases inteiras por item, com espaços duplicados, NBSP e quebras", () => {
    const v = clone(base);
    for (const p of v.pages) {
      const groups = new Map<string, { x: number; y: number; parts: string[] }>();
      for (const it of p.items) {
        const key = `${it.y}|${it.x < 297.5 ? "L" : "R"}`;
        const g = groups.get(key) ?? { x: it.x, y: it.y, parts: [] };
        g.x = Math.min(g.x, it.x);
        g.parts.push(it.text);
        groups.set(key, g);
      }
      p.items = [...groups.values()].map((g) => ({ x: g.x, y: g.y, text: ` ${g.parts.join("").replace(/ /g, "\u00a0 ")}\n` }));
    }
    expect(withoutRegions(parseOk(v))).toEqual(withoutRegions(baseValue));
  });

  it("palavra por item, embaralhado, com jitter de y dentro da tolerância", () => {
    const v = clone(base);
    const r = rng(99);
    for (const p of v.pages) {
      const out: typeof p.items = [];
      for (const it of p.items) {
        const words = it.text.split(/\s+/).filter(Boolean);
        const boundary = it.x < 297.5 ? 297 : 595;
        const nominalWidth = words.reduce((width, word) => width + 6 * word.length + 3, 0);
        const availableWidth = Math.max(1, boundary - it.x);
        const scale = Math.min(1, availableWidth / Math.max(1, nominalWidth));
        let x = it.x;
        for (const w of words) {
          out.push({ text: w, x, y: it.y + (r() - 0.5) * 1.6 });
          x += (6 * w.length + 3) * scale;
        }
      }
      p.items = shuffle(out, r);
    }
    expect(withoutRegions(parseOk(v))).toEqual(withoutRegions(baseValue));
  });

  it("tolerância de y configurável", () => {
    const v = clone(base);
    let n = 0;
    for (const p of v.pages) p.items = p.items.map((it) => ({ ...it, y: it.y + (it.text.trim() && n++ % 2 ? 3 : 0) }));
    const strict = parseItauInvoice(v);
    expect(strict.ok ? strict.value : null).not.toEqual(baseValue);
    expect(withoutRegions(parseOk(v, { yTolerance: 4 }))).toEqual(withoutRegions(baseValue));
  });

  it("determinístico e sem mutar a entrada", () => {
    const v = structuredClone(base);
    const frozen = JSON.stringify(v);
    const a = parseOk(v);
    const b = parseOk(v);
    expect(a).toEqual(b);
    expect(JSON.stringify(v)).toBe(frozen);
  });
});

// ---- extrações sintéticas manuais ----
type Row = [number, number, string];
const mk = (...pages: Row[][]): ExtractedPdf => ({
  pageCount: pages.length,
  pages: pages.map((rows, i) => ({
    page: i + 1,
    text: "",
    items: rows.map(([x, y, text]) => ({ x, y, text })),
  })),
});
const L = 40;
const R = 310;
const V = 400;
const PG2: Row[] = [[L, 800, "Lançamentos: compras e saques"]];
const head = (due = "10/03/2025"): Row[] => [
  [L, 800, "Resumo da fatura em R$"],
  [L, 780, "Total desta fatura 100,00"],
  [L, 760, `Vencimento ${due}`],
];

describe("casos extremos sintéticos", () => {
  it("virada de ano: mês do lançamento > mês do vencimento => ano anterior", () => {
    const v = parseOk(mk([...head("10/01/2025"), [L, 700, "Lançamentos: compras e saques"], [L, 680, "20/12 LOJA EXEMPLO 90 10,00"], [L, 660, "02/01 LOJA EXEMPLO 91 20,00"]]));
    expect(v.transactions.map((t) => t.date)).toEqual(["2024-12-20", "2025-01-02"]);
  });

  it("sem vencimento: data nula com MISSING_DATE e revisão; aviso fixo", () => {
    const rows = head().filter((r) => !r[2].startsWith("Vencimento "));
    const v = parseOk(mk([...rows, [L, 700, "Lançamentos: compras e saques"], [L, 680, "20/12 LOJA EXEMPLO 90 10,00"]]));
    expect(v.transactions[0]).toMatchObject({ date: null, reviewReasons: ["MISSING_DATE"], requiresReview: true });
    expect(v.warnings.some((w) => w.startsWith("DUE_DATE_UNAVAILABLE"))).toBe(true);
  });

  it("valores zero viram pendência, nunca transação; encargo zero fica só no resumo", () => {
    const v = parseOk(mk([
      ...head(),
      [L, 700, "Lançamentos: compras e saques"], [L, 680, "03/02 LOJA EXEMPLO 92 0,00"],
      [L, 600, "Encargos cobrados nesta fatura"], [L, 580, "Juros do rotativo 0,00"],
      [L, 560, "Multa por atraso 4,00"],
    ]));
    expect(v.transactions.map((t) => t.amountCents)).toEqual([400]);
    expect(v.pending).toEqual([{ page: 1, section: "PURCHASES", column: "LEFT", rawText: "03/02 LOJA EXEMPLO 92 0,00", reason: "ZERO_AMOUNT" }]);
    expect(v.summary.charges.revolvingInterest?.cents).toBe(0);
  });

  it("pagamento com sinal positivo é UNKNOWN com revisão; valor inválido e linha longa são pendências", () => {
    const v = parseOk(mk([
      ...head(),
      [L, 700, "Pagamentos efetuados"], [L, 680, "10/02 PAGAMENTO EXEMPLO 50,00"], [L, 660, "11/02 PAGAMENTO EXEMPLO 1,5"],
      [L, 640, `12/02 ${"X".repeat(400)} 5,00`],
    ], PG2));
    expect(v.transactions[0]).toMatchObject({ type: "UNKNOWN", amountCents: 5000, requiresReview: true });
    expect(v.pending.map((p) => p.reason)).toEqual(["MISSING_AMOUNT", "LINE_TOO_LONG"]);
  });

  it("parcela inválida: sem número/total e com INVALID_INSTALLMENT", () => {
    const v = parseOk(mk([...head(), [L, 700, "Lançamentos: compras e saques"], [L, 680, "03/02 LOJA EXEMPLO 93 11/10 10,00"]]));
    expect(v.transactions[0]).toMatchObject({ installment: null, reviewReasons: ["INVALID_INSTALLMENT"], requiresReview: true });
    expect(v.transactions[0]?.rawExtracted.installment).toBe("11/10");
  });

  it("internacional com estorno e sinais inconsistentes", () => {
    const v = parseOk(mk([
      ...head(),
      [L, 700, "Lançamentos internacionais"],
      [L, 680, "03/02 SERVICO EXEMPLO INTL USD 10,00 COT 5,0000 -50,00"],
      [L, 660, "04/02 SERVICO EXEMPLO INTL USD 10,00 COT 5,0000 -50,00X"],
      [L, 640, "05/02 SERVICO EXEMPLO INTL USD -10,00 COT 5,0000 50,00"],
    ], PG2));
    expect(v.pending.map((p) => p.reason)).toEqual(["INCONSISTENT_SIGN", "MISSING_AMOUNT", "INCONSISTENT_SIGN"]);
    expect(v.transactions).toHaveLength(0);
  });

  it("linha de lançamento fora de qualquer seção vira pendência (não é descartada em silêncio)", () => {
    const v = parseOk(mk([...head(), [L, 700, "05/02 LOJA EXEMPLO 94 10,00"]], PG2));
    expect(v.pending).toEqual([{ page: 1, section: "SUMMARY", column: "LEFT", rawText: "05/02 LOJA EXEMPLO 94 10,00", reason: "OUTSIDE_SECTION" }]);
    expect(v.transactions).toHaveLength(0);
  });

  it("rótulo duplicado com valor conflitante: mantém o primeiro e avisa", () => {
    const v = parseOk(mk([...head(), [L, 700, "Total desta fatura 999,00"]], PG2));
    expect(v.summary.totalInvoice?.cents).toBe(10000);
    expect(v.warnings.some((w) => w.startsWith("DUPLICATE_LABEL_CONFLICT"))).toBe(true);
  });

  it("não infere cartão nem responsável", () => {
    const v = parseOk(mk([...head(), [L, 700, "Lançamentos: compras e saques"], [L, 680, "03/02 CARTAO FINAL 1234 LOJA 10,00"]]));
    expect(v.transactions[0]?.cardLastFour).toBeNull();
    expect(JSON.stringify(v)).not.toMatch(/responsavel|owner/i);
  });
});

const PURCH: Row[] = [[L, 700, "Lançamentos: compras e saques"]];
const purchases = (...lines: string[]): ItauParseValue =>
  parseOk(mk([...head(), ...PURCH, ...lines.map((l, i): Row => [L, 680 - i * 20, l])]));

describe("classificação conservadora (falsos positivos)", () => {
  it.each([
    ["03/02 JUROS DO SOL LTDA 10,00"],
    ["03/02 AJUSTE FINO LOJA 10,00"],
    ["03/02 ANUIDADE CLUBE 10,00"],
    ["03/02 TARIFA BAR EXEMPLO 10,00"],
    ["03/02 MULTA PARK 10,00"],
  ])("compra com palavra-chave em compras continua PURCHASE: %s", (line) => {
    const v = purchases(line);
    expect(v.transactions[0]).toMatchObject({ type: "PURCHASE", reviewReasons: [], requiresReview: false });
  });

  it("palavra-chave no meio da descrição também é PURCHASE", () => {
    expect(purchases("03/02 LOJA JUROS E AJUSTE 10,00").transactions[0]?.type).toBe("PURCHASE");
  });

  it("rótulos exatos e inequívocos da fixture: anuidade => FEE, ajuste => UNKNOWN com revisão", () => {
    const v = purchases("03/02 ANUIDADE EXEMPLO 19,90", "04/02 AJUSTE EXEMPLO XYZ 5,00");
    expect(v.transactions[0]).toMatchObject({ type: "FEE", amountCents: 1990, requiresReview: false });
    expect(v.transactions[1]).toMatchObject({ type: "UNKNOWN", reviewReasons: ["UNKNOWN_TYPE"], requiresReview: true });
  });

  it("FEE com valor negativo nunca vira REFUND: UNKNOWN com revisão", () => {
    const v = purchases("03/02 ANUIDADE EXEMPLO -19,90");
    expect(v.transactions[0]).toMatchObject({ type: "UNKNOWN", amountCents: -1990, reviewReasons: ["UNKNOWN_TYPE"], requiresReview: true });
  });

  it("compra com valor negativo sem rótulo de estorno vira UNKNOWN, não REFUND", () => {
    const v = purchases("03/02 LOJA EXEMPLO 95 -10,00");
    expect(v.transactions[0]).toMatchObject({ type: "UNKNOWN", requiresReview: true, reviewReasons: ["UNKNOWN_TYPE"] });
  });

  it("estorno só por rótulo explícito ESTORNO e valor negativo; positivo é UNKNOWN", () => {
    const v = purchases("03/02 ESTORNO LOJA EXEMPLO 96 -10,00", "04/02 ESTORNO LOJA EXEMPLO 97 10,00");
    expect(v.transactions.map((t) => t.type)).toEqual(["REFUND", "UNKNOWN"]);
  });

  it("encargo com valor negativo na seção de encargos é UNKNOWN, nunca REFUND", () => {
    const v = parseOk(mk([...head(), ...PURCH, [L, 600, "Encargos cobrados nesta fatura"], [L, 580, "Multa por atraso -4,00"]]));
    const c = v.transactions.find((_, i) => v.transactionMeta[i]?.section === "CHARGES");
    expect(c).toMatchObject({ type: "UNKNOWN", amountCents: -400, requiresReview: true });
  });

  it("internacional negativo coerente também não é reclassificado como REFUND", () => {
    const v = parseOk(mk([...head(), ...PURCH, [L, 600, "Lançamentos internacionais"], [L, 580, "03/02 SERVICO EXEMPLO INTL USD -10,00 COT 5,0000 -50,00"]]));
    expect(v.transactions[0]?.type).toBe("UNKNOWN");
  });
});

describe("seção de encargos: nada é descartado em silêncio", () => {
  const charges = (...rows: Row[]) => parseOk(mk([...head(), ...PURCH, [L, 600, "Encargos cobrados nesta fatura"], ...rows]));

  it("textos informativos conhecidos da fixture são ignorados", () => {
    const v = charges([L, 580, "Informativo (ficticio): taxa exemplo de juros do rotativo 10,50% ao mes."]);
    expect(v.pending).toEqual([]);
  });

  it("linha desconhecida sem valor vira pendência UNRECOGNIZED_LINE", () => {
    const v = charges([L, 580, "Texto novo desconhecido sem valor"]);
    expect(v.pending).toEqual([{ page: 1, section: "CHARGES", column: "LEFT", rawText: "Texto novo desconhecido sem valor", reason: "UNRECOGNIZED_LINE" }]);
    expect(v.transactions).toHaveLength(0);
  });

  it("rótulo de encargo sem valor vira MISSING_AMOUNT", () => {
    const v = charges([L, 580, "Juros de mora"]);
    expect(v.pending).toMatchObject([{ section: "CHARGES", reason: "MISSING_AMOUNT", rawText: "Juros de mora" }]);
  });

  it("linha desconhecida com valor continua pendência; linha longa é truncada", () => {
    const v = charges([L, 580, "Taxa estranha 3,00"], [L, 560, "X ".repeat(200)]);
    expect(v.pending.map((p) => p.reason)).toEqual(["UNRECOGNIZED_LINE", "LINE_TOO_LONG"]);
  });

  it("a fixture base não gera pendências extras em encargos", () => {
    expect(baseValue.pending.filter((p) => p.section === "CHARGES")).toEqual([]);
  });
});

describe("layout não suportado, entrada inválida e sigilo", () => {
  const SECRET = "SEGREDO-SINTETICO-XYZ";
  it("sem rótulos obrigatórios: UNSUPPORTED_LAYOUT sem ecoar conteúdo", () => {
    const r = parseItauInvoice(mk([[L, 800, `Documento qualquer ${SECRET}`], [L, 780, "03/02 LOJA EXEMPLO 10,00"]]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("UNSUPPORTED_LAYOUT");
    expect([...r.error.missing]).toEqual(["HEADING_SUMMARY", "HEADING_PURCHASES", "LABEL_TOTAL_INVOICE"]);
    const dump = JSON.stringify(r.error);
    expect(dump).not.toContain(SECRET);
    expect(dump).not.toContain("LOJA EXEMPLO");
  });

  it("falta de um só rótulo obrigatório é detectada", () => {
    const rows = head().filter((r) => !r[2].startsWith("Total desta fatura "));
    const r = parseItauInvoice(mk([...rows, [L, 700, "Lançamentos: compras e saques"]]));
    expect(r).toMatchObject({ ok: false, error: { code: "UNSUPPORTED_LAYOUT", missing: ["LABEL_TOTAL_INVOICE"] } });
  });

  it("entrada malformada e opções inválidas => erros tipados", () => {
    for (const bad of [null, {}, { pageCount: 1, pages: [] }, { pageCount: 1, pages: [{ page: 1, text: "", items: [{ text: "a", x: NaN, y: 1 }] }] }]) {
      expect(parseItauInvoice(bad as never)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    }
    for (const o of [
      { yTolerance: -1 }, { yTolerance: NaN }, { columnSplitX: Infinity },
      { splitXTolerance: -1 }, { splitXTolerance: Number.POSITIVE_INFINITY },
    ]) {
      expect(parseItauInvoice(base, o)).toMatchObject({ ok: false, error: { code: "INVALID_CONFIG" } });
    }
  });

  it("não escreve em console/stdout/stderr, em sucesso ou erro", () => {
    const out: string[] = [];
    const grab = (...a: unknown[]) => void out.push(a.map(String).join(" "));
    for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation(grab);
    vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((c: unknown) => (out.push(String(c)), true));
    parseItauInvoice(base);
    parseItauInvoice(mk([[L, 800, SECRET]]));
    parseItauInvoice(null as never);
    expect(out).toEqual([]);
    vi.restoreAllMocks();
  });

  it("o módulo não usa console, E/S nem rede", () => {
    const src = ["parse.ts", "lines.ts", "schema.ts", "errors.ts"]
      .map((f) => readFileSync(fileURLToPath(new URL(`../../src/institutions/itau/${f}`, import.meta.url)), "utf8"))
      .join("\n");
    expect(src).not.toMatch(/console\.|node:fs|node:http|child_process|fetch\(|process\.(argv|env)/);
  });
});
