// Testes independentes FAT-006: contrato normalizado generico/sintetico (nao ha afirmacao de
// compatibilidade com faturas Itau reais). Golden escrito a mao em tests/golden.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { InvoiceSchema } from "../../src/schemas/index.js";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const golden = (): Json =>
  JSON.parse(readFileSync(fileURLToPath(new URL("../golden/invoice.synthetic.golden.json", import.meta.url)), "utf8"));

/** Aplica uma mutacao sobre uma copia nova do golden. */
function mutated(fn: (inv: Json) => void): Json {
  const inv = golden();
  fn(inv);
  return inv;
}
const rejected = (inv: Json) => expect(InvoiceSchema.safeParse(inv).success).toBe(false);

describe("InvoiceSchema x golden sintetico", () => {
  it("golden valido e soma manual dos centavos bate", () => {
    const parsed = InvoiceSchema.safeParse(golden());
    expect(parsed.success).toBe(true);
    const sum = golden().transactions
      .filter((t: Json) => t.type !== "PAYMENT")
      .reduce((a: number, t: Json) => a + t.amountCents, 0);
    expect(sum).toBe(19895);
    expect(golden().reconciliation.differenceCents).toBe(0);
  });

  it("preserva proveniencia (pagina 1-based) e bruto extraido separado do normalizado", () => {
    const r = InvoiceSchema.parse(golden());
    expect(r.transactions.map((t) => t.provenance.page)).toEqual([1, 1, 2, 2, 2]);
    expect(r.transactions[1]?.rawExtracted.amount).toBe("50,00");
    expect(r.transactions[1]?.amountCents).toBe(5000);
    expect(r.transactions[4]?.cardLastFour).toBeNull();
  });

  it.each([
    ["centavos float", (i: Json) => (i.transactions[0].amountCents = 123.45)],
    ["centavos string", (i: Json) => (i.transactions[0].amountCents = "12345")],
    ["centavos NaN/inseguro", (i: Json) => (i.transactions[0].amountCents = Number.MAX_SAFE_INTEGER + 2)],
    ["valor zero", (i: Json) => (i.transactions[0].amountCents = 0)],
    ["compra negativa", (i: Json) => (i.transactions[0].amountCents = -12345)],
    ["estorno positivo", (i: Json) => (i.transactions[2].amountCents = 2000)],
    ["pagamento positivo", (i: Json) => (i.transactions[3].amountCents = 50000)],
    ["cartao nulo sem motivo", (i: Json) => { i.transactions[4].reviewReasons = []; i.transactions[4].requiresReview = false; }],
    ["cartao nulo com requiresReview falso", (i: Json) => (i.transactions[4].requiresReview = false)],
    ["cartao com formato invalido", (i: Json) => (i.transactions[0].cardLastFour = "11")],
    ["parcela numero > total", (i: Json) => (i.transactions[1].installment = { number: 11, total: 10 })],
    ["parcela zero", (i: Json) => (i.transactions[1].installment = { number: 0, total: 10 })],
    ["parcela parcial", (i: Json) => (i.transactions[1].installment = { number: 3, total: null })],
    ["parcela fracionaria", (i: Json) => (i.transactions[1].installment = { number: 1.5, total: 10 })],
    ["pagina de proveniencia 0", (i: Json) => (i.transactions[0].provenance.page = 0)],
    ["data impossivel", (i: Json) => (i.transactions[0].date = "2026-02-30")],
    ["tipo desconhecido fora do enum", (i: Json) => (i.transactions[0].type = "OTHER")],
    ["instituicao nao suportada", (i: Json) => (i.institution = "OUTRO")],
    ["conciliacao: diferenca inconsistente", (i: Json) => (i.reconciliation.differenceCents = 5)],
    ["conciliacao: VERIFIED com diferenca", (i: Json) => { i.reconciliation.computedTotalCents = 19000; i.reconciliation.differenceCents = -895; }],
    ["conciliacao: DIFFERENCE sem diferenca", (i: Json) => (i.reconciliation.status = "DIFFERENCE")],
    ["conciliacao: NOT_VERIFIABLE com totais completos", (i: Json) => (i.reconciliation.status = "NOT_VERIFIABLE")],
    ["conciliacao: total ausente mas VERIFIED", (i: Json) => { i.reconciliation.computedTotalCents = null; i.reconciliation.differenceCents = null; }],
    ["total da fatura diverge da conciliacao", (i: Json) => (i.statedTotalCents = 19896)],
    ["campo obrigatorio ausente", (i: Json) => delete i.reconciliation],
  ])("rejeita: %s", (_name, fn) => rejected(mutated(fn)));

  it("aceita estado legitimo de diferenca sem ajuste silencioso", () => {
    const inv = mutated((i) => {
      i.reconciliation = { status: "DIFFERENCE", statedTotalCents: 19895, computedTotalCents: 19000, differenceCents: -895 };
    });
    expect(InvoiceSchema.safeParse(inv).success).toBe(true);
  });

  it("aceita NOT_VERIFIABLE com componentes nulos e centavo minimo", () => {
    const inv = mutated((i) => {
      i.statedTotalCents = null;
      i.reconciliation = { status: "NOT_VERIFIABLE", statedTotalCents: null, computedTotalCents: null, differenceCents: null };
      i.transactions[0].amountCents = 1;
    });
    expect(InvoiceSchema.safeParse(inv).success).toBe(true);
  });
});