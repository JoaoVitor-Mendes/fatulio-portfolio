import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import {
  summarizeClassifications,
  ItauParseValueSchema,
  ITAU_PARSE_ERROR_CODES,
  type ItauParseError,
  type ItauParseValue,
} from "../institutions/itau/index.js";
import type { ExtractedPdf } from "../pdf/index.js";
import { INCLUDE_TEXT_WARNING, buildPages, pageSchema } from "./report.js";
import { componentChecks } from "../institutions/itau/component-checks.js";

/**
 * Relatório v2 (`--parse`): distinguível do v1 por `schemaVersion: 2` e `kind`. Contém dados
 * financeiros (descrições, valores): é um arquivo local sensível e nunca vai para o terminal.
 * O layout Itaú é hipótese validada apenas contra fixture sintética.
 */

export const PARSE_SENSITIVE_WARNING =
  "O JSON contém dados financeiros interpretados (descrições e valores). Não versione nem compartilhe este arquivo.";
export const PARSE_HYPOTHESIS_WARNING =
  "Cobertura de layout limitada às fixtures e à amostra local documentada; confira completude e pendências; cartão não identificado.";

const nonNegInt = z.number().int().nonnegative();

export const parseReportSchema = z
  .strictObject({
    schemaVersion: z.literal(2),
    kind: z.literal("itau-poc-parse"),
    includesText: z.boolean(),
    stages: z.strictObject({
      TEXT_EXTRACTION: z.strictObject({
        stage: z.literal("TEXT_EXTRACTION"),
        status: z.literal("SUCCEEDED"),
        pageCount: nonNegInt,
        totalTextLength: nonNegInt,
        warnings: z.array(z.string()),
      }),
      FINANCIAL_PARSING: z.strictObject({
        stage: z.literal("FINANCIAL_PARSING"),
        status: z.enum(["SUCCEEDED", "INCOMPLETE", "FAILED"]),
        error: z
          .strictObject({
            code: z.enum(ITAU_PARSE_ERROR_CODES),
            message: z.string(),
            missing: z.array(z.string()),
          })
          .nullable(),
        warnings: z.array(z.string()),
      }),
    }),
    pages: z.array(pageSchema),
    /** transactions, summary, pending, international, futureInstallments, warnings, reconciliation. */
    financial: ItauParseValueSchema.nullable(),
  })
  .superRefine((r, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const fp = r.stages.FINANCIAL_PARSING;
    if (fp.status !== "FAILED") {
      if (r.financial === null) issue("SUCCEEDED exige financial");
      if (fp.error !== null) issue("SUCCEEDED não admite error");
      if (r.financial && ((fp.status === "INCOMPLETE") !== (r.financial.completeness === "INCOMPLETE"))) issue("estado diverge da completude financeira");
    } else {
      if (r.financial !== null) issue("FAILED não admite financial");
      if (fp.error === null) issue("FAILED exige error");
    }
    if (r.stages.TEXT_EXTRACTION.pageCount !== r.pages.length) issue("pageCount diverge de pages");
    if (r.pages.reduce((s, p) => s + p.textLength, 0) !== r.stages.TEXT_EXTRACTION.totalTextLength) {
      issue("totalTextLength diverge das páginas");
    }
    const anyText = r.pages.some((p) => p.text !== undefined || p.items.some((i) => i.text !== undefined));
    if (anyText && !r.includesText) issue("texto presente sem includesText");
    if (r.includesText && r.pages.some((p) => p.text === undefined || p.items.some((i) => i.text === undefined))) {
      issue("includesText exige texto em todas as páginas e itens");
    }
    if (fp.status === "FAILED" && (r.includesText || r.pages.some((p) => p.text !== undefined || p.items.some((i) => i.text !== undefined)))) {
      issue("FAILED não admite texto");
    }
    if (r.financial) {
      const f = r.financial;
      if (f.componentChecks && !isDeepStrictEqual(f.componentChecks,componentChecks(f.transactions,f.summary,f.futureInstallments))) issue("componentes divergem dos registros interpretados");
      if (f.completeness === "COMPLETE" && (f.pending.length>0 || f.transactions.some(t=>t.requiresReview) ||
        f.warnings.some(w=>/^(DUPLICATE_LABEL_CONFLICT|COMPONENT_TOTAL_DIFFERENCE):/.test(w)) ||
        f.componentChecks?.current.status!=="VERIFIED" || f.componentChecks?.future.status!=="VERIFIED")) issue("COMPLETE exige cobertura sem conflitos");
      if (f.reconciliation.status !== "NOT_VERIFIABLE" &&
          (f.completeness!=="COMPLETE" || !isDeepStrictEqual(f.reconciliation,f.componentChecks?.current))) issue("conciliação exige cobertura e componentes verificados");
      if (f.transactionMeta.length !== f.transactions.length) issue("transactionMeta diverge de transactions");
      if (f.pageCount !== r.stages.TEXT_EXTRACTION.pageCount) issue("pageCount financeiro diverge");
      if (f.transactions.some((t) => t.cardLastFour !== null)) issue("cartão não pode ser inferido");
      const counts = f.classificationDiagnostics.totals;
      if (counts.classified !== counts.purchases + counts.payments + counts.refunds + counts.fees +
          counts.unknownTransactions + counts.futureProjections + counts.pending + counts.ignored) {
        issue("classificação total diverge das categorias");
      }
      if (counts.inputLines !== counts.classified) issue("linhas de entrada divergem das linhas classificadas");
      if (counts.purchases !== f.transactions.filter((t) => t.type === "PURCHASE").length) {
        issue("contagem de compras diverge das transações");
      }
      if (counts.payments !== f.transactions.filter((t) => t.type === "PAYMENT").length) {
        issue("contagem de pagamentos diverge das transações");
      }
      if (counts.futureProjections !== f.futureInstallments.items.length || counts.pending !== f.pending.length ||
          counts.ignored !== f.ignored.length) issue("contagens de classificação divergem do resultado");
      if (!isDeepStrictEqual(f.classificationDiagnostics, summarizeClassifications(f, counts.inputLines))) {
        issue("agregados de classificação divergem das linhas classificadas");
      }
    }
  });
