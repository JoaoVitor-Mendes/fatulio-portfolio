// Dados de referencia ESCRITOS A MAO. 100% ficticios. Estruturalmente equivalentes a HIPOTESES
// sobre uma fatura de cartao; NAO comprovam compatibilidade com faturas reais.
// Este modulo nao importa parser nem src/**: a referencia nunca e extraida do PDF.

export const USER_PASSWORD = "senha-ficticia-itau-like-02";
export const OWNER_PASSWORD = "dono-ficticio-itau-like-02";
export const FILE_ID = Buffer.from("FATULIO-ITAULIKE", "latin1");

export const DISCLAIMER =
  "FIXTURE SINTETICA (synthetic-only) - DADOS FICTICIOS - NAO REPRESENTA FATURA REAL";

export const LEFT_X = 40;
export const RIGHT_X = 310;
export const VALUE_X = 400;
const SUMMARY_X = 365;
const SUMMARY_VALUE_X = 535;

// ---- Lancamentos nacionais (texto exato da linha, valores em centavos) ----
// Emenda 1 do ADR-003: cartao fora do escopo do fluxo Itau; ausencia de cartao NAO gera motivo de revisao.
const tx = (page, column, row, rawLine, date, description, amountCents, type, installment = null) => ({
  page, column, row, rawLine, date, description, amountCents, type, installment,
  cardLastFour: null,
  reviewReasons: type === "UNKNOWN" ? ["UNKNOWN_TYPE"] : [],
  requiresReview: type === "UNKNOWN",
});

export const transactions = [
  tx(2, "LEFT", 1, "03/02 LOJA EXEMPLO 01 123,45", "03/02", "LOJA EXEMPLO 01", 12345, "PURCHASE"),
  tx(2, "RIGHT", 1, "04/02 MERCADO EXEMPLO 02 87,60", "04/02", "MERCADO EXEMPLO 02", 8760, "PURCHASE"),
  tx(2, "LEFT", 2, "05/02 POSTO EXEMPLO 03 210,00", "05/02", "POSTO EXEMPLO 03", 21000, "PURCHASE"),
  tx(2, "RIGHT", 2, "06/02 FARMACIA EXEMPLO 04 45,90", "06/02", "FARMACIA EXEMPLO 04", 4590, "PURCHASE"),
  tx(2, "LEFT", 3, "07/02 RESTAURANTE EXEMPLO 05 0,99", "07/02", "RESTAURANTE EXEMPLO 05", 99, "PURCHASE"),
  tx(2, "RIGHT", 3, "08/02 CINEMA EXEMPLO 06 64,00", "08/02", "CINEMA EXEMPLO 06", 6400, "PURCHASE"),
  tx(2, "LEFT", 4, "09/02 LIVRARIA EXEMPLO 07 1.234,56", "09/02", "LIVRARIA EXEMPLO 07", 123456, "PURCHASE"),
  tx(2, "RIGHT", 4, "11/02 APP EXEMPLO 08 29,90", "11/02", "APP EXEMPLO 08", 2990, "PURCHASE"),
  tx(3, "LEFT", 1, "13/02 LOJA EXEMPLO 10 150,00", "13/02", "LOJA EXEMPLO 10", 15000, "PURCHASE"),
  tx(3, "RIGHT", 1, "14/02 PAPELARIA EXEMPLO 11 33,33", "14/02", "PAPELARIA EXEMPLO 11", 3333, "PURCHASE"),
  tx(3, "LEFT", 2, "15/02 ELETRO EXEMPLO 13 03/10 250,00", "15/02", "ELETRO EXEMPLO 13", 25000, "PURCHASE", { number: 3, total: 10 }),
  tx(3, "RIGHT", 2, "16/02 ESTORNO LOJA EXEMPLO 01 -50,00", "16/02", "ESTORNO LOJA EXEMPLO 01", -5000, "REFUND"),
  tx(3, "LEFT", 3, "18/02 ANUIDADE EXEMPLO 19,90", "18/02", "ANUIDADE EXEMPLO", 1990, "FEE"),
  tx(3, "RIGHT", 3, "19/02 AJUSTE EXEMPLO XYZ 5,00", "19/02", "AJUSTE EXEMPLO XYZ", 500, "UNKNOWN"),
];

export const payments = [
  { page: 2, rawLine: "10/02 PAGAMENTO EFETUADO -1.000,00", date: "10/02", description: "PAGAMENTO EFETUADO", amountCents: -100000, type: "PAYMENT", isConsumption: false },
];
export const paymentsTotalCents = -100000;

