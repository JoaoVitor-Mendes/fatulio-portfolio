import { describe, expect, it } from "vitest";
import {
  InstallmentSchema,
  InvoiceSchema,
  ReconciliationSchema,
  ReviewReasonSchema,
  TransactionSchema,
  TransactionTypeSchema,
  type Transaction,
} from "./index.js";

const tx = (over: Partial<Transaction> = {}): unknown => ({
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
  rawExtracted: { date: "15/01", description: "LOJA SINTETICA", amount: "123,45", installment: null, card: "1234" },
  ...over,
});

describe("TransactionSchema", () => {
  it("aceita compra completa", () => {
    expect(TransactionSchema.safeParse(tx()).success).toBe(true);
  });

  it("rejeita dinheiro não inteiro e não finito", () => {
    for (const v of [123.45, NaN, Infinity, "123"]) {
      expect(TransactionSchema.safeParse(tx({ amountCents: v as number })).success).toBe(false);
    }
  });

  it("aceita valores extremos seguros e rejeita acima do limite seguro", () => {
    expect(TransactionSchema.safeParse(tx({ amountCents: Number.MAX_SAFE_INTEGER })).success).toBe(true);
    expect(TransactionSchema.safeParse(tx({ amountCents: Number.MAX_SAFE_INTEGER + 1 })).success).toBe(false);
  });

  it("aceita campos ausentes explícitos (null)", () => {
    const r = TransactionSchema.safeParse(
      tx({
        date: null,
        description: null,
        installment: null,
        provenance: { page: null, excerpt: null },
        reviewReasons: ["MISSING_DATE", "MISSING_DESCRIPTION"],
        requiresReview: true,
      }),
    );
    expect(r.success).toBe(true);
  });

  it("rejeita campo obrigatório omitido (ausência deve ser explícita)", () => {
    const { date: _d, ...rest } = tx() as Record<string, unknown>;
    expect(TransactionSchema.safeParse(rest).success).toBe(false);
  });

  it("rejeita instituição diferente de ITAU e data inválida", () => {
    expect(TransactionSchema.safeParse(tx({ institution: "NUBANK" as never })).success).toBe(false);
    expect(TransactionSchema.safeParse(tx({ date: "2025-02-30" })).success).toBe(false);
  });

  it("cardLastFour ausente exige CARD_NOT_IDENTIFIED (pendente de revisão)", () => {
    expect(TransactionSchema.safeParse(tx({ cardLastFour: null })).success).toBe(false);
    expect(
      TransactionSchema.safeParse(tx({ cardLastFour: null, reviewReasons: ["CARD_NOT_IDENTIFIED"], requiresReview: true })).success,
    ).toBe(true);
  });

  it("rejeita cardLastFour malformado", () => {
    for (const v of ["123", "12345", "abcd", "12 4"]) {
      expect(TransactionSchema.safeParse(tx({ cardLastFour: v })).success).toBe(false);
    }
  });

  it("tipo UNKNOWN exige UNKNOWN_TYPE", () => {
    expect(TransactionSchema.safeParse(tx({ type: "UNKNOWN" })).success).toBe(false);
    expect(TransactionSchema.safeParse(tx({ type: "UNKNOWN", reviewReasons: ["UNKNOWN_TYPE"], requiresReview: true })).success).toBe(true);
  });

  it("aplica convenção de sinais por tipo", () => {
    expect(TransactionSchema.safeParse(tx({ type: "PAYMENT", amountCents: -5000 })).success).toBe(true);
    expect(TransactionSchema.safeParse(tx({ type: "PAYMENT", amountCents: 5000 })).success).toBe(false);
    expect(TransactionSchema.safeParse(tx({ type: "REFUND", amountCents: -100 })).success).toBe(true);
    expect(TransactionSchema.safeParse(tx({ type: "REFUND", amountCents: 100 })).success).toBe(false);
    expect(TransactionSchema.safeParse(tx({ type: "FEE", amountCents: 990 })).success).toBe(true);
    expect(TransactionSchema.safeParse(tx({ type: "PURCHASE", amountCents: -1 })).success).toBe(false);
    expect(TransactionSchema.safeParse(tx({ type: "ADJUSTMENT", amountCents: -1 })).success).toBe(true);
  });

  it("enumera exatamente os tipos tipados, sem tipo de consumo para pagamento", () => {
    expect(TransactionTypeSchema.options).toEqual(["PURCHASE", "REFUND", "FEE", "PAYMENT", "ADJUSTMENT", "UNKNOWN"]);
    expect(TransactionTypeSchema.safeParse("CONSUMPTION").success).toBe(false);
  });

  it("rejeita reviewReason desconhecido e proveniência inválida", () => {
    expect(TransactionSchema.safeParse(tx({ reviewReasons: ["X" as never] })).success).toBe(false);
    expect(TransactionSchema.safeParse(tx({ provenance: { page: 0, excerpt: "a" } })).success).toBe(false);
  });
});

