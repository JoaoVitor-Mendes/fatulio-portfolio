import type { ExtractedPdf } from "../../pdf/index.js";
import { parseBrlToCents } from "../../money/index.js";
import {
  IsoDateSchema,
  ItauTransactionSchema,
  ReconciliationSchema,
  type ReviewReason,
  type TransactionType,
} from "../../schemas/index.js";
import { itauError, type ItauParseError } from "./errors.js";
import { MONEY, labelCellsCrossColumns, matchSummaryHeading, matchTotalInvoice } from "./layout-match.js";
import { buildColumnRows, cellsText, originalCellsText, COLUMN_HEADER, DEFAULT_SPLIT_X_TOLERANCE, fold, isExplicitPaymentDescription, resolveBlockSplit, resolveMoneyColumnBounds, type MoneyColumnBounds, type Row } from "./lines.js";
import { futureContinuationColumns, type Section, type SectionActivity, type SectionTransition, type StatementColumn } from "./sections.js";
import { summarizeClassifications } from "./diagnostics.js";
import { componentChecks } from "./component-checks.js";
import { resolveAuxiliaryPage, splitCategoryCity } from "./auxiliary.js";
import {
  type ItauAuditClassification,
  type ItauAuditOrigin,
  type ItauAuditTrace,
} from "./audit.js";
import {
  ItauInputSchema,
  ItauParseValueSchema,
  type IgnoredLine,
  type ItauParseValue,
  type ItauSummary,
  type PendingLine,
  type SourcedCents,
} from "./schema.js";

/**
 * Parser determinístico sem logs ou E/S; fixtures sintéticas e uma amostra local parcialmente
 * validada. Blocos por âncoras, estados por coluna, internacionais multilinha e projeções.
 * Cobertura incompleta é explícita; não comprova suporte universal a layouts Itaú.
 */

export interface ItauParseOptions {
  /** Tolerância de y (unidades PDF) para considerar itens na mesma linha. Padrão 2. */
  yTolerance: number;
  /** Limite explícito da coluna; omissão detecta gutter por cabeçalhos, com fallback legado 297.5. */
  columnSplitX: number;
  /** Distância máxima do limite x para reunir fragmentos da mesma linha física. Padrão 8 pontos. */
  splitXTolerance: number;
}
export const DEFAULT_ITAU_OPTIONS: Readonly<ItauParseOptions> = {
  yTolerance: 2, columnSplitX: 297.5, splitXTolerance: DEFAULT_SPLIT_X_TOLERANCE,
};

export type ItauParseResult = { ok: true; value: ItauParseValue } | { ok: false; error: ItauParseError };

type Column = StatementColumn | "FULL";

export const HEADINGS: Record<string, Section> = {
  "resumo da fatura em r$": "SUMMARY",
  "pagamentos efetuados": "PAYMENTS",
  "lancamentos: compras e saques": "PURCHASES",
  "lancamentos internacionais": "INTERNATIONAL",
  "compras parceladas - proximas faturas": "FUTURE",
  "limites de credito": "LIMITS",
  "encargos cobrados nesta fatura": "CHARGES",
};
export { COLUMN_HEADER };

export type LabelKey =
  | "previousInvoice" | "financedBalance" | "currentLaunches" | "totalInvoice" | "minimumPayment"
  | "limitTotal" | "limitUsed" | "limitAvailable" | "paymentsTotal" | "currentLaunchesTotal"
  | "intlTransactionsTotal" | "intlLaunchesTotal" | "iof" | "futureNext" | "futureOthers" | "futureTotal"
  | "chargeRevolving" | "chargeLateInterest" | "chargeLateFee" | "chargesTotal";
export const LABELS: Record<string, LabelKey> = {
  "total da fatura anterior": "previousInvoice",
  "saldo financiado": "financedBalance",
  "lancamentos atuais": "currentLaunches",
  "total desta fatura": "totalInvoice",
  "pagamento minimo": "minimumPayment",
  "limite total de credito": "limitTotal",
  "limite utilizado": "limitUsed",
  "limite total utilizado": "limitUsed",
  "limite disponivel": "limitAvailable",
  "total dos pagamentos": "paymentsTotal",
  "total dos lancamentos atuais": "currentLaunchesTotal",
  "total transacoes inter. em r$": "intlTransactionsTotal",
  "total lancamentos inter. em r$": "intlLaunchesTotal",
  "repasse de iof em r$": "iof",
  "proxima fatura": "futureNext",
  "demais faturas": "futureOthers",
  "total para proximas faturas": "futureTotal",
  "juros do rotativo": "chargeRevolving",
  "juros de mora": "chargeLateInterest",
  "multa por atraso": "chargeLateFee",
  "total dos encargos": "chargesTotal",
};
const CHARGE_KEYS: ReadonlySet<LabelKey> = new Set(["chargeRevolving", "chargeLateInterest", "chargeLateFee"]);

export { MONEY };
const DATE_DM = /^\d{2}\/\d{2}$/;
const DATE_DMY = /^\d{2}\/\d{2}\/\d{4}$/;
const MONTH_Y = /^(\d{2})\/(\d{4})$/;
const RATE = /^\d+(?:\.\d{3})*,\d{2,8}$/;
const MAX_LINE = 300;

// Classificação CONSERVADORA (hipóteses só da fixture sintética; ver README.md do parser).
// Palavra-chave NÃO classifica por si: "JUROS DO SOL LTDA", "AJUSTE FINO LOJA" e "ANUIDADE CLUBE" na
// seção de compras continuam PURCHASE. Só rótulos EXATOS e inequívocos da fixture mudam o tipo.
const FEE_EXACT_LABELS: ReadonlySet<string> = new Set(["anuidade exemplo"]);
const UNKNOWN_EXACT_LABELS: ReadonlySet<string> = new Set(["ajuste exemplo xyz"]);
const REFUND_FIRST_WORD = "estorno"; // rótulo explícito de estorno (hipótese da fixture)
// Textos informativos conhecidos da seção de encargos (lista explícita de ignorados; prefixo sem acento).
const CHARGES_INFO_PREFIXES: readonly string[] = ["informativo (ficticio):"];

interface Draft {
  sourceId: string;
  page: number;
  section: Section;
  column: Column;
  rawDate: string | null;
  description: string | null;
  amountRaw: string;
  cents: number;
  type: TransactionType;
  installmentRaw: string | null;
  installment: { number: number; total: number } | null;
  extraReasons: ReviewReason[];
  excerpt: string;
  intl: { currency: string; foreignAmount: string; exchangeRate: string } | null;
  referenceUsdAmount?: string;
  category?: string;
  city?: string;
  categoryCityText?: string;
  supplementalSourceIds?: string[];
}

export type ItauParseAuditResult = { outcome: ItauParseResult; audit: ItauAuditTrace };

const decimal = (s: string): string => s.replace(/\./g, "").replace(",", ".");