// ---- Pendencias (nao viram transacao validada) ----
export const incompleteLine = { page: 2, column: "LEFT", row: 5, rawLine: "12/02 LOJA EXEMPLO 09" };
export const unrecognizedLine = { page: 2, column: "RIGHT", row: 5, rawLine: "REF 7731 ?? ITEM NAO CLASSIFICADO ##" };
export const pending = [
  { kind: "INCOMPLETE_LINE", ...incompleteLine, missing: ["amount"], outcome: "rejeitada na extracao; nenhum valor ficticio" },
  { kind: "UNRECOGNIZED_LINE", ...unrecognizedLine, outcome: "pendente de revisao; nao interpretada" },
];

// ---- Internacionais ----
export const international = {
  transactions: [
    { page: 3, rawLine: "20/02 SERVICO EXEMPLO INTL USD 20,00 COT 5,0000 100,00", date: "20/02", description: "SERVICO EXEMPLO INTL", currency: "USD", foreignAmount: "20.00", exchangeRate: "5.0000", amountBrlCents: 10000, type: "PURCHASE" },
    { page: 3, rawLine: "21/02 ASSINATURA EXEMPLO INTL EUR 15,50 COT 5,5000 85,25", date: "21/02", description: "ASSINATURA EXEMPLO INTL", currency: "EUR", foreignAmount: "15.50", exchangeRate: "5.5000", amountBrlCents: 8525, type: "PURCHASE" },
  ],
  iofCents: 648,
  totalTransactionsBrlCents: 18525,
  totalLaunchesBrlCents: 19173,
};

// ---- Projecao de parcelas futuras (NAO sao despesas do ciclo) ----
const fut = (page, ym, n) => ({ page, rawLine: `${ym} ELETRO EXEMPLO 13 ${String(n).padStart(2, "0")}/10 250,00`, dueMonth: ym, description: "ELETRO EXEMPLO 13", installment: { number: n, total: 10 }, amountCents: 25000 });
export const futureInstallments = {
  isProjection: true,
  isExpense: false,
  items: [
    fut(3, "04/2025", 4), fut(3, "05/2025", 5),
    fut(4, "06/2025", 6), fut(4, "07/2025", 7), fut(4, "08/2025", 8), fut(4, "09/2025", 9), fut(4, "10/2025", 10),
  ],
  nextInvoiceCents: 25000,
  otherInvoicesCents: 150000,
  totalFutureCents: 175000,
};

export const limits = { totalCents: 500000, usedCents: 312000, availableCents: 188000 };

export const charges = {
  items: [
    { page: 4, label: "Juros do rotativo", amountCents: 612, type: "FEE" },
    { page: 4, label: "Juros de mora", amountCents: 85, type: "FEE" },
    { page: 4, label: "Multa por atraso", amountCents: 400, type: "FEE" },
  ],
  totalCents: 1097,
};

export const summary = {
  previousInvoiceCents: 120000,
  paymentDate: "10/02",
  paymentCents: -100000,
  financedBalanceCents: 20000,
  currentLaunchesCents: 239636,
  totalInvoiceCents: 260833, // impresso; DIFERE de proposito do computado (260733) em 100 centavos
  minimumPaymentCents: 39100,
  dueDate: "10/03/2025",
  creditLimitCents: 500000,
};

export const totalCurrentLaunchesPrintedCents = 239636; // p.3 "Total dos lancamentos atuais"

export const reconciliation = [
  { name: "paymentsTotal", statedCents: -100000, computedCents: -100000, status: "VERIFIED", basis: "soma dos pagamentos listados" },
  { name: "financedBalance", statedCents: 20000, computedCents: 20000, status: "VERIFIED", basis: "anterior + pagamento" },
  { name: "internationalTransactionsTotal", statedCents: 18525, computedCents: 18525, status: "VERIFIED", basis: "soma das conversoes BRL" },
  { name: "internationalLaunchesTotal", statedCents: 19173, computedCents: 19173, status: "VERIFIED", basis: "transacoes inter. + IOF" },
  { name: "currentLaunchesTotal", statedCents: 239636, computedCents: 239636, status: "VERIFIED", basis: "nacionais (compras, estorno, tarifa, desconhecido) 220463 + inter. 19173; exclui linha incompleta/nao reconhecida" },
  { name: "futureInstallmentsTotal", statedCents: 175000, computedCents: 175000, status: "VERIFIED", basis: "proxima fatura + demais faturas" },
  { name: "creditLimits", statedCents: 500000, computedCents: 500000, status: "VERIFIED", basis: "utilizado + disponivel" },
  { name: "chargesTotal", statedCents: 1097, computedCents: 1097, status: "VERIFIED", basis: "soma dos encargos" },
  { name: "invoiceTotal", statedCents: 260833, computedCents: 260733, differenceCents: -100, status: "DIFFERENCE", basis: "saldo financiado + lancamentos atuais + encargos; diferenca DELIBERADA, sem explicacao" },
];

