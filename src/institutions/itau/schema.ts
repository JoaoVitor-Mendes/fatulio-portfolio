import { z } from "zod";
import {
  IsoDateSchema,
  ItauTransactionSchema,
  MoneyCentsSchema,
  ReconciliationSchema,
} from "../../schemas/index.js";

/** Entrada: forma mínima de `ExtractedPdf` (src/pdf), validada na fronteira. */
export const ItauInputSchema = z.object({
  pageCount: z.number().int().nonnegative(),
  pages: z
    .array(
      z.object({
        page: z.number().int().positive(),
        text: z.string(),
        items: z.array(z.object({ text: z.string(), x: z.number().finite(), y: z.number().finite() })),
      }),
    )
    .min(1),
});

const PageProvenanceSchema = z.object({ page: z.number().int().positive(), excerpt: z.string().min(1) });

/** Valor em centavos com a proveniência (página/trecho) de onde foi lido. */
export const SourcedCentsSchema = z.object({ cents: MoneyCentsSchema, provenance: PageProvenanceSchema });
export type SourcedCents = z.infer<typeof SourcedCentsSchema>;
const sourced = SourcedCentsSchema.nullable();

export const ItauSummarySchema = z.object({
  previousInvoice: sourced,
  /** Pagamento listado no resumo (não é transação; não duplica "Pagamentos efetuados"). */
  payment: z
    .object({ cents: MoneyCentsSchema, date: z.string().regex(/^\d{2}\/\d{2}$/), provenance: PageProvenanceSchema })
    .nullable(),
  financedBalance: sourced,
  currentLaunches: sourced,
  totalInvoice: sourced,
  minimumPayment: sourced,
  dueDate: z.object({ iso: IsoDateSchema.nullable(), raw: z.string(), provenance: PageProvenanceSchema }).nullable(),
  issueDate: z.object({ iso: IsoDateSchema.nullable(), raw: z.string(), provenance: PageProvenanceSchema }).nullable().optional(),
  predictedClosingDate: z.object({ iso: IsoDateSchema.nullable(), raw: z.string(), provenance: PageProvenanceSchema }).nullable().optional(),
  limitTotal: sourced,
  limitAvailable: sourced,
  limitUsed: sourced,
  paymentsTotal: sourced,
  currentLaunchesTotal: sourced,
  internationalTransactionsTotal: sourced,
  internationalLaunchesTotal: sourced,
  iof: sourced,
  charges: z.object({
    revolvingInterest: sourced,
    lateInterest: sourced,
    lateFee: sourced,
    total: sourced,
    financingIof: sourced.optional(),
  }),
});
export type ItauSummary = z.infer<typeof ItauSummarySchema>;

export const PendingReasonSchema = z.enum([
  "MISSING_AMOUNT",
  "UNRECOGNIZED_LINE",
  "INVALID_AMOUNT",
  "ZERO_AMOUNT",
  "INCONSISTENT_SIGN",
  "OUTSIDE_SECTION",
  "LINE_TOO_LONG",
  "INVALID_RECORD",
  "FINANCIAL_APPROVAL_REQUIRED",
]);
export const SectionSchema = z.enum([
  "NONE",
  "SUMMARY",
  "PAYMENTS",
  "PURCHASES",
  "INTERNATIONAL",
  "FUTURE",
  "LIMITS",
  "CHARGES",
  "INFORMATION",
  "SIMULATION",
]);
export const ColumnSchema = z.enum(["LEFT", "RIGHT", "FULL"]);