describe("InstallmentSchema", () => {
  it("aceita parcela completa e ausente", () => {
    expect(InstallmentSchema.safeParse({ number: 2, total: 10 }).success).toBe(true);
    expect(InstallmentSchema.safeParse({ number: null, total: null }).success).toBe(true);
  });
  it("rejeita parcela parcial, número > total, zero, negativo e fracionário", () => {
    for (const v of [
      { number: 2, total: null },
      { number: null, total: 10 },
      { number: 11, total: 10 },
      { number: 0, total: 10 },
      { number: -1, total: 10 },
      { number: 1.5, total: 10 },
    ]) {
      expect(InstallmentSchema.safeParse(v).success).toBe(false);
    }
  });
  it("transação aceita parcelamento válido e rejeita parcial", () => {
    expect(TransactionSchema.safeParse(tx({ installment: { number: 3, total: 12 } })).success).toBe(true);
    expect(TransactionSchema.safeParse(tx({ installment: { number: 3, total: null } })).success).toBe(false);
  });
});

describe("ReconciliationSchema", () => {
  it("VERIFIED com totais iguais", () => {
    expect(
      ReconciliationSchema.safeParse({ status: "VERIFIED", statedTotalCents: 100, computedTotalCents: 100, differenceCents: 0 }).success,
    ).toBe(true);
  });
  it("DIFFERENCE preserva a diferença explícita", () => {
    expect(
      ReconciliationSchema.safeParse({ status: "DIFFERENCE", statedTotalCents: 100, computedTotalCents: 90, differenceCents: -10 }).success,
    ).toBe(true);
  });
  it("rejeita VERIFIED com diferença e DIFFERENCE sem diferença", () => {
    expect(
      ReconciliationSchema.safeParse({ status: "VERIFIED", statedTotalCents: 100, computedTotalCents: 90, differenceCents: -10 }).success,
    ).toBe(false);
    expect(
      ReconciliationSchema.safeParse({ status: "DIFFERENCE", statedTotalCents: 100, computedTotalCents: 100, differenceCents: 0 }).success,
    ).toBe(false);
  });
  it("rejeita diferença inconsistente com os totais", () => {
    expect(
      ReconciliationSchema.safeParse({ status: "DIFFERENCE", statedTotalCents: 100, computedTotalCents: 90, differenceCents: -5 }).success,
    ).toBe(false);
  });
  it("sem componentes suficientes exige NOT_VERIFIABLE", () => {
    const base = { statedTotalCents: null, computedTotalCents: 90, differenceCents: null };
    expect(ReconciliationSchema.safeParse({ ...base, status: "NOT_VERIFIABLE" }).success).toBe(true);
    expect(ReconciliationSchema.safeParse({ ...base, status: "VERIFIED" }).success).toBe(false);
    expect(ReconciliationSchema.safeParse({ ...base, status: "DIFFERENCE", differenceCents: 5 }).success).toBe(false);
  });
  it("rejeita NOT_VERIFIABLE com componentes completos e estado desconhecido", () => {
    expect(
      ReconciliationSchema.safeParse({ status: "NOT_VERIFIABLE", statedTotalCents: 1, computedTotalCents: 1, differenceCents: 0 }).success,
    ).toBe(false);
    expect(
      ReconciliationSchema.safeParse({ status: "OK", statedTotalCents: null, computedTotalCents: null, differenceCents: null }).success,
    ).toBe(false);
  });
});

describe("InvoiceSchema", () => {
  const invoice = {
    institution: "ITAU",
    dueDate: null,
    closingDate: null,
    statedTotalCents: null,
    transactions: [tx()],
    reconciliation: { status: "NOT_VERIFIABLE", statedTotalCents: null, computedTotalCents: null, differenceCents: null },
    warnings: [],
  };
  it("aceita fatura com ausências explícitas", () => {
    expect(InvoiceSchema.safeParse(invoice).success).toBe(true);
  });
  it("aceita totais declarados coincidentes (ambos não nulos)", () => {
    const r = { status: "VERIFIED", statedTotalCents: 100, computedTotalCents: 100, differenceCents: 0 };
    expect(InvoiceSchema.safeParse({ ...invoice, statedTotalCents: 100, reconciliation: r }).success).toBe(true);
  });
  it("rejeita totais declarados divergentes", () => {
    const r = { status: "DIFFERENCE", statedTotalCents: 100, computedTotalCents: 90, differenceCents: -10 };
    expect(InvoiceSchema.safeParse({ ...invoice, statedTotalCents: 200, reconciliation: r }).success).toBe(false);
  });
  it("rejeita nulidade inconsistente entre fatura e conciliação", () => {
    const r = { status: "VERIFIED", statedTotalCents: 100, computedTotalCents: 100, differenceCents: 0 };
    expect(InvoiceSchema.safeParse({ ...invoice, statedTotalCents: null, reconciliation: r }).success).toBe(false);
    const nv = { status: "NOT_VERIFIABLE", statedTotalCents: null, computedTotalCents: 90, differenceCents: null };
    expect(InvoiceSchema.safeParse({ ...invoice, statedTotalCents: 100, reconciliation: nv }).success).toBe(false);
  });
  it("rejeita transação inválida dentro da fatura", () => {
    expect(InvoiceSchema.safeParse({ ...invoice, transactions: [tx({ amountCents: 1.5 })] }).success).toBe(false);
  });
});