export const hypotheses = [
  "H1: layout 100% sintetico, estruturalmente equivalente a hipoteses sobre faturas de cartao; nao comprova compatibilidade com faturas reais nem suporte ao Itau.",
  "H2: lancamentos nacionais em duas colunas (x=40 e x=310) com a mesma ordenada por linha; a ordem do content stream intercala as colunas.",
  "H3: cada lancamento e um unico trecho de texto 'dd/mm descricao valor'; parcela no formato NN/TT antes do valor; valor negativo usa sinal '-'.",
  "H4: cartao fora do escopo do fluxo Itau (Emenda 1 do ADR-003): linhas nao trazem identificador de cartao, cardLastFour permanece null e isso, por si so, NAO gera motivo de revisao nem requiresReview; requiresReview so ocorre por outro motivo real (ex.: UNKNOWN_TYPE) e as pendencias de linha incompleta/nao reconhecida ficam fora das transacoes validadas.",
  "H5: Total desta fatura = Saldo financiado + Lancamentos atuais + Encargos (hipotese de conciliacao; o PDF imprime valor diferente de proposito).",
  "H6: Lancamentos atuais = nacionais (inclui estorno, tarifa e ajuste) + internacionais em BRL (inclui IOF); pagamentos nao entram.",
  "H7: parcelas futuras sao projecao, nao despesas; a parcela do ciclo vale somente o valor cobrado nele (amountCents).",
  "H8: encargos sao listados a parte e nao sao lancamentos validados da secao de compras.",
  "H9: o ajuste 'AJUSTE EXEMPLO XYZ' tem tipo indeterminado (UNKNOWN) por hipotese de classificacao.",
  "H10: IOF (6,48) e valor impresso ficticio; nao deriva de nenhuma regra tributaria.",
];

// ---- Layout das paginas (posicoes) ----
const Y0 = 780;
const STEP = 16;
const yAt = (i) => Y0 - i * STEP;

const side = (items, label, value, y) => {
  items.push({ x: LEFT_X, y, text: label });
  items.push({ x: VALUE_X, y, text: value });
};
const inline = (items, x, label, value, y) => {
  items.push({ x, y, text: `${label} ${value}` });
};
const colHeaders = (items, i) => {
  items.push({ x: LEFT_X, y: yAt(i), text: "DATA ESTABELECIMENTO VALOR EM R$" });
  items.push({ x: RIGHT_X, y: yAt(i), text: "DATA ESTABELECIMENTO VALOR EM R$" });
};
const pairRows = (items, startIdx, rows) => {
  rows.forEach(([l, r], k) => {
    if (l) items.push({ x: LEFT_X, y: yAt(startIdx + k), text: l });
    if (r) items.push({ x: RIGHT_X, y: yAt(startIdx + k), text: r });
  });
  return startIdx + rows.length;
};
const rawOf = (page, column, row) => transactions.find((t) => t.page === page && t.column === column && t.row === row)?.rawLine;