export const IgnoredRuleSchema = z.enum([
  "SECTION_HEADING",
  "COLUMN_HEADER",
  "SUMMARY_INFORMATION",
  "RECOGNIZED_NON_TRANSACTION_LABEL",
  "FUTURE_SUMMARY",
  "LIMIT_INFORMATION",
  "CHARGE_SUMMARY",
  "EXPLANATORY_TEXT",
  "KNOWN_INFORMATIONAL_TEXT",
  "DOCUMENT_IDENTIFICATION",
  "PAYMENT_SLIP",
  "PAYMENT_OPTIONS",
  "PAYMENT_GUIDANCE",
  "CARD_CONTEXT",
  "PAGE_MARKER",
  "PRINT_CONTROL",
  "CONTINUATION_MARKER",
  "CREDIT_LIMIT_DISCLOSURE",
  "FUTURE_RATE_DISCLOSURE",
  "FINANCING_SIMULATION",
  "INTEREST_CAP_DISCLOSURE",
]);
export const IgnoredReasonSchema = z.enum([
  "STRUCTURAL_HEADER",
  "SUMMARY_NOT_TRANSACTION",
  "FUTURE_PROJECTION_SUMMARY",
  "LIMIT_OR_CHARGE_INFORMATION",
  "EXPLANATORY_TEXT",
  "DOCUMENT_METADATA",
  "PAYMENT_INSTRUCTIONS",
  "FINANCING_NOT_TRANSACTION",
  "PRINT_METADATA",
  "CREDIT_INFORMATION",
  "INTEREST_CAP_INFORMATION",
]);
export const IgnoredLineSchema = z.object({
  page: z.number().int().positive(),
  /** Ordinal da linha reconstruída dentro da coluna (LEFT/RIGHT), começando em 1 por página. */
  lineNumber: z.number().int().positive(),
  section: SectionSchema,
  column: ColumnSchema,
  classification: z.literal("IGNORED_BY_RULE"),
  ruleId: IgnoredRuleSchema,
  reason: IgnoredReasonSchema,
});
export type IgnoredLine = z.infer<typeof IgnoredLineSchema>;

export const ClassificationReasonSchema = z.enum([
  "PURCHASE",
  "PURCHASE_INSTALLMENT",
  "PAYMENT",
  "REFUND",
  "FEE",
  "UNKNOWN",
  "ADJUSTMENT",
  "FUTURE_PROJECTION",
  "MISSING_AMOUNT",
  "UNRECOGNIZED_LINE",
  "INVALID_AMOUNT",
  "ZERO_AMOUNT",
  "INCONSISTENT_SIGN",
  "OUTSIDE_SECTION",
  "LINE_TOO_LONG",
  "INVALID_RECORD",
  "FINANCIAL_APPROVAL_REQUIRED",
  "STRUCTURAL_HEADER",
  "SUMMARY_NOT_TRANSACTION",
  "FUTURE_PROJECTION_SUMMARY",
  "LIMIT_OR_CHARGE_INFORMATION",
  "EXPLANATORY_TEXT",
  "DOCUMENT_METADATA",
  "PAYMENT_INSTRUCTIONS",
  "FINANCING_NOT_TRANSACTION",
  "PRINT_METADATA",
  "CREDIT_INFORMATION",
  "INTEREST_CAP_INFORMATION",
]);
export const ClassificationDiagnosticsSchema = z.object({
  totals: z.object({
    inputLines: z.number().int().nonnegative(),
    purchases: z.number().int().nonnegative(),
    currentInstallments: z.number().int().nonnegative(),
    internationalTransactions: z.number().int().nonnegative(),
    payments: z.number().int().nonnegative(),
    refunds: z.number().int().nonnegative(),
    fees: z.number().int().nonnegative(),
    unknownTransactions: z.number().int().nonnegative(),
    futureProjections: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    ignored: z.number().int().nonnegative(),
    classified: z.number().int().nonnegative(),
  }),
  byPage: z.array(z.object({ page: z.number().int().positive(), reason: ClassificationReasonSchema, count: z.number().int().positive() })),
  bySection: z.array(z.object({ section: SectionSchema, reason: ClassificationReasonSchema, count: z.number().int().positive() })),
  byPageSectionReason: z.array(z.object({
    page: z.number().int().positive(),
    section: SectionSchema,
    reason: ClassificationReasonSchema,
    count: z.number().int().positive(),
  })),
});
export type ClassificationDiagnostics = z.infer<typeof ClassificationDiagnosticsSchema>;