export type ParseReport = z.infer<typeof parseReportSchema>;

export type ParseOutcome = { ok: true; value: ItauParseValue } | { ok: false; error: ItauParseError };

export function buildParseReport(extracted: ExtractedPdf, outcome: ParseOutcome, requested: { includeText: boolean }): ParseReport {
  // Relatório FAILED nunca carrega texto, mesmo com --include-text.
  const opts = { includeText: outcome.ok && requested.includeText };
  const pages = buildPages(extracted, opts);
  return parseReportSchema.parse({
    schemaVersion: 2,
    kind: "itau-poc-parse",
    includesText: opts.includeText,
    stages: {
      TEXT_EXTRACTION: {
        stage: "TEXT_EXTRACTION",
        status: "SUCCEEDED",
        pageCount: extracted.pageCount,
        totalTextLength: pages.reduce((s, p) => s + p.textLength, 0),
        warnings: opts.includeText ? [INCLUDE_TEXT_WARNING] : [],
      },
      FINANCIAL_PARSING: {
        stage: "FINANCIAL_PARSING",
        status: outcome.ok ? (outcome.value.completeness === "INCOMPLETE" ? "INCOMPLETE" : "SUCCEEDED") : "FAILED",
        error: outcome.ok ? null : { code: outcome.error.code, message: outcome.error.message, missing: [...outcome.error.missing] },
        warnings: outcome.ok ? [PARSE_SENSITIVE_WARNING, PARSE_HYPOTHESIS_WARNING] : [],
      },
    },
    pages,
    financial: outcome.ok ? outcome.value : null,
  });
}

export function serializeParseReport(report: ParseReport): string {
  return `${JSON.stringify(parseReportSchema.parse(report), null, 2)}\n`;
}

export function parseSerializedParseReport(json: string): ParseReport {
  return parseReportSchema.parse(JSON.parse(json));
}

function countBy(keys: readonly string[]): string {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k}=${n}`).join(", ") || "nenhum";
}

/** Código de um aviso: prefixo antes de ":" se for um identificador MAIÚSCULO; senão, OTHER. Nunca a mensagem. */
export function warningCode(w: string): string {
  const m = /^([A-Z][A-Z0-9_]{2,60}):/.exec(w);
  return m?.[1] ?? "OTHER";
}

/** Resumo de terminal: apenas status e contagens. Jamais valores, descrições ou texto. */
export function formatParseSummary(report: ParseReport): string {
  const te = report.stages.TEXT_EXTRACTION;
  const fp = report.stages.FINANCIAL_PARSING;
  const lines = [
    `Extração de texto: ${te.status}`,
    `Páginas: ${te.pageCount}`,
    `Caracteres extraídos: ${te.totalTextLength}`,
    `Interpretação financeira: ${fp.status}`,
  ];
  const f = report.financial;
  if (f) {
    if(f.metadataReviewRequired) lines.push("Revisão de metadados: REQUIRED (ano inferido ou campo complementar integral)");
    lines.push(
      `Transações: ${f.transactions.length} (${countBy(f.transactions.map((t) => t.type))})`,
      `Pendências: ${f.pending.length} (${countBy(f.pending.map((p) => p.reason))})`,
      `Internacionais: ${f.international.details.length}`,
      `Parcelas futuras (projeção, fora das transações): ${f.futureInstallments.items.length}`,
      `Classificação: compras=${f.classificationDiagnostics.totals.purchases}, parcelas atuais=${f.classificationDiagnostics.totals.currentInstallments}, pagamentos=${f.classificationDiagnostics.totals.payments}, internacionais=${f.classificationDiagnostics.totals.internationalTransactions}`,
      `Informações ignoradas por regra: ${f.classificationDiagnostics.totals.ignored}`,
      `Conciliação: ${f.reconciliation.status}`,
      `Avisos por código: ${countBy(f.warnings.map(warningCode))}`,
    );
  } else if (fp.error) {
    lines.push(`Código do erro: ${fp.error.code}`, `Motivo: ${fp.error.message}`);
  }
  return lines.join("\n");
}