export function buildPageItems() {
  const p1 = [];
  p1.push({ x: SUMMARY_X, y: yAt(0), text: "Resumo da fatura em R$", size: 11 });
  for (const [label, value, idx] of [
    ["Total da fatura anterior", "1.200,00", 2],
    [`Pagamento efetuado em ${summary.paymentDate}`, "-1.000,00", 3],
    ["Saldo financiado", "200,00", 4],
    ["Lançamentos atuais", "2.396,36", 5],
    ["Total desta fatura", "2.608,33", 6],
    ["Pagamento mínimo", "391,00", 8],
    ["Vencimento", "10/03/2025", 9],
    ["Limite total de crédito", "5.000,00", 10],
  ]) {
    p1.push({ x: SUMMARY_X, y: yAt(idx), text: label });
    p1.push({ x: SUMMARY_VALUE_X, y: yAt(idx), text: value });
  }

  const p2 = [];
  p2.push({ x: LEFT_X, y: yAt(0), text: "Pagamentos efetuados", size: 11 });
  p2.push({ x: RIGHT_X, y: yAt(0), text: "Lançamentos: compras e saques", size: 11 });
  p2.push({ x: LEFT_X, y: yAt(1), text: payments[0].rawLine });
  inline(p2, LEFT_X, "Total dos pagamentos", "-1.000,00", yAt(2));
  p2.push({ x: LEFT_X, y: yAt(4), text: "Lançamentos: compras e saques", size: 11 });
  colHeaders(p2, 5);
  pairRows(p2, 6, [
    [rawOf(2, "LEFT", 1), rawOf(2, "RIGHT", 1)],
    [rawOf(2, "LEFT", 2), rawOf(2, "RIGHT", 2)],
    [rawOf(2, "LEFT", 3), rawOf(2, "RIGHT", 3)],
    [rawOf(2, "LEFT", 4), rawOf(2, "RIGHT", 4)],
    [incompleteLine.rawLine, unrecognizedLine.rawLine],
  ]);

  const p3 = [];
  p3.push({ x: LEFT_X, y: yAt(0), text: "Lançamentos: compras e saques", size: 11 });
  colHeaders(p3, 1);
  let i = pairRows(p3, 2, [
    [rawOf(3, "LEFT", 1), rawOf(3, "RIGHT", 1)],
    [rawOf(3, "LEFT", 2), rawOf(3, "RIGHT", 2)],
    [rawOf(3, "LEFT", 3), rawOf(3, "RIGHT", 3)],
  ]);
  i += 1;
  p3.push({ x: RIGHT_X, y: yAt(i++), text: "Lançamentos internacionais", size: 11 });
  for (const t of international.transactions) p3.push({ x: RIGHT_X, y: yAt(i++), text: t.rawLine, size: 5 });
  inline(p3, RIGHT_X, "Repasse de IOF em R$", "6,48", yAt(i++));
  inline(p3, RIGHT_X, "Total transações inter. em R$", "185,25", yAt(i++));
  inline(p3, RIGHT_X, "Total lançamentos inter. em R$", "191,73", yAt(i++));
  i += 1;
  inline(p3, RIGHT_X, "Total dos lançamentos atuais", "2.396,36", yAt(i++));
  i += 1;
  p3.push({ x: RIGHT_X, y: yAt(i++), text: "Compras parceladas - próximas faturas", size: 11 });
  for (const f of futureInstallments.items.filter((x) => x.page === 3)) p3.push({ x: RIGHT_X, y: yAt(i++), text: f.rawLine });

  const p4 = [];
  p4.push({ x: LEFT_X, y: yAt(0), text: "Compras parceladas - próximas faturas", size: 11 });
  let j = 1;
  for (const f of futureInstallments.items.filter((x) => x.page === 4)) p4.push({ x: LEFT_X, y: yAt(j++), text: f.rawLine });
  j += 1;
  inline(p4, LEFT_X, "Próxima fatura", "250,00", yAt(j++));
  inline(p4, LEFT_X, "Demais faturas", "1.500,00", yAt(j++));
  inline(p4, LEFT_X, "Total para próximas faturas", "1.750,00", yAt(j++));
  j += 1;
  p4.push({ x: LEFT_X, y: yAt(j++), text: "Limites de crédito", size: 11 });
  inline(p4, LEFT_X, "Limite total de crédito", "5.000,00", yAt(j++));
  inline(p4, LEFT_X, "Limite utilizado", "3.120,00", yAt(j++));
  inline(p4, LEFT_X, "Limite disponível", "1.880,00", yAt(j++));
  j += 1;
  p4.push({ x: LEFT_X, y: yAt(j++), text: "Encargos cobrados nesta fatura", size: 11 });
  inline(p4, LEFT_X, "Juros do rotativo", "6,12", yAt(j++));
  inline(p4, LEFT_X, "Juros de mora", "0,85", yAt(j++));
  inline(p4, LEFT_X, "Multa por atraso", "4,00", yAt(j++));
  inline(p4, LEFT_X, "Total dos encargos", "10,97", yAt(j++));
  j += 1;
  p4.push({ x: LEFT_X, y: yAt(j++), text: "Informativo (ficticio): taxa exemplo de juros do rotativo 10,50% ao mes.", size: 4.5 });
  p4.push({ x: LEFT_X, y: yAt(j++), text: "Informativo (ficticio): texto sem valor juridico; nao representa condicoes reais.", size: 4.5 });
  return [p1, p2, p3, p4];
}