import { ItauInputSchema } from "./schema.js";
import { buildColumnRows, cellsText, fold, resolveBlockSplit, resolveMoneyColumnBounds, type MoneyColumnBounds } from "./lines.js";
import { matchSummaryHeading, matchTotalInvoice } from "./layout-match.js";
import { COLUMN_HEADER, DEFAULT_ITAU_OPTIONS, HEADINGS, LABELS, MONEY, validateOptions, type ItauParseOptions } from "./parse.js";
import { futureContinuationColumns, type Section, type SectionActivity, type SectionTransition } from "./sections.js";

/**
 * Diagnóstico estrutural do layout (FAT-005). Função pura: devolve SOMENTE booleanos, contagens e
 * identificadores constantes. Nunca devolve texto, valores, trechos ou caminhos do documento.
 */

export interface ConditionDiagnosis {
  /** Identificador constante (o mesmo usado em `missing` do UNSUPPORTED_LAYOUT quando obrigatório). */
  id: string;
  kind: "HEADING" | "LABEL";
  required: boolean;
  /** Existe linha que passa como o parser exige hoje (igualdade exata após fold; rótulo + valor MONEY). */
  exactLine: boolean;
  /** O fold de alguma linha contém o rótulo (com texto extra na mesma linha). */
  containedInLine: boolean;
  /** Só LABEL: rótulo em uma linha sem valor e valor MONEY na linha seguinte. */
  foundAcrossAdjacentRows: boolean;
  /** Há um token MONEY na mesma linha que contém o rótulo. */
  valueTokenOnSameRow: boolean;
  /** O rótulo só aparece juntando duas linhas consecutivas. */
  splitAcrossAdjacentRows: boolean;
  /** Casou pela regra ANCORADA (contido/fragmentado) sem ser linha exata; mesma regra do parser. */
  anchoredMatch: boolean;
  /** Só LABEL: rótulo + 2 ou mais valores MONEY candidatos na mesma coluna/linha (não reconhecido). */
  ambiguousValue: boolean;
  /** A condição seria satisfeita pelo parser atual. */
  wouldPass: boolean;
}

export interface PageDiagnosis {
  page: number;
  lineCount: number;
  itemCount: number;
  moneyTokenCount: number;
}

export interface ItauLayoutDiagnosis {
  inputValid: boolean;
  /** Opções geométricas válidas, com a mesma regra do parser (INVALID_CONFIG equivalente). */
  configValid: boolean;
  yTolerance: number;
  pages: PageDiagnosis[];
  conditions: ConditionDiagnosis[];
  /** Todas as condições obrigatórias passariam. */
  layoutWouldBeDetected: boolean;
}

const toId = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();

const REQUIRED_IDS: ReadonlySet<string> = new Set(["HEADING_SUMMARY", "HEADING_PURCHASES", "LABEL_TOTAL_INVOICE"]);

interface Target {
  id: string;
  kind: "HEADING" | "LABEL";
  folded: string;
}

function targets(): Target[] {
  const list: Target[] = [];
  for (const [folded, section] of Object.entries(HEADINGS)) list.push({ id: `HEADING_${section}`, kind: "HEADING", folded });
  for (const [folded, key] of Object.entries(LABELS)) list.push({ id: `LABEL_${toId(key)}`, kind: "LABEL", folded });
  list.push({ id: "HEADING_COLUMN_HEADER", kind: "HEADING", folded: COLUMN_HEADER });
  return list;
}