/** Linha incompleta/não reconhecida: nunca recebe valor inventado. */
export const PendingLineSchema = z.object({
  page: z.number().int().positive(),
  section: SectionSchema,
  column: ColumnSchema,
  rawText: z.string().min(1),
  reason: PendingReasonSchema,
});
export type PendingLine = z.infer<typeof PendingLineSchema>;

export const TransactionMetaSchema = z.object({
  page: z.number().int().positive(),
  section: SectionSchema,
  column: ColumnSchema,
  sourceId: z.string().optional(),
  sourceRegion: z.object({xMin:z.number().finite(),xMax:z.number().finite(),y:z.number().finite()}).optional(),
  rawDate: z.string().nullable().optional(),
  statementDueDate: IsoDateSchema.nullable().optional(),
  statementPeriod: z.enum(["CURRENT_STATEMENT", "PREVIOUS_STATEMENT"]).optional(),
  dateInference: z.object({policy:z.literal("MONTH_AT_OR_BEFORE_DUE_MONTH"),yearInferred:z.literal(true),yearAmbiguous:z.literal(true)}).optional(),
  category: z.string().optional(),
  city: z.string().optional(),
  categoryCityText: z.string().optional(),
  supplementalSourceIds: z.array(z.string()).optional(),
});

export const InternationalDetailSchema = z.object({
  /** Índice, em `transactions`, da transação PURCHASE/REFUND em BRL vinculada. */
  transactionIndex: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  foreignAmount: z.string().regex(/^-?\d+\.\d{2}$/),
  referenceUsdAmount: z.string().regex(/^-?\d+\.\d{2}$/).optional(),
  exchangeRate: z.string().regex(/^\d+\.\d{2,8}$/),
  amountBrlCents: MoneyCentsSchema,
  provenance: PageProvenanceSchema,
});

export const FutureInstallmentSchema = z.object({
  dueMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable(),
  rawPurchaseDate: z.string().optional(),
  sourceId: z.string().optional(),
  sourceRegion: z.object({xMin:z.number().finite(),xMax:z.number().finite(),y:z.number().finite()}).optional(),
  description: z.string().nullable(),
  installment: z.object({ number: z.number().int().positive(), total: z.number().int().positive() }),
  amountCents: MoneyCentsSchema,
  provenance: PageProvenanceSchema,
});


export const ItauParseValueSchema = z.object({
  institution: z.literal("ITAU"),
  layout: z.object({ id: z.literal("ITAU_LIKE_HYPOTHESIS_V1"), validatedAgainst: z.literal("SYNTHETIC_ONLY") }),
  pageCount: z.number().int().positive(),
  summary: ItauSummarySchema,
  transactions: z.array(ItauTransactionSchema),
  /** Alinhado a `transactions`: página, seção e coluna de origem. */
  transactionMeta: z.array(TransactionMetaSchema),
  pending: z.array(PendingLineSchema),
  ignored: z.array(IgnoredLineSchema),
  classificationDiagnostics: ClassificationDiagnosticsSchema,
  international: z.object({ details: z.array(InternationalDetailSchema), iof: sourced }),
  /** Projeção: NÃO são despesas do ciclo e nunca entram em `transactions`. */
  futureInstallments: z.object({
    isProjection: z.literal(true),
    isExpense: z.literal(false),
    items: z.array(FutureInstallmentSchema),
    nextInvoice: sourced,
    otherInvoices: sourced,
    total: sourced,
  }),
  warnings: z.array(z.string()),
  /** Certifica a fatura somente com componentes aprovados e cobertura completa. */
  reconciliation: ReconciliationSchema,
  completeness: z.enum(["COMPLETE", "INCOMPLETE"]).optional(),
  /** Metadados opcionais preservados podem exigir revisão sem haver perda de lançamentos. */
  metadataReviewRequired: z.boolean().optional(),
  componentChecks: z.object({
    current: ReconciliationSchema,
    nextInvoice: ReconciliationSchema,
    future: ReconciliationSchema,
  }).optional(),
  /** Igualdades informativas entre um total impresso e a soma do MESMO bloco; não alteram a conciliação. */
});
export type ItauParseValue = z.infer<typeof ItauParseValueSchema>;
