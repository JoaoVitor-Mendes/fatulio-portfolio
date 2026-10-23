// FAT-006: regra de conciliacao do contrato (generico/sintetico; sem afirmar compatibilidade com
// faturas Itau reais). O schema NAO presume total calculado = soma dos lancamentos: a conciliacao
// valida apenas a consistencia interna entre os totais declarados e a diferenca.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { InvoiceSchema } from "../../src/schemas/index.js";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const golden = (): Json =>
  JSON.parse(readFileSync(fileURLToPath(new URL("../golden/invoice.synthetic.golden.json", import.meta.url)), "utf8"));

function withReconciliation(stated: number | null, computed: number | null, difference: number | null, status: string): Json {
  const inv = golden();
  inv.statedTotalCents = stated;
  inv.reconciliation = { status, statedTotalCents: stated, computedTotalCents: computed, differenceCents: difference };
  return inv;
}
const ok = (inv: Json) => InvoiceSchema.safeParse(inv).success;

describe("regra de conciliacao (sintetico)", () => {
  it("(1) soma de PAYMENT/REFUND/FEE dos lancamentos pode diferir do total computado e ainda ser aceita", () => {
    const inv = golden();
    inv.transactions[3].amountCents = -50000; // PAYMENT
    inv.transactions[2].amountCents = -2000; // REFUND
    // Soma manual de todos os lancamentos = 12345 + 5000 - 2000 - 50000 + 4550 = -30105
    const sum = inv.transactions.reduce((a: number, t: Json) => a + t.amountCents, 0);
    expect(sum).toBe(-30105);
    inv.statedTotalCents = 777;
    inv.reconciliation = { status: "DIFFERENCE", statedTotalCents: 777, computedTotalCents: 1000, differenceCents: 223 };
    expect(sum).not.toBe(inv.reconciliation.computedTotalCents);
    expect(ok(inv)).toBe(true);
    // idem com uma tarifa (FEE) positiva adicionada
    inv.transactions.push({
      ...golden().transactions[0],
      description: "TARIFA FICTICIA",
      amountCents: 990,
      type: "FEE",
    });
    expect(ok(inv)).toBe(true);
  });

  it("(2) differenceCents = computed - stated; VERIFIED e DIFFERENCE refletem isso", () => {
    expect(ok(withReconciliation(10000, 10000, 0, "VERIFIED"))).toBe(true);
    expect(ok(withReconciliation(10000, 10001, 1, "DIFFERENCE"))).toBe(true);
    expect(ok(withReconciliation(10000, 9999, -1, "DIFFERENCE"))).toBe(true);
    // sinal invertido (stated - computed) e valores arbitrarios sao rejeitados
    expect(ok(withReconciliation(10000, 10001, -1, "DIFFERENCE"))).toBe(false);
    expect(ok(withReconciliation(10000, 10001, 0, "DIFFERENCE"))).toBe(false);
    expect(ok(withReconciliation(10000, 10001, null, "DIFFERENCE"))).toBe(false);
    // status incoerente com a diferenca derivada
    expect(ok(withReconciliation(10000, 10001, 1, "VERIFIED"))).toBe(false);
    expect(ok(withReconciliation(10000, 10000, 0, "DIFFERENCE"))).toBe(false);
    // diferenca nao e ajustada por tolerancia: 1 centavo ja e DIFFERENCE
    expect(ok(withReconciliation(10000, 10001, 0, "VERIFIED"))).toBe(false);
    // totais negativos (credito) tambem seguem a regra
    expect(ok(withReconciliation(-500, -700, -200, "DIFFERENCE"))).toBe(true);
  });

  it("(3) totais insuficientes exigem NOT_VERIFIABLE e differenceCents null", () => {
    expect(ok(withReconciliation(null, null, null, "NOT_VERIFIABLE"))).toBe(true);
    expect(ok(withReconciliation(10000, null, null, "NOT_VERIFIABLE"))).toBe(true);
    expect(ok(withReconciliation(null, 10000, null, "NOT_VERIFIABLE"))).toBe(true);
    for (const [s, c] of [[null, null], [10000, null], [null, 10000]] as const) {
      expect(ok(withReconciliation(s, c, null, "VERIFIED"))).toBe(false);
      expect(ok(withReconciliation(s, c, null, "DIFFERENCE"))).toBe(false);
      expect(ok(withReconciliation(s, c, 0, "NOT_VERIFIABLE"))).toBe(false);
      expect(ok(withReconciliation(s, c, 5, "NOT_VERIFIABLE"))).toBe(false);
    }
    // com ambos os totais, NOT_VERIFIABLE e invalido
    expect(ok(withReconciliation(10000, 10000, 0, "NOT_VERIFIABLE"))).toBe(false);
  });

  it("(4) Invoice.statedTotalCents divergente de reconciliation.statedTotalCents e rejeitado", () => {
    const inv = withReconciliation(10000, 10000, 0, "VERIFIED");
    expect(ok(inv)).toBe(true);
    inv.statedTotalCents = 10001;
    expect(ok(inv)).toBe(false);
    inv.statedTotalCents = null;
    expect(ok(inv)).toBe(false);
    const nul = withReconciliation(null, null, null, "NOT_VERIFIABLE");
    nul.statedTotalCents = 0;
    expect(ok(nul)).toBe(false);
  });
});