export function diagnoseItauLayout(extraction: unknown, options: Partial<ItauParseOptions> = {}): ItauLayoutDiagnosis {
  const opts = validateOptions(options);
  const yTolerance = opts?.yTolerance ?? DEFAULT_ITAU_OPTIONS.yTolerance;
  let columnSplitX = opts?.columnSplitX ?? DEFAULT_ITAU_OPTIONS.columnSplitX;
  const splitXTolerance = opts?.splitXTolerance ?? DEFAULT_ITAU_OPTIONS.splitXTolerance;
  const tgs = targets();
  const flags = new Map<string, Omit<ConditionDiagnosis, "id" | "kind" | "required" | "wouldPass">>(
    tgs.map((t) => [
      t.id,
      { exactLine: false, containedInLine: false, foundAcrossAdjacentRows: false, valueTokenOnSameRow: false, splitAcrossAdjacentRows: false, anchoredMatch: false, ambiguousValue: false },
    ]),
  );
  const parsed = ItauInputSchema.safeParse(extraction);
  const pages: PageDiagnosis[] = [];

  if (parsed.success && opts) {
    let moneyColumnBounds: MoneyColumnBounds | null = null;
    for (const pg of [...parsed.data.pages].sort((a, b) => a.page - b.page)) {
      if (options.columnSplitX === undefined) columnSplitX = resolveBlockSplit(pg.items, yTolerance, columnSplitX);
      moneyColumnBounds = options.columnSplitX === undefined ? resolveMoneyColumnBounds(pg.items, yTolerance, columnSplitX, moneyColumnBounds) : null;
      const columns = buildColumnRows(pg.items, yTolerance, columnSplitX, splitXTolerance, moneyColumnBounds);
      const rows = [...columns.LEFT, ...columns.RIGHT];
      const texts = rows.map((r) => cellsText(r.cells));
      const words = texts.map((t) => t.split(" "));
      const hasMoney = words.map((w) => w.some((x) => MONEY.test(x)));
      pages.push({
        page: pg.page,
        lineCount: rows.length,
        itemCount: pg.items.length,
        moneyTokenCount: words.reduce((s, w) => s + w.filter((x) => MONEY.test(x)).length, 0),
      });
      for (const columnRows of [columns.LEFT, columns.RIGHT]) {
        const columnTexts = columnRows.map((row) => cellsText(row.cells));
        const columnWords = columnTexts.map((text) => text.split(" "));
        const foldedRows = columnTexts.map(fold);
        for (let i = 0; i < columnRows.length; i++) {
          if (matchSummaryHeading(columnRows, i, columnSplitX)) flags.get("HEADING_SUMMARY")!.anchoredMatch = true;
          for (const t of tgs) {
            const f = flags.get(t.id)!;
            const fr = foldedRows[i]!;
            const w = columnWords[i]!;
            if (t.id !== "LABEL_TOTAL_INVOICE") {
              if (t.kind === "HEADING") {
                if (fr === t.folded) f.exactLine = true;
              } else if (w.length >= 2 && MONEY.test(w.at(-1)!) && fold(w.slice(0, -1).join(" ")) === t.folded) {
                f.exactLine = true;
              }
            }
            if (fr.includes(t.folded)) {
              f.containedInLine = true;
              if (w.some((token) => MONEY.test(token))) f.valueTokenOnSameRow = true;
              if (t.kind === "LABEL" && !w.some((token) => MONEY.test(token)) &&
                  columnWords[i + 1]?.some((token) => MONEY.test(token))) {
                f.foundAcrossAdjacentRows = true;
              }
            } else if (i + 1 < foldedRows.length && `${fr} ${foldedRows[i + 1]!}`.includes(t.folded)) {
              f.splitAcrossAdjacentRows = true;
            }
          }
        }
      }
    }

    const sectionByColumn: Record<"LEFT" | "RIGHT", Section> = { LEFT: "NONE", RIGHT: "NONE" };
    let continueFutureColumns = new Set<"LEFT" | "RIGHT">();
    columnSplitX = opts.columnSplitX;
    moneyColumnBounds = null;
    for (const pg of [...parsed.data.pages].sort((a, b) => a.page - b.page)) {
      if (options.columnSplitX === undefined) columnSplitX = resolveBlockSplit(pg.items, yTolerance, columnSplitX);
      for (const column of continueFutureColumns) sectionByColumn[column] = "FUTURE";
      moneyColumnBounds = options.columnSplitX === undefined ? resolveMoneyColumnBounds(pg.items, yTolerance, columnSplitX, moneyColumnBounds) : null;
      const columns = buildColumnRows(pg.items, yTolerance, columnSplitX, splitXTolerance, moneyColumnBounds);
      const transitions: SectionTransition[] = [];
      const activity: SectionActivity[] = [];
      for (const column of ["LEFT", "RIGHT"] as const) {
        const rows = columns[column];
        let section = sectionByColumn[column];
        for (let i = 0; i < rows.length; i++) {
          const text = cellsText(rows[i]!.cells);
          const heading = HEADINGS[fold(text)];
          if (heading !== undefined) {
            section = heading;
            transitions.push({ y: rows[i]!.y, section: heading, column });
            continue;
          }
          const summaryHeading = matchSummaryHeading(rows, i, columnSplitX);
          if (summaryHeading !== null) {
            section = "SUMMARY";
            transitions.push({ y: rows[i]!.y, section, column });
            i += summaryHeading.consumed - 1;
            continue;
          }
          if (section === "PURCHASES") activity.push({ y: rows[i]!.y, section, column });
          if (section !== "SUMMARY") continue;
          const words = text.split(" ");
          const exactLabel = words.length >= 2 && MONEY.test(words.at(-1)!) &&
            fold(words.slice(0, -1).join(" ")) === "total desta fatura";
          if (exactLabel) flags.get("LABEL_TOTAL_INVOICE")!.exactLine = true;
          const total = matchTotalInvoice(rows, i, columnSplitX);
          if (total?.kind === "FOUND") flags.get("LABEL_TOTAL_INVOICE")!.anchoredMatch = true;
          else if (total?.kind === "AMBIGUOUS") flags.get("LABEL_TOTAL_INVOICE")!.ambiguousValue = true;
        }
        sectionByColumn[column] = section;
      }
      continueFutureColumns = futureContinuationColumns(transitions, activity, yTolerance);
    }
  }

  const conditions: ConditionDiagnosis[] = tgs.map((t) => {
    const f = flags.get(t.id)!;
    return { id: t.id, kind: t.kind, required: REQUIRED_IDS.has(t.id), ...f, wouldPass: f.exactLine || f.anchoredMatch };
  });
  return {
    inputValid: parsed.success,
    configValid: opts !== null,
    yTolerance,
    pages,
    conditions,
    layoutWouldBeDetected: parsed.success && opts !== null && conditions.filter((c) => c.required).every((c) => c.wouldPass),
  };
}