/** Datas coladas ao estabelecimento/parcela; não altera conteúdo alfanumérico. */
function compactDates(text: string): string {
  return text.replace(/^(\d{2}\/\d{2})(?=\D)/, "$1 ")
    .replace(/([^\s\d])(\d{2}\/\d{2})(?=\s|$)/g, "$1 $2").replace(/\s+/g, " ").trim();
}
function nextDueMonth(due: string | null): string | null {
  if (due === null) return null;
  const month = Number(due.slice(5, 7));
  return `${Number(due.slice(0,4)) + (month === 12 ? 1 : 0)}-${String(month === 12 ? 1 : month + 1).padStart(2,"0")}`;
}

function toCents(raw: string): number | null {
  try {
    return parseBrlToCents(raw);
  } catch {
    return null;
  }
}

function classify(description: string | null, cents: number): TransactionType {
  const folded = fold(description ?? "");
  if (UNKNOWN_EXACT_LABELS.has(folded)) return "UNKNOWN";
  if (FEE_EXACT_LABELS.has(folded)) return cents > 0 ? "FEE" : "UNKNOWN"; // FEE negativo: sinal incoerente
  if (folded.split(" ")[0] === REFUND_FIRST_WORD) return cents < 0 ? "REFUND" : "UNKNOWN";
  return cents < 0 ? "UNKNOWN" : "PURCHASE"; // negativo sem rótulo de estorno: sinal incoerente com compra
}

