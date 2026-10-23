import { z } from "zod";

/** Instituição suportada pelo contrato. Somente Itaú nesta etapa. */
export const InstitutionSchema = z.literal("ITAU");

/** Dinheiro em unidades menores inteiras (centavos); nunca ponto flutuante. */
export const MoneyCentsSchema = z.number().int().safe();

/** Data de calendário ISO (YYYY-MM-DD), validada como data real. */
export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "data inválida");

export const TransactionTypeSchema = z.enum([
  "PURCHASE",
  "REFUND",
  "FEE",
  "PAYMENT",
  "ADJUSTMENT",
  "UNKNOWN",
]);
export type TransactionType = z.infer<typeof TransactionTypeSchema>;

export const ReconciliationStatusSchema = z.enum(["VERIFIED", "DIFFERENCE", "NOT_VERIFIABLE"]);
export type ReconciliationStatus = z.infer<typeof ReconciliationStatusSchema>;

export const ReviewReasonSchema = z.enum([
  "CARD_NOT_IDENTIFIED",
  "UNKNOWN_TYPE",
  "MISSING_DATE",
  "MISSING_DESCRIPTION",
  "INVALID_INSTALLMENT",
  "AMBIGUOUS_LINE",
]);
export type ReviewReason = z.infer<typeof ReviewReasonSchema>;

/** Origem do dado no documento: página (1-based) e trecho de texto. */
export const ProvenanceSchema = z.object({
  page: z.number().int().positive().nullable(),
  excerpt: z.string().min(1).nullable(),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

/**
 * Parcelamento. Número e total são opcionais (null = ausente); informar apenas um
 * deles é inválido, assim como número > total ou valores não positivos.
 */
export const InstallmentSchema = z
  .object({
    number: z.number().int().positive().nullable(),
    total: z.number().int().positive().nullable(),
  })
  .superRefine((v, ctx) => {
    if ((v.number === null) !== (v.total === null)) {
      ctx.addIssue({ code: "custom", message: "parcela parcial: informe número e total juntos" });
    } else if (v.number !== null && v.total !== null && v.number > v.total) {
      ctx.addIssue({ code: "custom", message: "número da parcela maior que o total" });
    }
  });
export type Installment = z.infer<typeof InstallmentSchema>;

/** Valores brutos extraídos, antes de qualquer normalização. */
export const RawExtractedSchema = z.object({
  date: z.string().nullable(),
  description: z.string().nullable(),
  amount: z.string().nullable(),
  installment: z.string().nullable(),
  card: z.string().nullable(),
});
export type RawExtracted = z.infer<typeof RawExtractedSchema>;

export const CardLastFourSchema = z.string().regex(/^\d{4}$/);

/**
 * Lançamento normalizado. Convenção: valor positivo aumenta o saldo devido;
 * estornos/créditos e pagamentos o reduzem (negativos). Ausências são null.
 * `cardLastFour` null => pendente de revisão; o responsável nunca é inferido.
 */
/**
 * Política de identificação do cartão. "required" é a regra geral (cardLastFour
 * null exige CARD_NOT_IDENTIFIED). "out-of-scope" é a exceção aprovada para o
 * fluxo Itaú: null não exige o motivo; se informado, requiresReview segue
 * consistente com reviewReasons. Nunca infere responsável nem físico/virtual.
 */
export type CardIdentification = "required" | "out-of-scope";
export interface SchemaOptions {
  cardIdentification: CardIdentification;
}

function createTransactionSchema(options: SchemaOptions) {
  return z
  .object({
    institution: InstitutionSchema,
    date: IsoDateSchema.nullable(),
    description: z.string().nullable(),
    amountCents: MoneyCentsSchema,
    type: TransactionTypeSchema,
    cardLastFour: CardLastFourSchema.nullable(),
    installment: InstallmentSchema.nullable(),
    provenance: ProvenanceSchema,
    reviewReasons: z.array(ReviewReasonSchema),
    requiresReview: z.boolean(),
    rawExtracted: RawExtractedSchema,
  })
  .superRefine((t, ctx) => {
    const need = (cond: boolean, reason: ReviewReason) => {
      if (cond && !t.reviewReasons.includes(reason)) {
        ctx.addIssue({
          code: "custom",
          path: ["reviewReasons"],
          message: `reviewReasons deve conter ${reason}`,
        });
      }
    };
    need(options.cardIdentification === "required" && t.cardLastFour === null, "CARD_NOT_IDENTIFIED");
    need(t.type === "UNKNOWN", "UNKNOWN_TYPE");
    need(t.date === null, "MISSING_DATE");
    need(t.description === null || t.description.trim() === "", "MISSING_DESCRIPTION");

    if (t.requiresReview !== t.reviewReasons.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["requiresReview"],
        message: "requiresReview deve ser true se e somente se reviewReasons não for vazio",
      });
    }

    if (t.amountCents === 0) {
      ctx.addIssue({ code: "custom", path: ["amountCents"], message: "valor zero é inválido" });
    }

    if ((t.type === "PURCHASE" || t.type === "FEE") && t.amountCents <= 0) {
      ctx.addIssue({ code: "custom", path: ["amountCents"], message: "valor deve ser positivo" });
    }
    if ((t.type === "REFUND" || t.type === "PAYMENT") && t.amountCents >= 0) {
      ctx.addIssue({ code: "custom", path: ["amountCents"], message: "valor deve ser negativo" });
    }
  });
}

