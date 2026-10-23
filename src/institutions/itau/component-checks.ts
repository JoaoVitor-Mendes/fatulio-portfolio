import { ReconciliationSchema, type Reconciliation } from "../../schemas/index.js";
import type { ItauParseValue } from "./schema.js";

/** Aritmética exata; identidade de componentes não certifica a cobertura do documento. */
function check(stated: number | null, components: Array<number | null>): Reconciliation {
  const unknown = {status:"NOT_VERIFIABLE" as const,statedTotalCents:stated,computedTotalCents:null,differenceCents:null};
  if (stated === null || components.some(c=>c===null)) return unknown;
  const sum = components.reduce<bigint>((s,c)=>s+BigInt(c!),0n);
  const difference = sum-BigInt(stated);
  if (sum>BigInt(Number.MAX_SAFE_INTEGER)||sum<BigInt(Number.MIN_SAFE_INTEGER)||
      difference>BigInt(Number.MAX_SAFE_INTEGER)||difference<BigInt(Number.MIN_SAFE_INTEGER)) return unknown;
  return ReconciliationSchema.parse({status:difference===0n?"VERIFIED":"DIFFERENCE",statedTotalCents:stated,computedTotalCents:Number(sum),differenceCents:Number(difference)});
}

/** Emenda 2: compras atuais + IOF agregado, sem pagamentos anteriores ou projeções. */
export function componentChecks(
  transactions: ItauParseValue["transactions"], summary: ItauParseValue["summary"],
  future: ItauParseValue["futureInstallments"],
): NonNullable<ItauParseValue["componentChecks"]> {
  const eligible = transactions.every(t=>t.type==="PURCHASE"||t.type==="PAYMENT") && summary.financedBalance?.cents===0;
  const current = check(summary.totalInvoice?.cents??null,eligible?
    [...transactions.filter(t=>t.type==="PURCHASE").map(t=>t.amountCents),summary.iof?.cents??null]:[null]);
  // Conferir detalhes da próxima fatura antes de agregar "demais faturas".
  const next = check(future.nextInvoice?.cents??null,future.items.map(i=>i.amountCents));
  const projection = check(future.total?.cents??null,next.status==="VERIFIED"?
    [next.computedTotalCents,future.otherInvoices?.cents??null]:[null]);
  return {current,nextInvoice:next,future:projection};
}