describe("tipos de movimentação e parcela", () => {
  it("PAYMENT e REFUND permanecem distintos de PURCHASE após o parse", () => {
    const parse = (type: string, amountCents: number) => {
      const r = TransactionSchema.safeParse(tx({ type: type as never, amountCents }));
      expect(r.success).toBe(true);
      return r.data!.type;
    };
    const types = [parse("PURCHASE", 100), parse("PAYMENT", -100), parse("REFUND", -100)];
    expect(new Set(types).size).toBe(3);
    expect(types).toEqual(["PURCHASE", "PAYMENT", "REFUND"]);
  });

  it("parcela guarda apenas número/total; o valor é o amountCents do ciclo", () => {
    expect(Object.keys(InstallmentSchema.shape).sort()).toEqual(["number", "total"]);
    expect(Object.keys(TransactionSchema.shape).filter((k) => /total|installmentAmount/i.test(k))).toEqual([]);
    const r = TransactionSchema.safeParse(
      tx({ amountCents: 10000, installment: { number: 2, total: 10, totalAmountCents: 100000 } as never }),
    );
    expect(r.success).toBe(true);
    expect(r.data!.amountCents).toBe(10000);
    expect(r.data!.installment).toEqual({ number: 2, total: 10 });
  });
});
describe("zero, motivos obrigatórios e requiresReview", () => {
  const ok = (v: unknown) => TransactionSchema.safeParse(v).success;

  it("amountCents === 0 é inválido para qualquer tipo", () => {
    for (const type of TransactionTypeSchema.options) {
      const extra = type === "UNKNOWN" ? { reviewReasons: ["UNKNOWN_TYPE"], requiresReview: true } : {};
      expect(ok(tx({ type, amountCents: 0, ...extra } as never))).toBe(false);
    }
  });

  it("ADJUSTMENT e UNKNOWN aceitam sinal positivo e negativo", () => {
    const unk = { type: "UNKNOWN", reviewReasons: ["UNKNOWN_TYPE"], requiresReview: true } as never as Partial<Transaction>;
    expect(ok(tx({ type: "ADJUSTMENT", amountCents: 1 }))).toBe(true);
    expect(ok(tx({ type: "ADJUSTMENT", amountCents: -1 }))).toBe(true);
    expect(ok(tx({ ...unk, amountCents: 1 }))).toBe(true);
    expect(ok(tx({ ...unk, amountCents: -1 }))).toBe(true);
  });

  it("PURCHASE/FEE > 0 e REFUND/PAYMENT < 0", () => {
    expect(ok(tx({ type: "PURCHASE", amountCents: 1 }))).toBe(true);
    expect(ok(tx({ type: "FEE", amountCents: -1 }))).toBe(false);
    expect(ok(tx({ type: "REFUND", amountCents: 1 }))).toBe(false);
    expect(ok(tx({ type: "PAYMENT", amountCents: -1 }))).toBe(true);
  });

  it("MISSING_AMOUNT não existe mais no enum", () => {
    expect(ok(tx({ reviewReasons: ["MISSING_AMOUNT" as never], requiresReview: true }))).toBe(false);
    expect(ReviewReasonSchema.options).not.toContain("MISSING_AMOUNT");
  });

  it("data ausente exige MISSING_DATE", () => {
    expect(ok(tx({ date: null }))).toBe(false);
    expect(ok(tx({ date: null, reviewReasons: ["MISSING_DATE"], requiresReview: true }))).toBe(true);
  });

  it("descrição ausente, vazia ou só espaços exige MISSING_DESCRIPTION", () => {
    for (const description of [null, "", "   ", "\t "]) {
      expect(ok(tx({ description }))).toBe(false);
      expect(
        ok(tx({ description, reviewReasons: ["MISSING_DESCRIPTION"], requiresReview: true })),
      ).toBe(true);
    }
  });

  it("cartão não identificado e tipo UNKNOWN exigem seus motivos", () => {
    expect(ok(tx({ cardLastFour: null, requiresReview: true }))).toBe(false);
    expect(ok(tx({ type: "UNKNOWN", requiresReview: true }))).toBe(false);
  });

  it("requiresReview true <=> reviewReasons não vazio", () => {
    expect(ok(tx({ reviewReasons: [], requiresReview: false }))).toBe(true);
    expect(ok(tx({ reviewReasons: [], requiresReview: true }))).toBe(false);
    expect(ok(tx({ reviewReasons: ["AMBIGUOUS_LINE"], requiresReview: false }))).toBe(false);
    expect(ok(tx({ reviewReasons: ["AMBIGUOUS_LINE"], requiresReview: true }))).toBe(true);
  });

  it("rejeita requiresReview ausente", () => {
    const { requiresReview: _r, ...rest } = tx() as Record<string, unknown>;
    expect(ok(rest)).toBe(false);
  });
});