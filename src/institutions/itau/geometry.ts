import { z } from "zod";
import type { ExtractedPdf } from "../../pdf/index.js";
import { ItauAuditClassificationSchema } from "./audit.js";
import { MONEY } from "./layout-match.js";
import { buildColumnRows, resolveBlockSplit, resolveMoneyColumnBounds, type MoneyColumnBounds, type Cell } from "./lines.js";
import { parseItauInvoiceWithAudit, validateOptions, type ItauParseOptions } from "./parse.js";
import { ClassificationReasonSchema, ItauInputSchema, SectionSchema } from "./schema.js";

const ItemIdSchema = z.string().regex(/^p\d+-i\d+$/);
const TokenKindSchema = z.enum(["DATE_OR_INSTALLMENT", "FULL_DATE", "MONTH_YEAR", "MONEY", "TEXT"]);
const ItemSchema = z.strictObject({
  itemId: ItemIdSchema,
  x: z.number().finite(),
  y: z.number().finite(),
  tokens: z.array(TokenKindSchema),
});
const RowSchema = z.strictObject({
  sourceId: z.string().regex(/^p\d+-(LEFT|RIGHT)-l\d+$/),
  column: z.enum(["LEFT", "RIGHT"]),
  y: z.number().finite(),
  itemIds: z.array(ItemIdSchema).min(1),
  section: SectionSchema.nullable(),
  classification: ItauAuditClassificationSchema.nullable(),
  reasonCode: ClassificationReasonSchema.nullable(),
  logicalRecordId: z.string().regex(/^(transaction|pending|ignored|future)-\d+$/).nullable(),
});

/** Lista permitida explícita: nenhum campo de texto livre ou hash de conteúdo. */
export const ItauGeometryReportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal("itau-sanitized-geometry"),
  options: z.strictObject({
    yTolerance: z.number().finite().nonnegative(),
    columnSplitX: z.number().finite().nonnegative(),
    splitXTolerance: z.number().finite().nonnegative(),
  }),
  parsingSucceeded: z.boolean(),
  pages: z.array(z.strictObject({
    page: z.number().int().positive(),
    items: z.array(ItemSchema),
    rows: z.array(RowSchema),
    blankItemIds: z.array(ItemIdSchema),
    moneyColumnBounds: z.strictObject({ leftAmountX: z.number().finite(), rightDateX: z.number().finite() }).nullable().optional(),
  })).min(1),
}).superRefine((report, ctx) => {
  const issue = () => ctx.addIssue({ code: "custom", message: "Geometria ou rastreamento inconsistentes" });
  const pages = new Set<number>();
  for (const page of report.pages) {
    if (pages.has(page.page)) issue();
    pages.add(page.page);
    const items = new Map(page.items.map((item) => [item.itemId, item]));
    if (items.size !== page.items.length) issue();
    page.items.forEach((item, index) => {
      if (item.itemId !== `p${page.page}-i${index + 1}`) issue();
    });
    const used = new Set<string>();
    const take = (id: string, blank: boolean) => {
      const item = items.get(id);
      if (!item || used.has(id) || (item.tokens.length === 0) !== blank) issue();
      used.add(id);
    };
    for (const id of page.blankItemIds) take(id, true);
    const ordinals = { LEFT: 0, RIGHT: 0 };
    for (const row of page.rows) {
      if (row.sourceId !== `p${page.page}-${row.column}-l${++ordinals[row.column]}`) issue();
      for (const id of row.itemIds) take(id, false);
      const fields = [row.section, row.classification, row.reasonCode, row.logicalRecordId];
      if (report.parsingSucceeded ? fields.some((v) => v === null) : fields.some((v) => v !== null)) issue();
    }
    if (used.size !== items.size) issue();
  }
});
export type ItauGeometryReport = z.infer<typeof ItauGeometryReportSchema>;

function tokenKind(token: string): z.infer<typeof TokenKindSchema> {
  if (/^\d{2}\/\d{2}$/.test(token)) return "DATE_OR_INSTALLMENT";
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(token)) return "FULL_DATE";
  if (/^\d{2}\/\d{4}$/.test(token)) return "MONTH_YEAR";
  if (MONEY.test(token)) return "MONEY";
  return "TEXT";
}

/** Chave efêmera em memória; nunca é exportada nem registrada. */
const cellKey = (cell: Cell) => JSON.stringify([cell.x, cell.y, cell.words]);

/** Exporta geometria original e vínculos de reconstrução; não altera o parsing. */
export function buildItauGeometryReport(
  extraction: ExtractedPdf,
  options: Partial<ItauParseOptions> = {},
): ItauGeometryReport {
  const opts = validateOptions(options);
  const input = ItauInputSchema.safeParse(extraction);
  if (!opts || !input.success) throw new Error("Entrada ou configuração de geometria inválida");
  const { outcome, audit } = parseItauInvoiceWithAudit(extraction, options);
  const origins = new Map(audit.lines.map((line) => [line.sourceId, line]));
  let moneyColumnBounds: MoneyColumnBounds | null = null;
  let splitX = opts.columnSplitX;
  const pages = [...input.data.pages].sort((a, b) => a.page - b.page).map((page) => {
    const idsByCell = new Map<string, string[]>();
    const items = page.items.map((item, index) => {
      const itemId = `p${page.page}-i${index + 1}`;
      const words = item.text.split(/\s+/).filter(Boolean);
      const key = cellKey({ x: item.x, y: item.y, words });
      const ids = idsByCell.get(key) ?? [];
      ids.push(itemId);
      idsByCell.set(key, ids);
      return { itemId, x: item.x, y: item.y, tokens: words.map(tokenKind) };
    });
    if (options.columnSplitX === undefined) splitX = resolveBlockSplit(page.items, opts.yTolerance, splitX);
    moneyColumnBounds = options.columnSplitX === undefined ? resolveMoneyColumnBounds(page.items, opts.yTolerance, splitX, moneyColumnBounds) : null;
    const columns = buildColumnRows(page.items, opts.yTolerance, splitX, opts.splitXTolerance, moneyColumnBounds);
    const rows = (["LEFT", "RIGHT"] as const).flatMap((column) => columns[column].map((row, index) => {
      const sourceId = `p${page.page}-${column}-l${index + 1}`;
      const origin = outcome.ok ? origins.get(sourceId) : undefined;
      const itemIds = row.cells.map((cell) => {
        const id = idsByCell.get(cellKey(cell))?.shift();
        if (id === undefined) throw new Error("Fragmento sem origem geométrica");
        return id;
      });
      return {
        sourceId, column, y: row.y, itemIds,
        section: origin?.section ?? null,
        classification: origin?.classification ?? null,
        reasonCode: origin?.reasonCode ?? null,
        logicalRecordId: origin?.logicalRecordId ?? null,
      };
    }));
    return { page: page.page, items, rows, moneyColumnBounds, blankItemIds: items.filter((item) => item.tokens.length === 0).map((item) => item.itemId) };
  });
  return ItauGeometryReportSchema.parse({
    schemaVersion: 1, kind: "itau-sanitized-geometry", options: opts, parsingSucceeded: outcome.ok, pages,
  });
}

export const serializeItauGeometryReport = (report: ItauGeometryReport): string =>
  JSON.stringify(ItauGeometryReportSchema.parse(report), null, 2);
export const parseSerializedItauGeometryReport = (json: string): ItauGeometryReport =>
  ItauGeometryReportSchema.parse(JSON.parse(json));
