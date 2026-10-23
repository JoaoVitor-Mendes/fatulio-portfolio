import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { extractPdfText } from "../../../../src/pdf/index.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD, buildExpected, buildPdf } from "./build.mjs";

const PASSWORD: string = USER_PASSWORD;
const file = (f: string) => fileURLToPath(new URL(f, import.meta.url));
const read = (f: string) => readFileSync(file(f));
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const pdfPath = file("itau-like-invoice.pdf");

interface Tx {
  page: number; column: "LEFT" | "RIGHT"; row: number; rawLine: string; date: string; description: string;
  amountCents: number; type: string; installment: { number: number; total: number } | null;
  cardLastFour: string | null; reviewReasons: string[]; requiresReview: boolean;
}
const expected = JSON.parse(read("expected.json").toString("utf8"));
const txs: Tx[] = expected.transactions;

/** Converte "1.234,56"/"-50,00" em centavos; apenas para checar a coerência da referência manual. */
const cents = (s: string) => {
  const neg = s.startsWith("-");
  const [i, f] = s.replace("-", "").replace(/\./g, "").split(",");
  return (neg ? -1 : 1) * (Number(i) * 100 + Number(f));
};
/** pdfjs entrega palavras e espaços como itens separados; o texto linear tem espaços repetidos. */
const norm = (s: string) => s.replace(/\s+/g, " ");
interface It { text: string; x: number; y: number }
/**
 * Localiza uma linha de referência como sequência de palavras consecutivas. O pdfjs não é estável na
 * granularidade dos itens (a coluna esquerda sai palavra a palavra; a direita, como um item único),
 * então os itens são expandidos em palavras; só a primeira palavra de cada item tem x conhecido.
 */
function findLine(items: It[], raw: string): { first: It; seq: number; last: number } | undefined {
  const words = items.flatMap((it) =>
    it.text.split(/\s+/).filter(Boolean).map((w, k) => ({ text: w, x: it.x, y: it.y, itemStart: k === 0 })),
  );
  const tokens = raw.split(" ");
  for (let s = 0; s + tokens.length <= words.length; s++) {
    if (tokens.every((tk, k) => words[s + k]?.text === tk)) {
      const w = words[s]!;
      return { first: { text: w.text, x: w.x, y: w.y }, seq: s, last: s + tokens.length - 1 };
    }
  }
  return undefined;
}const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

async function open(password?: string) {
  const data = new Uint8Array(read("itau-like-invoice.pdf"));
  return pdfjs.getDocument({ data, password, verbosity: 0 }).promise;
}

describe("fixture itau-like protegida", () => {
  it("abre com a senha correta (4 páginas, synthetic-only) e falha sem/errada", async () => {
    const doc = await open(PASSWORD);
    expect(doc.numPages).toBe(4);
    expect(((await doc.getMetadata()).info as Record<string, string>).Keywords).toBe("synthetic-only");
    await doc.loadingTask.destroy();
    for (const pw of [undefined, "senha-errada"]) {
      const err = await open(pw).then(() => null, (e: { name: string; message: string }) => e);
      expect(err?.name).toBe("PasswordException");
      expect(err?.message).not.toContain(PASSWORD);
    }
  });

  it("senha é diferente da fixture sintética anterior", async () => {
    // @ts-expect-error módulo .mjs sem tipos
    const prev = (await import("../build.mjs")) as { USER_PASSWORD: string };
    expect(prev.USER_PASSWORD).not.toBe(PASSWORD);
  });

  it("hashes conferem com SHA256SUMS, expected.json e README", () => {
    const sums = read("SHA256SUMS").toString("utf8");
    expect(sums).toContain(`${sha(read("itau-like-invoice.pdf"))}  itau-like-invoice.pdf`);
    expect(sums).toContain(`${sha(read("expected.json"))}  expected.json`);
    expect(expected.pdfSha256).toBe(sha(read("itau-like-invoice.pdf")));
    const readme = read("README.md").toString("utf8");
    expect(readme).toContain(expected.pdfSha256);
    expect(readme).toContain(sha(read("expected.json")));
    expect(readme).toContain("não comprova compatibilidade com faturas reais");
    expect(readme).toContain("100% sintético");
    expect(readme).toContain("fora do escopo do fluxo Itaú");
  });

  it("o gerador reproduz os arquivos byte a byte e não depende de parser nem de src/", () => {
    const pdf = buildPdf() as Buffer;
    expect(sha(pdf)).toBe(sha(read("itau-like-invoice.pdf")));
    expect(`${JSON.stringify(buildExpected(pdf), null, 2)}\n`).toBe(read("expected.json").toString("utf8"));
    const gen = ["build.mjs", "data.mjs", "pdf-crypto.mjs", "generate.mjs"].map((f) => read(f).toString("utf8")).join("\n");
    const specs = [...gen.matchAll(/^\s*(?:import|export)\b[^\n]*?from\s+"([^"]+)"/gm)].map((m) => m[1] as string);
    expect(specs.length).toBeGreaterThan(0);
    for (const s of specs) expect(s.startsWith("node:") || s.startsWith("./")).toBe(true);
    expect(readFileSync(fileURLToPath(import.meta.url), "utf8")).not.toContain(["write", "FileSync"].join(""));
  });
});

