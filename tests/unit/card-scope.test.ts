import { describe, expect, it } from "vitest";
import {
  InvoiceSchema,
  ItauInvoiceSchema,
  ItauTransactionSchema,
  TransactionSchema,
} from "../../src/schemas/index.js";

const tx = (over: Record<string, unknown> = {}): unknown => ({
  institution: "ITAU",
  date: "2025-01-15",
  description: "LOJA SINTETICA",
  amountCents: 12345,
  type: "PURCHASE",
  cardLastFour: "1234",
  installment: null,
  provenance: { page: 1, excerpt: "linha sintetica" },
  reviewReasons: [],
  requiresReview: false,
  rawExtracted: { date: "15/01", description: "LOJA SINTETICA", amount: "123,45", installment: null, card: null },
  ...over,
});

const noCard = (over: Record<string, unknown> = {}) => tx({ cardLastFour: null, ...over });
const withReason = { reviewReasons: ["CARD_NOT_IDENTIFIED"], requiresReview: true };

const invoice = (transactions: unknown[], over: Record<string, unknown> = {}): unknown => ({
  institution: "ITAU",
  dueDate: "2025-02-10",
  closingDate: "2025-02-01",
  statedTotalCents: 12345,
  transactions,
  reconciliation: { status: "VERIFIED", statedTotalCents: 12345, computedTotalCents: 12345, differenceCents: 0 },
  warnings: [],
  ...over,
});

describe("cartão nulo: regra geral x exceção Itaú", () => {
  it("schema geral rejeita cartão nulo sem o motivo", () => {
    expect(TransactionSchema.safeParse(noCard()).success).toBe(false);
  });

  it("schema Itaú aceita cartão nulo sem o motivo", () => {
    const r = ItauTransactionSchema.safeParse(noCard());
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.cardLastFour).toBeNull();
  });

  it("ambos aceitam o motivo com requiresReview true", () => {
    expect(TransactionSchema.safeParse(noCard(withReason)).success).toBe(true);
    expect(ItauTransactionSchema.safeParse(noCard(withReason)).success).toBe(true);
  });

  it("ambos rejeitam requiresReview inconsistente com reviewReasons", () => {
    const bad = noCard({ reviewReasons: ["CARD_NOT_IDENTIFIED"], requiresReview: false });
    expect(TransactionSchema.safeParse(bad).success).toBe(false);
    expect(ItauTransactionSchema.safeParse(bad).success).toBe(false);
    const bad2 = noCard({ reviewReasons: [], requiresReview: true });
    expect(TransactionSchema.safeParse(bad2).success).toBe(false);
    expect(ItauTransactionSchema.safeParse(bad2).success).toBe(false);
  });

  it("cartão identificado é aceito em ambos; formato inválido é rejeitado em ambos", () => {
    expect(TransactionSchema.safeParse(tx()).success).toBe(true);
    expect(ItauTransactionSchema.safeParse(tx()).success).toBe(true);
    expect(TransactionSchema.safeParse(tx({ cardLastFour: "12" })).success).toBe(false);
    expect(ItauTransactionSchema.safeParse(tx({ cardLastFour: "12ab" })).success).toBe(false);
  });
});

describe("demais regras não afrouxadas no schema Itaú", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["valor zero", { amountCents: 0 }],
    ["compra negativa", { amountCents: -100 }],
    ["taxa negativa", { type: "FEE", amountCents: -100 }],
    ["estorno positivo", { type: "REFUND", amountCents: 100 }],
    ["pagamento positivo", { type: "PAYMENT", amountCents: 100 }],
    ["centavos não inteiros", { amountCents: 10.5 }],
    ["data ausente sem motivo", { date: null }],
    ["descrição ausente sem motivo", { description: null }],
    ["tipo UNKNOWN sem motivo", { type: "UNKNOWN" }],
    ["parcela parcial", { installment: { number: 1, total: null } }],
    ["parcela número > total", { installment: { number: 3, total: 2 } }],
  ];
  for (const [name, over] of cases) {
    it(`rejeita ${name} (cartão nulo)`, () => {
      expect(ItauTransactionSchema.safeParse(noCard(over)).success).toBe(false);
      expect(TransactionSchema.safeParse(noCard({ ...over, ...withReason })).success).toBe(false);
    });
  }

  it("data ausente com motivo é aceita", () => {
    const over = { date: null, reviewReasons: ["MISSING_DATE"], requiresReview: true };
    expect(ItauTransactionSchema.safeParse(noCard(over)).success).toBe(true);
  });
});

describe("fatura", () => {
  it("InvoiceSchema rejeita lançamento sem cartão e sem motivo; ItauInvoiceSchema aceita", () => {
    const inv = invoice([noCard()]);
    expect(InvoiceSchema.safeParse(inv).success).toBe(false);
    expect(ItauInvoiceSchema.safeParse(inv).success).toBe(true);
  });

  it("ambos aceitam fatura com motivo informado", () => {
    const inv = invoice([noCard(withReason)]);
    expect(InvoiceSchema.safeParse(inv).success).toBe(true);
    expect(ItauInvoiceSchema.safeParse(inv).success).toBe(true);
  });

  it("totais fatura/conciliação divergentes continuam rejeitados no schema Itaú", () => {
    expect(ItauInvoiceSchema.safeParse(invoice([tx()], { statedTotalCents: 1 })).success).toBe(false);
  });

  it("conciliação inconsistente continua rejeitada no schema Itaú", () => {
    const rec = { status: "VERIFIED", statedTotalCents: 12345, computedTotalCents: 1, differenceCents: 0 };
    expect(ItauInvoiceSchema.safeParse(invoice([tx()], { reconciliation: rec })).success).toBe(false);
  });

  it("lançamento inválido (zero) continua rejeitado no schema Itaú", () => {
    expect(ItauInvoiceSchema.safeParse(invoice([noCard({ amountCents: 0 })])).success).toBe(false);
  });
});