export const TransactionSchema = createTransactionSchema({ cardIdentification: "required" });
export const ItauTransactionSchema = createTransactionSchema({ cardIdentification: "out-of-scope" });
export type Transaction = z.infer<typeof TransactionSchema>;

/**
 * Conciliação. Totais esperados/calculados são null quando não há componentes
 * suficientes; nesse caso o estado deve ser NOT_VERIFIABLE. `differenceCents`
 * nunca é ajustado silenciosamente.
 */
export const ReconciliationSchema = z
  .object({
    status: ReconciliationStatusSchema,
    statedTotalCents: MoneyCentsSchema.nullable(),
    computedTotalCents: MoneyCentsSchema.nullable(),
    differenceCents: MoneyCentsSchema.nullable(),
  })
  .superRefine((r, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const complete = r.statedTotalCents !== null && r.computedTotalCents !== null;
    if (!complete) {
      if (r.status !== "NOT_VERIFIABLE") issue("componentes insuficientes exigem NOT_VERIFIABLE");
      if (r.differenceCents !== null) issue("differenceCents deve ser null sem componentes");
      return;
    }
    if (r.status === "NOT_VERIFIABLE") issue("componentes completos não podem ser NOT_VERIFIABLE");
    const diff = r.computedTotalCents! - r.statedTotalCents!;
    if (r.differenceCents !== diff) issue("differenceCents inconsistente com os totais");
    if (r.status === "VERIFIED" && diff !== 0) issue("VERIFIED exige diferença zero");
    if (r.status === "DIFFERENCE" && diff === 0) issue("DIFFERENCE exige diferença diferente de zero");
  });
export type Reconciliation = z.infer<typeof ReconciliationSchema>;

function createInvoiceSchema(transaction: typeof TransactionSchema) {
  return z
  .object({
  institution: InstitutionSchema,
  dueDate: IsoDateSchema.nullable(),
  closingDate: IsoDateSchema.nullable(),
  statedTotalCents: MoneyCentsSchema.nullable(),
  transactions: z.array(transaction),
  reconciliation: ReconciliationSchema,
  warnings: z.array(z.string()),
  })
  .superRefine((inv, ctx) => {
    if (inv.statedTotalCents !== inv.reconciliation.statedTotalCents) {
      ctx.addIssue({
        code: "custom",
        path: ["reconciliation", "statedTotalCents"],
        message: "statedTotalCents da fatura diverge do da conciliação",
      });
    }
  });
}

export const InvoiceSchema = createInvoiceSchema(TransactionSchema);
export const ItauInvoiceSchema = createInvoiceSchema(ItauTransactionSchema);
export type Invoice = z.infer<typeof InvoiceSchema>;