describe("referência manual: coerência", () => {
  it("valores inteiros, tipos permitidos, linha bruta coerente com valor e sem cartão", () => {
    for (const t of txs) {
      expect(Number.isInteger(t.amountCents)).toBe(true);
      expect(["PURCHASE", "REFUND", "FEE", "UNKNOWN"]).toContain(t.type);
      expect(t.cardLastFour).toBeNull();
      // Emenda 1 do ADR-003: cartão fora do escopo; ausência não gera motivo nem revisão.
      expect(t.reviewReasons).not.toContain("CARD_NOT_IDENTIFIED");
      expect(t.requiresReview).toBe(t.reviewReasons.length > 0);
      expect(t.requiresReview).toBe(t.type === "UNKNOWN");
      expect(t.reviewReasons).toEqual(t.type === "UNKNOWN" ? ["UNKNOWN_TYPE"] : []);
      expect(cents(t.rawLine.split(" ").at(-1) as string)).toBe(t.amountCents);
      expect(t.rawLine.startsWith(`${t.date} ${t.description}`)).toBe(true);
    }
    expect(new Set(txs.map((t) => t.type))).toEqual(new Set(["PURCHASE", "REFUND", "FEE", "UNKNOWN"]));
    expect(txs.find((t) => t.type === "UNKNOWN")?.reviewReasons).toEqual(["UNKNOWN_TYPE"]);
    expect(txs.filter((t) => t.requiresReview)).toHaveLength(1);
    expect(expected.hypotheses.join(" ")).toContain("Emenda 1 do ADR-003");
    expect(txs.filter((t) => t.type === "REFUND").every((t) => t.amountCents < 0)).toBe(true);
    const inst = txs.filter((t) => t.installment);
    expect(inst).toHaveLength(1);
    expect(inst[0]).toMatchObject({ installment: { number: 3, total: 10 }, amountCents: 25000 });
  });

  it("totais que batem e o que não bate de propósito", () => {
    const e = expected;
    const domestic = sum(txs.map((t) => t.amountCents));
    const intl = sum(e.international.transactions.map((t: { amountBrlCents: number }) => t.amountBrlCents));
    expect(domestic).toBe(220463);
    expect(intl).toBe(e.international.totalTransactionsBrlCents);
    expect(intl + e.international.iofCents).toBe(e.international.totalLaunchesBrlCents);
    expect(domestic + e.international.totalLaunchesBrlCents).toBe(e.summary.currentLaunchesCents);
    expect(e.summary.currentLaunchesCents).toBe(e.totalCurrentLaunchesPrintedCents);
    expect(e.summary.previousInvoiceCents + e.summary.paymentCents).toBe(e.summary.financedBalanceCents);
    expect(sum(e.payments.items.map((p: { amountCents: number }) => p.amountCents))).toBe(e.payments.totalCents);
    expect(e.payments.isConsumption).toBe(false);
    expect(sum(e.charges.items.map((c: { amountCents: number }) => c.amountCents))).toBe(e.charges.totalCents);
    const fut = e.futureInstallments;
    expect(fut.isProjection).toBe(true);
    expect(fut.isExpense).toBe(false);
    expect(sum(fut.items.map((i: { amountCents: number }) => i.amountCents))).toBe(fut.totalFutureCents);
    expect(fut.nextInvoiceCents + fut.otherInvoicesCents).toBe(fut.totalFutureCents);
    expect(e.limits.usedCents + e.limits.availableCents).toBe(e.limits.totalCents);
    const computed = e.summary.financedBalanceCents + e.summary.currentLaunchesCents + e.charges.totalCents;
    expect(computed).toBe(260733);
    expect(e.summary.totalInvoiceCents - computed).toBe(100);
    const diff = e.reconciliation.filter((r: { status: string }) => r.status === "DIFFERENCE");
    expect(diff).toHaveLength(1);
    expect(diff[0]).toMatchObject({ name: "invoiceTotal", statedCents: 260833, computedCents: 260733, differenceCents: -100 });
    for (const r of e.reconciliation.filter((x: { status: string }) => x.status === "VERIFIED")) {
      expect(r.statedCents).toBe(r.computedCents);
    }
    expect(e.hypotheses.length).toBeGreaterThanOrEqual(8);
    expect(e.pending.map((p: { kind: string }) => p.kind)).toEqual(["INCOMPLETE_LINE", "UNRECOGNIZED_LINE"]);
  });
});

