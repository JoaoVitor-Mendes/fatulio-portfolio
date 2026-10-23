import { z } from "zod";
import type { ExtractedPdf } from "../pdf/index.js";

/**
 * Relatório da PoC. A etapa de extração de texto é separada da interpretação financeira, que NÃO está
 * disponível (parser Itaú bloqueado, FAT-005). Por padrão não contém texto do PDF: só metadados,
 * contagens e proveniência por página (posições sem conteúdo).
 */

export const FINANCIAL_PARSER_WARNING =
  "Parser financeiro Itaú não disponível (FAT-005 bloqueada): nenhuma transação foi interpretada; transactions está vazio.";
export const INCLUDE_TEXT_WARNING =
  "O JSON contém texto extraído do PDF (dado sensível). Não versione nem compartilhe este arquivo.";

const nonNegInt = z.number().int().nonnegative();

export const itemSchema = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  textLength: nonNegInt,
  text: z.string().optional(),
});

export const pageSchema = z.strictObject({
  page: z.number().int().positive(),
  textLength: nonNegInt,
  itemCount: nonNegInt,
  items: z.array(itemSchema),
  text: z.string().optional(),
});

export const pocReportSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal("itau-poc-text-extraction"),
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
        status: z.literal("NOT_AVAILABLE"),
        warnings: z.array(z.string()).min(1),
      }),
    }),
    pages: z.array(pageSchema),
    transactions: z.array(z.never()).length(0),
  })
  .superRefine((r, ctx) => {
    if (r.stages.TEXT_EXTRACTION.pageCount !== r.pages.length) {
      ctx.addIssue({ code: "custom", message: "pageCount diverge de pages" });
    }
    const total = r.pages.reduce((s, p) => s + p.textLength, 0);
    if (total !== r.stages.TEXT_EXTRACTION.totalTextLength) {
      ctx.addIssue({ code: "custom", message: "totalTextLength diverge das páginas" });
    }
    const anyText = r.pages.some((p) => p.text !== undefined || p.items.some((i) => i.text !== undefined));
    if (anyText && !r.includesText) ctx.addIssue({ code: "custom", message: "texto presente sem includesText" });
    if (r.includesText && r.pages.some((p) => p.text === undefined || p.items.some((i) => i.text === undefined))) {
      ctx.addIssue({ code: "custom", message: "includesText exige texto em todas as páginas e itens" });
    }
    r.pages.forEach((p, idx) => {
      if (p.itemCount !== p.items.length) ctx.addIssue({ code: "custom", message: `itemCount diverge (página ${idx + 1})` });
    });
  });

export type PocReport = z.infer<typeof pocReportSchema>;

export function buildPages(extracted: ExtractedPdf, opts: { includeText: boolean }) {
  return extracted.pages.map((p) => ({
    page: p.page,
    textLength: p.text.length,
    itemCount: p.items.length,
    items: p.items.map((i) => ({
      x: i.x,
      y: i.y,
      textLength: i.text.length,
      ...(opts.includeText ? { text: i.text } : {}),
    })),
    ...(opts.includeText ? { text: p.text } : {}),
  }));
}

export function buildReport(extracted: ExtractedPdf, opts: { includeText: boolean }): PocReport {
  const pages = buildPages(extracted, opts);
  const warnings = opts.includeText ? [INCLUDE_TEXT_WARNING] : [];
  return pocReportSchema.parse({
    schemaVersion: 1,
    kind: "itau-poc-text-extraction",
    includesText: opts.includeText,
    stages: {
      TEXT_EXTRACTION: {
        stage: "TEXT_EXTRACTION",
        status: "SUCCEEDED",
        pageCount: extracted.pageCount,
        totalTextLength: pages.reduce((s, p) => s + p.textLength, 0),
        warnings,
      },
      FINANCIAL_PARSING: {
        stage: "FINANCIAL_PARSING",
        status: "NOT_AVAILABLE",
        warnings: [FINANCIAL_PARSER_WARNING],
      },
    },
    pages,
    transactions: [],
  });
}

export function serializeReport(report: PocReport): string {
  return `${JSON.stringify(pocReportSchema.parse(report), null, 2)}\n`;
}

/** Releitura e validação do JSON serializado (usada após gravar). */
export function parseSerializedReport(json: string): PocReport {
  return pocReportSchema.parse(JSON.parse(json));
}

/** Resumo para o terminal: somente estado e contagens; jamais texto do PDF. */
export function formatSummary(report: PocReport): string {
  const te = report.stages.TEXT_EXTRACTION;
  const fp = report.stages.FINANCIAL_PARSING;
  const lines = [
    `Extração de texto: ${te.status}`,
    `Páginas: ${te.pageCount}`,
    `Caracteres extraídos: ${te.totalTextLength}`,
    `Interpretação financeira: ${fp.status}`,
    `Transações: ${report.transactions.length}`,
    "Conciliação: não aplicável (sem interpretação financeira)",
  ];
  const warnings = [...te.warnings, ...fp.warnings];
  lines.push(`Avisos (${warnings.length}):`);
  for (const w of warnings) lines.push(`  - ${w}`);
  return lines.join("\n");
}