function isoFromDm(dm: string, dueIso: string | null): string | null {
  if (dueIso === null || !DATE_DM.test(dm)) return null;
  const dueYear = Number(dueIso.slice(0, 4));
  const dueMonth = Number(dueIso.slice(5, 7));
  const month = Number(dm.slice(3, 5));
  const year = month <= dueMonth ? dueYear : dueYear - 1;
  const iso = `${String(year).padStart(4, "0")}-${dm.slice(3, 5)}-${dm.slice(0, 2)}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

export function validateOptions(o: Partial<ItauParseOptions>): ItauParseOptions | null {
  const r = { ...DEFAULT_ITAU_OPTIONS, ...o };
  const ok = (v: unknown, min: number) => typeof v === "number" && Number.isFinite(v) && v >= min;
  return ok(r.yTolerance, 0) && ok(r.columnSplitX, 0) && ok(r.splitXTolerance, 0) ? r : null;
}

export function parseItauInvoice(extraction: ExtractedPdf, options: Partial<ItauParseOptions> = {}): ItauParseResult {
  return parseItauInvoiceCore(extraction, options, null);
}

export function parseItauInvoiceWithAudit(
  extraction: ExtractedPdf,
  options: Partial<ItauParseOptions> = {},
): ItauParseAuditResult {
  const audit: ItauAuditTrace = { lines: [] };
  const outcome = parseItauInvoiceCore(extraction, options, audit);
  if (outcome.ok) {
    const counts = outcome.value.classificationDiagnostics.totals;
    if (audit.lines.some((line) => line.classification === null || line.reasonCode === null || line.logicalRecordId === null) ||
        audit.lines.length !== counts.inputLines || audit.lines.length !== counts.classified) {
      throw new Error("Quantidade de linhas físicas diverge do resultado classificado");
    }
  }
  return { outcome, audit };
}

function parseItauInvoiceCore(
  extraction: ExtractedPdf,
  options: Partial<ItauParseOptions>,
  audit: ItauAuditTrace | null,
): ItauParseResult {
  const opts = validateOptions(options);
  if (!opts) return { ok: false, error: itauError("INVALID_CONFIG") };
  let splitX = opts.columnSplitX;
  const input = ItauInputSchema.safeParse(extraction);
  if (!input.success) return { ok: false, error: itauError("INVALID_INPUT") };

  const summary: ItauSummary = {
    previousInvoice: null, payment: null, financedBalance: null, currentLaunches: null, totalInvoice: null,
    minimumPayment: null, dueDate: null, issueDate: null, predictedClosingDate: null, limitTotal: null, limitAvailable: null, limitUsed: null,
    paymentsTotal: null, currentLaunchesTotal: null, internationalTransactionsTotal: null,
    internationalLaunchesTotal: null, iof: null,
    charges: { revolvingInterest: null, lateInterest: null, lateFee: null, total: null, financingIof: null },
  };
  const drafts: Draft[] = [];
  const pending: PendingLine[] = [];
  const ignored: IgnoredLine[] = [];
  const warnings = new Set<string>();
  const future: ItauParseValue["futureInstallments"]["items"] = [];
  const futureTotals: { next: SourcedCents | null; others: SourcedCents | null; total: SourcedCents | null } = { next: null, others: null, total: null };
  let futureUnrecognized = 0;
  const seen = { summaryHeading: false, purchasesHeading: false };
  const auditOrigins = new Map<string, ItauAuditOrigin>();
  const regions = new Map<string,{xMin:number;xMax:number;y:number}>();

  const sourceIdFor = (page: number, column: Column, lineNumber: number) => `p${page}-${column}-l${lineNumber}`;
  const registerOrigin = (page: number, column: Column, lineNumber: number, row: Row, section: Section): string => {
    const sourceId = sourceIdFor(page, column, lineNumber);
    regions.set(sourceId,{xMin:Math.min(...row.cells.map(c=>c.x)),xMax:Math.max(...row.cells.map(c=>c.x)),y:row.y});
    if (audit !== null && !auditOrigins.has(sourceId)) {
      const xs = row.cells.map((cell) => cell.x);
      const origin: ItauAuditOrigin = {
        sourceId, page, lineNumber, column, section, text: originalCellsText(row.cells),
        position: { xMin: Math.min(...xs), xMax: Math.max(...xs), y: row.y },
        classification: null, reasonCode: null, logicalRecordId: null,
      };
      auditOrigins.set(sourceId, origin);
      audit.lines.push(origin);
    }
    return sourceId;
  };
  const setOriginSection = (sourceId: string, section: Section) => {
    const origin = auditOrigins.get(sourceId);
    if (origin) origin.section = section;
  };
  const classifyOrigin = (
    sourceId: string,
    classification: ItauAuditClassification,
    reasonCode: string,
    logicalRecordId: string,
  ) => {
    const origin = auditOrigins.get(sourceId);
    if (origin === undefined) return;
    if (origin.classification !== null) throw new Error("Uma linha física recebeu mais de uma classificação");
    origin.classification = classification;
    origin.reasonCode = reasonCode;
    origin.logicalRecordId = logicalRecordId;
  };

  const pend = (page: number, section: Section, column: Column, rawText: string, reason: PendingLine["reason"], sourceId: string) => {
    pending.push({ page, section, column, rawText, reason });
    classifyOrigin(sourceId, "PENDING", reason, `pending-${String(pending.length).padStart(4, "0")}`);
  };
  const ignore = (
    page: number, lineNumber: number, section: Section, column: Column,
    ruleId: IgnoredLine["ruleId"], reason: IgnoredLine["reason"], sourceId: string,
  ) => {
    ignored.push({ page, lineNumber, section, column, classification: "IGNORED_BY_RULE", ruleId, reason });
    classifyOrigin(sourceId, "IGNORED_BY_RULE", reason, `ignored-${String(ignored.length).padStart(4, "0")}`);
  };
  const ignoredRuleFor = (section: Section): Pick<IgnoredLine, "ruleId" | "reason"> | null => {
    switch (section) {
      case "SUMMARY": return { ruleId: "SUMMARY_INFORMATION", reason: "SUMMARY_NOT_TRANSACTION" };
      case "FUTURE": return { ruleId: "FUTURE_SUMMARY", reason: "FUTURE_PROJECTION_SUMMARY" };
      case "LIMITS": return { ruleId: "LIMIT_INFORMATION", reason: "LIMIT_OR_CHARGE_INFORMATION" };
      case "CHARGES": return { ruleId: "CHARGE_SUMMARY", reason: "LIMIT_OR_CHARGE_INFORMATION" };
      default: return { ruleId: "RECOGNIZED_NON_TRANSACTION_LABEL", reason: "SUMMARY_NOT_TRANSACTION" };
    }
  };

  function setSummary(key: LabelKey, value: SourcedCents): void {
    const slot = ((): { get: () => SourcedCents | null; set: (v: SourcedCents) => void } | null => {
      switch (key) {
        case "previousInvoice": return { get: () => summary.previousInvoice, set: (v) => void (summary.previousInvoice = v) };
        case "financedBalance": return { get: () => summary.financedBalance, set: (v) => void (summary.financedBalance = v) };
        case "currentLaunches": return { get: () => summary.currentLaunches, set: (v) => void (summary.currentLaunches = v) };
        case "totalInvoice": return { get: () => summary.totalInvoice, set: (v) => void (summary.totalInvoice = v) };
        case "minimumPayment": return { get: () => summary.minimumPayment, set: (v) => void (summary.minimumPayment = v) };
        case "limitTotal": return { get: () => summary.limitTotal, set: (v) => void (summary.limitTotal = v) };
        case "limitUsed": return { get: () => summary.limitUsed, set: (v) => void (summary.limitUsed = v) };
        case "limitAvailable": return { get: () => summary.limitAvailable, set: (v) => void (summary.limitAvailable = v) };
        case "paymentsTotal": return { get: () => summary.paymentsTotal, set: (v) => void (summary.paymentsTotal = v) };
        case "currentLaunchesTotal": return { get: () => summary.currentLaunchesTotal, set: (v) => void (summary.currentLaunchesTotal = v) };
        case "intlTransactionsTotal": return { get: () => summary.internationalTransactionsTotal, set: (v) => void (summary.internationalTransactionsTotal = v) };
        case "intlLaunchesTotal": return { get: () => summary.internationalLaunchesTotal, set: (v) => void (summary.internationalLaunchesTotal = v) };
        case "iof": return { get: () => summary.iof, set: (v) => void (summary.iof = v) };
        case "futureNext": return { get: () => futureTotals.next, set: (v) => void (futureTotals.next = v) };
        case "futureOthers": return { get: () => futureTotals.others, set: (v) => void (futureTotals.others = v) };
        case "futureTotal": return { get: () => futureTotals.total, set: (v) => void (futureTotals.total = v) };
        case "chargeRevolving": return { get: () => summary.charges.revolvingInterest, set: (v) => void (summary.charges.revolvingInterest = v) };
        case "chargeLateInterest": return { get: () => summary.charges.lateInterest, set: (v) => void (summary.charges.lateInterest = v) };
        case "chargeLateFee": return { get: () => summary.charges.lateFee, set: (v) => void (summary.charges.lateFee = v) };
        case "chargesTotal": return { get: () => summary.charges.total, set: (v) => void (summary.charges.total = v) };
      }
    })();
    if (!slot) return;
    const current = slot.get();
    if (current === null) slot.set(value);
    else if (current.cents !== value.cents) warnings.add(`DUPLICATE_LABEL_CONFLICT: rótulo repetido com valores diferentes (${key}); mantido o primeiro.`);
  }

  // ---- linhas de lançamentos nacionais (compras e pagamentos) ----
  function nationalLine(page: number, section: Section, column: Column, text: string, sourceId: string): void {
    if (text.length > MAX_LINE) return pend(page, section, column, text.slice(0, MAX_LINE), "LINE_TOO_LONG", sourceId);
    const tokens = compactDates(text).split(" ");
    const first = tokens[0] ?? "";
    const last = tokens.at(-1) ?? "";
    if (!DATE_DM.test(first)) return pend(page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
    if (tokens.length < 2 || !MONEY.test(last)) return pend(page, section, column, text, "MISSING_AMOUNT", sourceId);
    const cents = toCents(last);
    if (cents === null) return pend(page, section, column, text, "INVALID_AMOUNT", sourceId);
    if (cents === 0) return pend(page, section, column, text, "ZERO_AMOUNT", sourceId);
    const mid = tokens.slice(1, -1);
    if (mid.some(token => MONEY.test(token))) return pend(page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
    let installmentRaw: string | null = null;
    if (mid.length > 0 && DATE_DM.test(mid.at(-1) ?? "")) installmentRaw = mid.pop() ?? null;
    const extra: ReviewReason[] = [];
    let installment: Draft["installment"] = null;
    if (installmentRaw !== null) {
      const n = Number(installmentRaw.slice(0, 2));
      const t = Number(installmentRaw.slice(3, 5));
      if (n >= 1 && t >= 1 && n <= t) installment = { number: n, total: t };
      else extra.push("INVALID_INSTALLMENT");
    }
    const description = mid.length > 0 ? mid.join(" ") : null;
    const foldedDescription = fold(description ?? "");
    if (HEADINGS[foldedDescription] !== undefined || LABELS[foldedDescription] !== undefined ||
        foldedDescription === COLUMN_HEADER || foldedDescription === "data valor em r$") {
      return pend(page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
    }
    if (section === "PAYMENTS" && (!isExplicitPaymentDescription(description ?? "") || installmentRaw !== null)) {
      return pend(page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
    }
    const type: TransactionType =
      section === "PAYMENTS" ? (cents < 0 ? "PAYMENT" : "UNKNOWN") : classify(description, cents);
    drafts.push({
      sourceId, page, section, column, rawDate: first, description, amountRaw: last, cents, type, installmentRaw,
      installment, extraReasons: extra, excerpt: text, intl: null,
    });
  }

  function internationalLine(page: number, column: Column, text: string, sourceId: string): void {
    const section: Section = "INTERNATIONAL";
    if (text.length > MAX_LINE) return pend(page, section, column, text.slice(0, MAX_LINE), "LINE_TOO_LONG", sourceId);
    const t = text.split(" ");
    if (!DATE_DM.test(t[0] ?? "")) return pend(page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
    const n = t.length;
    const brl = t[n - 1] ?? "";
    if (n < 2 || !MONEY.test(brl)) return pend(page, section, column, text, "MISSING_AMOUNT", sourceId);
    const [currency, foreign, cot, rate] = [t[n - 5], t[n - 4], t[n - 3], t[n - 2]];
    if (n < 6 || cot !== "COT" || !/^[A-Z]{3}$/.test(currency ?? "") || !MONEY.test(foreign ?? "") || !RATE.test(rate ?? "")) {
      return pend(page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
    }
    const cents = toCents(brl);
    const foreignCents = toCents(foreign as string);
    if (cents === null || foreignCents === null) return pend(page, section, column, text, "INVALID_AMOUNT", sourceId);
    if (cents === 0 || foreignCents === 0) return pend(page, section, column, text, "ZERO_AMOUNT", sourceId);
    if (Math.sign(cents) !== Math.sign(foreignCents)) return pend(page, section, column, text, "INCONSISTENT_SIGN", sourceId);
    const description = n > 6 ? t.slice(1, n - 5).join(" ") : null;
    drafts.push({
      sourceId, page, section, column, rawDate: t[0] ?? null, description, amountRaw: brl, cents,
      type: cents < 0 ? "UNKNOWN" : "PURCHASE", installmentRaw: null, installment: null, extraReasons: [],
      excerpt: text, intl: { currency: currency as string, foreignAmount: decimal(foreign as string), exchangeRate: decimal(rate as string) },
    });
  }

  function futureLine(page: number, column: Column, text: string, sourceId: string): void {
    const t = compactDates(text).split(" ");
    const my = MONTH_Y.exec(t[0] ?? "");
    const last = t.at(-1) ?? "";
    const inst = t.at(-2) ?? "";
    const cents = MONEY.test(last) ? toCents(last) : null;
    const month = my ? Number(my[1]) : 0;
    if (text.length > MAX_LINE) {
      futureUnrecognized += 1;
      pend(page, "FUTURE", column, text.slice(0, MAX_LINE), "LINE_TOO_LONG", sourceId);
      return;
    }
    const purchaseDate = DATE_DM.test(t[0] ?? "");
    if ((!purchaseDate && (!my || month < 1 || month > 12)) || t.length < 3 || !DATE_DM.test(inst)) {
      futureUnrecognized += 1;
      pend(page, "FUTURE", column, text, "UNRECOGNIZED_LINE", sourceId);
      return;
    }
    if (cents === null) {
      futureUnrecognized += 1;
      pend(page, "FUTURE", column, text, MONEY.test(last) ? "INVALID_AMOUNT" : "MISSING_AMOUNT", sourceId);
      return;
    }
    if (cents === 0) {
      futureUnrecognized += 1;
      pend(page, "FUTURE", column, text, "ZERO_AMOUNT", sourceId);
      return;
    }
    const n = Number(inst.slice(0, 2));
    const tt = Number(inst.slice(3, 5));
    if (!(n >= 1 && tt >= 1 && n <= tt)) {
      futureUnrecognized += 1;
      pend(page, "FUTURE", column, text, "UNRECOGNIZED_LINE", sourceId);
      return;
    }
    const desc = t.slice(1, -2).join(" ");
    if (t.slice(1,-2).some(token=>MONEY.test(token)||DATE_DM.test(token)||MONTH_Y.test(token))) {
      futureUnrecognized += 1;
      pend(page,"FUTURE",column,text,"UNRECOGNIZED_LINE",sourceId);
      return;
    }
    future.push({
      dueMonth: my ? `${my[2]}-${my[1]}` : nextDueMonth(summary.dueDate?.iso ?? null),
      ...(purchaseDate ? {rawPurchaseDate:t[0]!} : {}),
      sourceId,sourceRegion:regions.get(sourceId)!,
      description: desc === "" ? null : desc, installment: { number: n, total: tt },
      amountCents: cents, provenance: { page, excerpt: text },
    });
    classifyOrigin(sourceId, "FUTURE_PROJECTION", "FUTURE_PROJECTION", `future-${String(future.length).padStart(4, "0")}`);
  }

  /** Linha "rótulo valor" conhecida. Retorna true se consumiu a linha. */
  function labelRow(page: number, lineNumber: number, section: Section, column: Column, text: string, row: Row, sourceId: string): boolean {
    const words = text.split(" ");
    if (words.length < 2) return false;
    const value = words.at(-1) ?? "";
    const labelWords = words.slice(0, -1).join(" ");
    const label = fold(labelWords).replace(/:$/, "").trim();
    const provenance = { page, excerpt: text };
    if (["vencimento", "emissao", "previsao prox. fechamento"].includes(label)) {
      if (!DATE_DMY.test(value)) return false;
      const iso = `${value.slice(6, 10)}-${value.slice(3, 5)}-${value.slice(0, 2)}`;
      const key = label === "vencimento" ? "dueDate" : label === "emissao" ? "issueDate" : "predictedClosingDate";
      if (summary[key] == null) summary[key] = { iso: IsoDateSchema.safeParse(iso).success ? iso : null, raw: value, provenance };
      else if (summary[key]!.raw !== value) warnings.add(`DUPLICATE_LABEL_CONFLICT: rótulo repetido com valores diferentes (${key}); mantido o primeiro.`);
      const ignoredRule = ignoredRuleFor(section);
      if (ignoredRule) ignore(page, lineNumber, section, column, ignoredRule.ruleId, ignoredRule.reason, sourceId);
      return true;
    }
    const pay = /^pagamento efetuado em (\d{2}\/\d{2})(?:\/\d{4})?$/.exec(label);
    const key = LABELS[label];
    if (!pay && key === undefined) return false;
    if (key === "totalInvoice" && section !== "SUMMARY") return false;
    // Total da fatura (detecção): o rótulo não pode misturar colunas distintas.
    if (key === "totalInvoice" && labelCellsCrossColumns(row, splitX)) return false;
    if (!MONEY.test(value)) return false;
    const cents = toCents(value);
    if (cents === null) {
      warnings.add("INVALID_AMOUNT_IN_LABEL: um valor de resumo não pôde ser convertido e foi ignorado.");
      const ignoredRule = ignoredRuleFor(section);
      if (ignoredRule) ignore(page, lineNumber, section, column, ignoredRule.ruleId, ignoredRule.reason, sourceId);
      return true;
    }
    if (pay) {
      if (summary.payment === null) summary.payment = { cents, date: pay[1] as string, provenance };
      else if (summary.payment.cents!==cents || summary.payment.date!==pay[1]) warnings.add("DUPLICATE_LABEL_CONFLICT: pagamento anterior repetido com dados diferentes.");
      const ignoredRule = ignoredRuleFor(section);
      if (ignoredRule) ignore(page, lineNumber, section, column, ignoredRule.ruleId, ignoredRule.reason, sourceId);
      return true;
    }
    if (key === undefined) return false;
    const before = drafts.length;
    setSummary(key, { cents, provenance });
    if (section === "CHARGES" && (CHARGE_KEYS.has(key) || key === "chargesTotal")) {
      if (CHARGE_KEYS.has(key)) {
        if (cents !== 0) {
          drafts.push({
            sourceId,
            page, section, column, rawDate: null, description: labelWords, amountRaw: value, cents,
            type: cents > 0 ? "FEE" : "UNKNOWN", installmentRaw: null, installment: null, extraReasons: [],
            excerpt: text, intl: null,
          });
        }
      }
    }
    if (drafts.length === before) {
      const ignoredRule = ignoredRuleFor(section);
      if (ignoredRule) ignore(page, lineNumber, section, column, ignoredRule.ruleId, ignoredRule.reason, sourceId);
    }
    return true;
  }

  // ---- varredura página a página ----
  const pages = [...input.data.pages].sort((a, b) => a.page - b.page);
  const sections: Record<"LEFT" | "RIGHT", Section> = { LEFT: "NONE", RIGHT: "NONE" };
  let continueFutureColumns = new Set<"LEFT" | "RIGHT">();
  let inputLineCount = 0;
  let moneyColumnBounds: MoneyColumnBounds | null = null;
  for (const pg of pages) {
    if (options.columnSplitX === undefined) splitX = resolveBlockSplit(pg.items, opts.yTolerance, splitX);
    for (const column of continueFutureColumns) sections[column] = "FUTURE";
    moneyColumnBounds = options.columnSplitX === undefined ? resolveMoneyColumnBounds(pg.items, opts.yTolerance, splitX, moneyColumnBounds) : null;
    const columns = buildColumnRows(pg.items, opts.yTolerance, splitX, opts.splitXTolerance, moneyColumnBounds);
    const auxiliaryRules = resolveAuxiliaryPage(columns,pg.page,pages.length);
    inputLineCount += columns.LEFT.length + columns.RIGHT.length;
    const transitions: SectionTransition[] = [];
    const purchaseRows: SectionActivity[] = [];
    for (const column of ["LEFT", "RIGHT"] as const) {
      const columnRows = columns[column];
      let section = sections[column];
      let ambiguousPurchaseContinuation = column === "LEFT" && section === "PURCHASES" && sections.RIGHT === "FUTURE" && !continueFutureColumns.has("LEFT");
      // O fluxo de leitura termina na RIGHT e recomeça na LEFT seguinte. Só
      // confirma FUTURE se a continuação for tabela de parcelas com resumo explícito.
      if (column === "LEFT" && sections.RIGHT === "FUTURE" &&
          columnRows.some(r => /^\d{2}\/\d{2}(?![\d/])/.test(cellsText(r.cells))) &&
          columnRows.some(r => /^proxima fatura\s/.test(fold(cellsText(r.cells)))) &&
          columnRows.some(r => /^total para proximas faturas\s/.test(fold(cellsText(r.cells))))) {
        section = "FUTURE";
        ambiguousPurchaseContinuation = false;
      }
      for (let ri = 0; ri < columnRows.length; ri++) {
        const row = columnRows[ri] as (typeof columnRows)[number];
        const text = cellsText(row.cells);
        const sourceId = registerOrigin(pg.page, column, ri + 1, row, section);
        const multilineLabel = fold(text).replace(/:$/,"");
        const nextRow=columnRows[ri+1];
        const standaloneValue=nextRow ? /^R\$\s+(-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})$/i.exec(cellsText(nextRow.cells)) : null;
        if (["pagamento minimo","limite total de credito"].includes(multilineLabel) && nextRow && standaloneValue &&
            row.y-nextRow.y>0 && row.y-nextRow.y<=24) {
          labelRow(pg.page,ri+1,section,column,`${text.replace(/:$/,"")} ${standaloneValue[1]}`,row,sourceId);
          const nextId=registerOrigin(pg.page,column,ri+2,nextRow,section);
          ignore(pg.page,ri+2,section,column,"RECOGNIZED_NON_TRANSACTION_LABEL","SUMMARY_NOT_TRANSACTION",nextId);
          ri++;
          continue;
        }
        const auxiliary = auxiliaryRules.get(row);
        if(auxiliary) {
          if(auxiliary.section!==undefined) {section=auxiliary.section;setOriginSection(sourceId,section);}
          ignore(pg.page,ri+1,section,column,auxiliary.ruleId,auxiliary.reason,sourceId);
          continue;
        }
        // Categoria/cidade: única linha imediatamente abaixo da compra, alinhada
        // ao estabelecimento; não absorve números ou linhas sem separador explícito.
        const previousDraft = drafts.at(-1);
        const supplemental = /^(.+?)\s+[.·]\s+(.+)$/.exec(text);
        const previousRow = columnRows[ri - 1];
        const descriptorAligned = previousRow?.cells.some(c => Math.abs(c.x-row.cells[0]!.x)<=2 && c.x>previousRow.cells[0]!.x);
        if (section === "PURCHASES" && (supplemental || descriptorAligned) && !/\d{2}\/\d{2}|\d,\d{2}/.test(text) &&
            previousDraft?.section === section && previousDraft.page === pg.page && previousDraft.column === column &&
            previousRow && sourceIdFor(pg.page, column, ri) === previousDraft.sourceId &&
            previousRow.y - row.y <= 14 && row.cells[0]!.x > previousRow.cells[0]!.x) {
          previousDraft.categoryCityText = text;
          if (supplemental) {
            previousDraft.category = supplemental[1]!;
            previousDraft.city = supplemental[2]!;
          } else {
            // Sem separador, preservar o campo integral; só separar categorias inequívocas.
            const category = splitCategoryCity(text);
            if (category) { previousDraft.category=category.category; previousDraft.city=category.city; }
            else warnings.add("CATEGORY_CITY_UNSPLIT: campo complementar preservado integralmente sem inferir seus limites.");
          }
          previousDraft.supplementalSourceIds = [sourceId];
          ignore(pg.page, ri+1, section, column, "EXPLANATORY_TEXT", "EXPLANATORY_TEXT", sourceId);
          continue;
        }
        const heading = HEADINGS[fold(text)] ?? (fold(text)==="limites de credito valor em r$"?"LIMITS":undefined);
        if (heading !== undefined) {
          ambiguousPurchaseContinuation = false;
          section = heading;
          setOriginSection(sourceId, section);
          transitions.push({ y: row.y, section: heading, column });
          ignore(pg.page, ri + 1, section, column, "SECTION_HEADING", "STRUCTURAL_HEADER", sourceId);
          if (heading === "SUMMARY") seen.summaryHeading = true;
          if (heading === "PURCHASES") seen.purchasesHeading = true;
          continue;
        }
        const sh = matchSummaryHeading(columnRows, ri, splitX);
        if (sh !== null) {
          ambiguousPurchaseContinuation = false;
          section = "SUMMARY";
          setOriginSection(sourceId, section);
          transitions.push({ y: row.y, section, column });
          seen.summaryHeading = true;
          if (sh.extras.length === 0) {
            for (let offset = 0; offset < sh.consumed; offset++) {
              const consumed = columnRows[ri + offset];
              if (consumed) {
                const consumedSourceId = registerOrigin(pg.page, column, ri + offset + 1, consumed, section);
                ignore(pg.page, ri + offset + 1, section, column, "SECTION_HEADING", "STRUCTURAL_HEADER", consumedSourceId);
              }
            }
          } else {
            for (let offset = 0; offset < sh.consumed; offset++) {
              const consumed = columnRows[ri + offset];
              if (consumed) {
                const consumedSourceId = registerOrigin(pg.page, column, ri + offset + 1, consumed, section);
                pend(pg.page, section, column, cellsText(consumed.cells).slice(0, MAX_LINE), "UNRECOGNIZED_LINE", consumedSourceId);
              }
            }
          }
          ri += sh.consumed - 1;
          continue;
        }
        const folded = fold(text);
        if (
          folded === COLUMN_HEADER
          || folded === "data valor em r$"
          || (section === "INTERNATIONAL" && folded === "data estabelecimento us$ r$")
          || (section === "PURCHASES" && row.cells.every((c) => fold(c.words.join(" ")) === COLUMN_HEADER))
        ) {
          ignore(pg.page, ri + 1, section, column, "COLUMN_HEADER", "STRUCTURAL_HEADER", sourceId);
          continue;
        }
        let labelText = text.replace(/^[+=-]\s+/, "");
        if (section === "SUMMARY" && row.cells.length >= 3 && ["S","L"].includes(row.cells[0]!.words.join(" ")) &&
            row.cells[1]!.x-row.cells[0]!.x < 10 && ["saldo financiado","lancamentos atuais"].includes(fold(row.cells[1]!.words.join(" ")))) {
          labelText = cellsText(row.cells.slice(1));
        }
        if(row.cells.length>=3 && /^[A-Z]$/.test(row.cells[0]!.words.join(" ")) &&
            row.cells[1]!.x-row.cells[0]!.x<10 && LABELS[fold(row.cells[1]!.words.join(" "))]!==undefined) labelText=cellsText(row.cells.slice(1));
        // O extrator também pode unir o marcador tipográfico ao rótulo num só item.
        const mergedMarker=/^[A-Z] (.+) (-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})$/.exec(text);
        const markedKey=mergedMarker ? LABELS[fold(mergedMarker[1]!)] : undefined;
        if(mergedMarker && ((markedKey==="paymentsTotal"&&section==="PAYMENTS") ||
          (markedKey==="currentLaunchesTotal"&&["PURCHASES","INTERNATIONAL"].includes(section)) ||
          (["totalInvoice","financedBalance","currentLaunches"].includes(markedKey??"")&&section==="SUMMARY")))
          labelText=`${mergedMarker[1]} ${mergedMarker[2]}`;
        if(section==="CHARGES") {
          const charge=/^(juros do rotativo|juros de mora|multa por atraso) \d+,\d{2,5} % (?:ao mes |am )?(-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})$/.exec(fold(text));
          const financingIof=/^iof de financiamento \(\d+,\d{2,5} % \+ \d+,\d{2,5} % a\.d\.\) (-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})$/.exec(fold(text));
          if(charge||financingIof) {
            const amount=toCents(charge?.[2]??financingIof![1]!);
            if(amount===null) pend(pg.page,section,column,text,"INVALID_AMOUNT",sourceId);
            else {
              if(charge) setSummary(LABELS[charge[1]!]!,{cents:amount,provenance:{page:pg.page,excerpt:text}});
              else {
                if(summary.charges.financingIof==null) summary.charges.financingIof={cents:amount,provenance:{page:pg.page,excerpt:text}};
                else if(summary.charges.financingIof.cents!==amount) warnings.add("DUPLICATE_LABEL_CONFLICT: IOF de financiamento divergente.");
              }
              if(amount!==0) pend(pg.page,section,column,text,"FINANCIAL_APPROVAL_REQUIRED",sourceId);
              else ignore(pg.page,ri+1,section,column,"CHARGE_SUMMARY","LIMIT_OR_CHARGE_INFORMATION",sourceId);
            }
            continue;
          }
        }
        if(section==="PURCHASES" && /^lancamentos no cartao -?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/.test(fold(text))) {
          ignore(pg.page,ri+1,section,column,"RECOGNIZED_NON_TRANSACTION_LABEL","SUMMARY_NOT_TRANSACTION",sourceId);
          continue;
        }
        if (labelRow(pg.page, ri + 1, section, column, labelText, row, sourceId)) continue;
        const tm = section === "SUMMARY" ? matchTotalInvoice(columnRows, ri, splitX) : null;
        if (tm !== null && tm.kind === "FOUND") {
          const cents = toCents(tm.value);
          if (cents === null) warnings.add("INVALID_AMOUNT_IN_LABEL: um valor de resumo não pôde ser convertido e foi ignorado.");
          else setSummary("totalInvoice", { cents, provenance: { page: pg.page, excerpt: tm.excerpt } });
          if (tm.extras.length === 0) {
            for (let offset = 0; offset < tm.consumed; offset++) {
              const consumed = columnRows[ri + offset];
              if (consumed) {
                const consumedSourceId = registerOrigin(pg.page, column, ri + offset + 1, consumed, section);
                ignore(pg.page, ri + offset + 1, section, column, "SUMMARY_INFORMATION", "SUMMARY_NOT_TRANSACTION", consumedSourceId);
              }
            }
          } else {
            for (let offset = 0; offset < tm.consumed; offset++) {
              const consumed = columnRows[ri + offset];
              if (consumed) {
                const consumedSourceId = registerOrigin(pg.page, column, ri + offset + 1, consumed, section);
                pend(pg.page, section, column, cellsText(consumed.cells).slice(0, MAX_LINE), "UNRECOGNIZED_LINE", consumedSourceId);
              }
            }
          }
          ri += tm.consumed - 1;
          continue;
        }
        if (section === "PURCHASES") purchaseRows.push({ y: row.y, section, column });
        switch (section) {
          case "PURCHASES":
            if (ambiguousPurchaseContinuation) {
              pend(pg.page, section, column, text, "OUTSIDE_SECTION", sourceId);
              break;
            }
            nationalLine(pg.page, "PURCHASES", column, text, sourceId);
            break;
          case "PAYMENTS":
            nationalLine(pg.page, "PAYMENTS", column, text, sourceId);
            break;
          case "INTERNATIONAL":
            if (/^\d{2}\/\d{2}/.test(text) && ri + 2 < columnRows.length) {
              const originRow = columnRows[ri+1]!;
              const rateRow = columnRows[ri+2]!;
              const origin = /^(\d+(?:\.\d{3})*,\d{2}) (USD|BRL|EUR|GBP) (\d+(?:\.\d{3})*,\d{2})$/.exec(cellsText(originRow.cells));
              const conversion = /^dolar de conversao r\$ (\d+,\d{2,8})$/.exec(fold(cellsText(rateRow.cells)));
              const charge = /^(\d{2}\/\d{2})\s*(.+?)\s+(-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})$/.exec(text);
              if (origin && conversion && charge && row.y-originRow.y>0 && row.y-originRow.y<=14 && originRow.y-rateRow.y>0 && originRow.y-rateRow.y<=14) {
                const before = drafts.length;
                internationalLine(pg.page,column,`${charge[1]} ${charge[2]} ${origin[2]} ${origin[1]} COT ${conversion[1]} ${charge[3]}`,sourceId);
                if (drafts.length > before) {
                  const draft = drafts.at(-1)!;
                  draft.excerpt = [text,cellsText(originRow.cells),cellsText(rateRow.cells)].join("\n");
                  draft.referenceUsdAmount = decimal(origin[3]!);
                  draft.supplementalSourceIds = [];
                  for (let offset=1;offset<=2;offset++) {
                    const id = registerOrigin(pg.page,column,ri+offset+1,columnRows[ri+offset]!,section);
                    draft.supplementalSourceIds.push(id);
                    ignore(pg.page,ri+offset+1,section,column,"EXPLANATORY_TEXT","EXPLANATORY_TEXT",id);
                  }
                  ri+=2;
                }
                break;
              }
            }
            internationalLine(pg.page, column, text, sourceId);
            break;
          case "FUTURE":
            if (!text.split(" ").some((token) => MONEY.test(token)) && !MONTH_Y.test(text.split(" ")[0] ?? "")) {
              const tokens = text.split(" ");
              if (DATE_DM.test(tokens[0] ?? "")) pend(pg.page, section, column, text, "MISSING_AMOUNT", sourceId);
              else pend(pg.page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
            } else futureLine(pg.page, column, text, sourceId);
            break;
          case "CHARGES": {
            const ft = fold(text);
            if (CHARGES_INFO_PREFIXES.some((p) => ft.startsWith(p))) {
              ignore(pg.page, ri + 1, section, column, "KNOWN_INFORMATIONAL_TEXT", "EXPLANATORY_TEXT", sourceId);
              break;
            }
            const known = LABELS[ft];
            if (known !== undefined && (CHARGE_KEYS.has(known) || known === "chargesTotal")) {
              pend(pg.page, section, column, text, "MISSING_AMOUNT", sourceId);
            } else if (text.length > MAX_LINE) {
              pend(pg.page, section, column, text.slice(0, MAX_LINE), "LINE_TOO_LONG", sourceId);
            } else {
              pend(pg.page, section, column, text, "UNRECOGNIZED_LINE", sourceId);
            }
            break;
          }
          case "SUMMARY": {
            const tokens = text.split(" ");
            if (DATE_DM.test(tokens[0] ?? "")) {
              pend(pg.page, section, column, text, MONEY.test(tokens.at(-1) ?? "") ? "OUTSIDE_SECTION" : "MISSING_AMOUNT", sourceId);
            } else if (tokens.some((token) => MONEY.test(token))) {
              pend(pg.page, section, column, text.slice(0, MAX_LINE), "UNRECOGNIZED_LINE", sourceId);
            } else pend(pg.page, section, column, text.slice(0, MAX_LINE), "UNRECOGNIZED_LINE", sourceId);
            break;
          }
          case "LIMITS": {
            const tokens = text.split(" ");
            if (tokens.some((token) => MONEY.test(token))) {
              pend(pg.page, section, column, text.slice(0, MAX_LINE), "UNRECOGNIZED_LINE", sourceId);
            } else pend(pg.page, section, column, text.slice(0, MAX_LINE), "UNRECOGNIZED_LINE", sourceId);
            break;
          }
          default: {
            const w = text.split(" ");
            if (DATE_DM.test(w[0] ?? "")) {
              pend(pg.page, section, column, text, MONEY.test(w.at(-1) ?? "") ? "OUTSIDE_SECTION" : "MISSING_AMOUNT", sourceId);
            } else if (/^\d{2}\/\d{4}$/.test(w[0] ?? "") || /^\d{2}\/\d{2}$/.test(w[0] ?? "")) {
              pend(pg.page, section, column, text, MONEY.test(w.at(-1) ?? "") ? "OUTSIDE_SECTION" : "MISSING_AMOUNT", sourceId);
            } else pend(pg.page, section, column, text.slice(0, MAX_LINE), "UNRECOGNIZED_LINE", sourceId);
          }
        }
      }
      sections[column] = section;
    }
    continueFutureColumns = futureContinuationColumns(transitions, purchaseRows, opts.yTolerance);
  }

  // ---- detecção de layout (rótulos obrigatórios) ----
  const missing: string[] = [];
  if (!seen.summaryHeading) missing.push("HEADING_SUMMARY");
  if (!seen.purchasesHeading) missing.push("HEADING_PURCHASES");
  if (summary.totalInvoice === null) missing.push("LABEL_TOTAL_INVOICE");
  if (missing.length > 0) return { ok: false, error: itauError("UNSUPPORTED_LAYOUT", missing) };

  // ---- finalização: datas, transações validadas ----
  const dueIso = summary.dueDate?.iso ?? null;
  const transactions: ItauParseValue["transactions"] = [];
  const transactionMeta: ItauParseValue["transactionMeta"] = [];
  const details: ItauParseValue["international"]["details"] = [];
  let yearInferred = false;
  let chargesAsFee = false;
  for (const d of drafts) {
    const iso = d.rawDate === null ? null : isoFromDm(d.rawDate, dueIso);
    if (iso !== null) yearInferred = true;
    const reasons = new Set<ReviewReason>(d.extraReasons);
    if (d.type === "UNKNOWN") reasons.add("UNKNOWN_TYPE");
    if (iso === null) reasons.add("MISSING_DATE");
    if (d.description === null || d.description.trim() === "") reasons.add("MISSING_DESCRIPTION");
    const candidate = {
      institution: "ITAU" as const,
      date: iso,
      description: d.description,
      amountCents: d.cents,
      type: d.type,
      cardLastFour: null, // Emenda 1 do ADR-003: cartão fora do escopo; nunca inferido
      installment: d.installment,
      provenance: { page: d.page, excerpt: d.excerpt },
      reviewReasons: [...reasons],
      requiresReview: reasons.size > 0,
      rawExtracted: { date: d.rawDate, description: d.description, amount: d.amountRaw, installment: d.installmentRaw, card: null },
    };
    const parsed = ItauTransactionSchema.safeParse(candidate);
    if (!parsed.success) {
      pend(d.page, d.section, d.column, d.excerpt, "INVALID_RECORD", d.sourceId);
      continue;
    }
    if (d.section === "CHARGES") chargesAsFee = true;
    transactions.push(parsed.data);
    classifyOrigin(
      d.sourceId,
      "TRANSACTION",
      d.installment !== null && d.type === "PURCHASE" ? "PURCHASE_INSTALLMENT" : d.type,
      `transaction-${String(transactions.length).padStart(4, "0")}`,
    );
    transactionMeta.push({ page: d.page, section: d.section, column: d.column, sourceId:d.sourceId,
      sourceRegion:regions.get(d.sourceId)!,
      rawDate:d.rawDate,statementDueDate:d.section === "PAYMENTS" ? null : dueIso,
      ...(d.rawDate !== null ? {dateInference:{policy:"MONTH_AT_OR_BEFORE_DUE_MONTH" as const,yearInferred:true as const,yearAmbiguous:true as const}} : {}),
      statementPeriod:d.section === "PAYMENTS" ? "PREVIOUS_STATEMENT" : "CURRENT_STATEMENT",
      ...(d.category === undefined ? {} : {category:d.category}), ...(d.city === undefined ? {} : {city:d.city}),
      ...(d.categoryCityText === undefined ? {} : {categoryCityText:d.categoryCityText}),
      ...(d.supplementalSourceIds === undefined ? {} : {supplementalSourceIds:d.supplementalSourceIds}) });
    if (d.intl) {
      details.push({
        transactionIndex: transactions.length - 1, currency: d.intl.currency, foreignAmount: d.intl.foreignAmount,
        exchangeRate: d.intl.exchangeRate, amountBrlCents: d.cents, provenance: { page: d.page, excerpt: d.excerpt },
        ...(d.referenceUsdAmount === undefined ? {} : {referenceUsdAmount:d.referenceUsdAmount}),
      });
    }
  }

  // ---- conciliação conservadora: sem fórmulas (pendentes de HUMAN_APPROVAL) ----
  const reconciliation = {
    status: "NOT_VERIFIABLE" as const,
    statedTotalCents: summary.totalInvoice?.cents ?? null,
    computedTotalCents: null,
    differenceCents: null,
  };

  // ---- avisos (mensagens fixas, sem conteúdo do documento) ----
  warnings.add("FORMULAS_PENDING_HUMAN_APPROVAL: fórmulas de conciliação entre totais do resumo e transações dependem de HUMAN_APPROVAL; conciliação NOT_VERIFIABLE.");
  if (summary.iof !== null) warnings.add("IOF_NOT_TRANSACTION: IOF internacional agregado preservado separadamente, sem rateio nem duplicação (Emenda 2).");
  if (chargesAsFee) warnings.add("CHARGES_AS_FEE_PENDING_APPROVAL: encargos > 0 viram FEE sem data; tratamento pendente de HUMAN_APPROVAL.");
  if (yearInferred) warnings.add("YEAR_INFERRED_FROM_DUE_DATE: o ano dos lançamentos dd/mm foi inferido a partir do vencimento (hipótese não validada).");
  if (dueIso === null && drafts.some((d) => d.rawDate !== null)) warnings.add("DUE_DATE_UNAVAILABLE: sem vencimento válido, datas dd/mm ficam nulas e pendentes de revisão.");
  if (futureUnrecognized > 0) warnings.add(`FUTURE_LINES_IGNORED: ${futureUnrecognized} linha(s) de parcelas futuras não reconhecidas (projeção; sem transações).`);
  if (pending.length > 0) warnings.add(`PENDING_LINES_PRESENT: ${pending.length} linha(s) pendente(s) de revisão, sem valor inventado.`);
  if (summary.currentLaunchesTotal === null) warnings.add("LABEL_MISSING: 'Total dos lançamentos atuais' não encontrado.");

  const value = {
    institution: "ITAU" as const,
    layout: { id: "ITAU_LIKE_HYPOTHESIS_V1" as const, validatedAgainst: "SYNTHETIC_ONLY" as const },
    pageCount: pages.length,
    summary,
    transactions,
    transactionMeta,
    pending,
    ignored,
    international: { details, iof: summary.iof },
    futureInstallments: {
      isProjection: true as const,
      isExpense: false as const,
      items: future,
      nextInvoice: futureTotals.next,
      otherInvoices: futureTotals.others,
      total: futureTotals.total,
    },
    warnings: [...warnings],
    reconciliation: ReconciliationSchema.parse(reconciliation),
  };
  const diagnostics = summarizeClassifications(value, inputLineCount);
  const checks = componentChecks(transactions,summary,value.futureInstallments);
  if (checks.current.computedTotalCents !== null && [summary.currentLaunches,summary.currentLaunchesTotal]
    .some(total=>total!==null&&total.cents!==checks.current.computedTotalCents)) warnings.add("COMPONENT_TOTAL_DIFFERENCE: subtotal atual diverge dos componentes interpretados.");
  const internationalSum = details.reduce((s,d)=>s+BigInt(d.amountBrlCents),0n);
  if ((summary.internationalTransactionsTotal && BigInt(summary.internationalTransactionsTotal.cents)!==internationalSum) ||
      (summary.internationalLaunchesTotal && summary.iof && BigInt(summary.internationalLaunchesTotal.cents)!==internationalSum+BigInt(summary.iof.cents))) warnings.add("COMPONENT_TOTAL_DIFFERENCE: subtotal internacional diverge dos componentes interpretados.");
  const complete = pending.length === 0 && ![...warnings].some(w=>w.startsWith("DUPLICATE_LABEL_CONFLICT:")||w.startsWith("COMPONENT_TOTAL_DIFFERENCE:")) && transactions.every(t=>!t.requiresReview) &&
    checks.current.status === "VERIFIED" && checks.future.status === "VERIFIED";
  const metadataReviewRequired=[...warnings].some(w=>w.startsWith("CATEGORY_CITY_UNSPLIT:")||w.startsWith("YEAR_INFERRED_FROM_DUE_DATE:"));
  Object.assign(value,{componentChecks:checks,completeness:complete?"COMPLETE":"INCOMPLETE",metadataReviewRequired});
  if (checks.current.status !== "NOT_VERIFIABLE") {
    warnings.delete("FORMULAS_PENDING_HUMAN_APPROVAL: fórmulas de conciliação entre totais do resumo e transações dependem de HUMAN_APPROVAL; conciliação NOT_VERIFIABLE.");
    if (!complete) warnings.add("DOCUMENT_COVERAGE_INCOMPLETE: identidades de componentes não certificam cobertura; conciliação da fatura NOT_VERIFIABLE.");
  }
  if (complete) {
    value.reconciliation = checks.current;
    warnings.delete("FORMULAS_PENDING_HUMAN_APPROVAL: fórmulas de conciliação entre totais do resumo e transações dependem de HUMAN_APPROVAL; conciliação NOT_VERIFIABLE.");
  }
  value.warnings=[...warnings];
  if (diagnostics.totals.classified !== inputLineCount) return { ok: false, error: itauError("OUTPUT_INVALID") };
  Object.assign(value, { classificationDiagnostics: diagnostics });
  const out = ItauParseValueSchema.safeParse(value);
  if (!out.success) return { ok: false, error: itauError("OUTPUT_INVALID") };
  return { ok: true, value: out.data };
}