describe("extração por src/pdf (sem parser novo)", () => {
  it("expõe os rótulos esperados em cada página, com proveniência", async () => {
    const r = await extractPdfText(pdfPath, { password: PASSWORD });
    expect(r.pageCount).toBe(4);
    expect(r.pages.map((p) => p.page)).toEqual([1, 2, 3, 4]);
    const T = (n: number) => norm(r.pages[n - 1]?.text ?? "");
    for (const l of ["Resumo da fatura em R$", "Total da fatura anterior 1.200,00", "Pagamento efetuado em 10/02 -1.000,00",
      "Saldo financiado 200,00", "Lançamentos atuais 2.396,36", "Total desta fatura 2.608,33", "Pagamento mínimo 391,00",
      "Vencimento 10/03/2025", "Limite total de crédito 5.000,00"]) expect(T(1)).toContain(l);
    for (const l of ["Pagamentos efetuados", "Total dos pagamentos -1.000,00", "Lançamentos: compras e saques"]) expect(T(2)).toContain(l);
    for (const l of ["Lançamentos: compras e saques", "Lançamentos internacionais", "Repasse de IOF em R$ 6,48",
      "Total transações inter. em R$ 185,25", "Total lançamentos inter. em R$ 191,73", "Total dos lançamentos atuais 2.396,36",
      "Compras parceladas - próximas faturas"]) expect(T(3)).toContain(l);
    for (const l of ["Compras parceladas - próximas faturas", "Próxima fatura 250,00", "Demais faturas 1.500,00",
      "Total para próximas faturas 1.750,00", "Limites de crédito", "Limite utilizado 3.120,00", "Limite disponível 1.880,00",
      "Encargos cobrados nesta fatura", "Juros do rotativo 6,12", "Juros de mora 0,85", "Multa por atraso 4,00", "Total dos encargos 10,97"]) expect(T(4)).toContain(l);
  });

  it("todas as linhas de referência (inclusive incompleta e não reconhecida) aparecem na página esperada", async () => {
    const r = await extractPdfText(pdfPath, { password: PASSWORD });
    const lines: Array<[number, string]> = [
      ...txs.map((t): [number, string] => [t.page, t.rawLine]),
      ...expected.payments.items.map((p: { page: number; rawLine: string }): [number, string] => [p.page, p.rawLine]),
      ...expected.international.transactions.map((t: { page: number; rawLine: string }): [number, string] => [t.page, t.rawLine]),
      ...expected.futureInstallments.items.map((t: { page: number; rawLine: string }): [number, string] => [t.page, t.rawLine]),
      ...expected.pending.map((p: { page: number; rawLine: string }): [number, string] => [p.page, p.rawLine]),
    ];
    for (const [page, raw] of lines) {
      expect(findLine(r.pages[page - 1]?.items ?? [], raw), `p${page}: ${raw}`).toBeDefined();
    }
    expect(norm(r.pages[1]?.text ?? "")).toContain("12/02 LOJA EXEMPLO 09 REF 7731"); // incompleta intercalada com a não reconhecida
  });
  it("colunas: x distintos, mesma ordenada por linha e sequência linear intercalada", async () => {
    const r = await extractPdfText(pdfPath, { password: PASSWORD });
    for (const page of [2, 3]) {
      const items = r.pages[page - 1]?.items ?? [];
      for (const t of txs.filter((x) => x.page === page)) {
        const f = findLine(items, t.rawLine);
        expect(f, t.rawLine).toBeDefined();
        expect(f?.first.x).toBe(expected.columns[t.column].x);
        expect(Number.isFinite(f?.first.y)).toBe(true);
      }
      for (const row of page === 2 ? [1, 2, 3, 4] : [1, 2, 3]) {
        const l = findLine(items, txs.find((x) => x.page === page && x.column === "LEFT" && x.row === row)!.rawLine)!;
        const rt = findLine(items, txs.find((x) => x.page === page && x.column === "RIGHT" && x.row === row)!.rawLine)!;
        expect(l.first.y).toBe(rt.first.y);
        expect(l.first.x).toBeLessThan(rt.first.x);
        expect(rt.seq).toBe(l.last + 1); // intercalado na ordem linear, não por coluna
      }
      // Reordenar por (coluna, y desc) separa as colunas: esquerda inteira antes da direita.
      const col = (x: number) => (x < 200 ? 0 : 1);
      const starts = items.filter((i) => /^\d\d\/\d\d(\s|$)/.test(i.text));
      const cols = [...starts].sort((a, b) => col(a.x) - col(b.x) || b.y - a.y).map((i) => col(i.x));
      expect(cols).toEqual([...cols].sort());
      expect(new Set(starts.map((i) => col(i.x)))).toEqual(new Set([0, 1]));
    }
  });
});