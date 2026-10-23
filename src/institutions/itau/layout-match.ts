import { fold, MONEY, type Row } from "./lines.js";

/**
 * Regras ANCORADAS e compartilhadas entre o parser e o diagnóstico (FAT-005) para duas condições
 * obrigatórias: título do resumo e rótulo/valor do total da fatura. Não inventa rótulos novos: usa
 * os mesmos textos já exigidos (`resumo da fatura em r$`, `total desta fatura`). Função pura.
 */

export { MONEY };
const DATE_DM = /^\d{2}\/\d{2}$/;

export const SUMMARY_HEADING_WORDS: readonly string[] = ["resumo", "da", "fatura", "em", "r$"];
export const TOTAL_LABEL_WORDS: readonly string[] = ["total", "desta", "fatura"];

interface Word {
  w: string;
  f: string;
  x: number;
}
/** Palavras de uma linha na mesma coluna (esquerda/direita de columnSplitX), em ordem de x. */
interface Segment {
  side: 0 | 1;
  words: Word[];
}

function segments(row: Row, split: number): Segment[] {
  const out: Segment[] = [];
  for (const side of [0, 1] as const) {
    const words: Word[] = [];
    for (const c of row.cells) {
      if ((c.x < split ? 0 : 1) !== side) continue;
      for (const w of c.words) {
        const f = fold(w);
        if (f !== "") words.push({ w, f, x: c.x });
      }
    }
    if (words.length > 0) out.push({ side, words });
  }
  return out;
}

/** Segmento que parece descrição de lançamento (data dd/mm no início e valor MONEY no fim). */
const transactionLike = (s: Segment): boolean =>
  DATE_DM.test(s.words[0]?.w ?? "") && MONEY.test(s.words.at(-1)?.w ?? "");

const symbolOnly = (w: string): boolean => !/[\p{L}\p{N}]/u.test(w);

const eq = (words: readonly Word[], at: number, target: readonly string[]): boolean =>
  at >= 0 && at + target.length <= words.length && target.every((t, k) => words[at + k]!.f === t);

export interface RuleMatch {
  /** Quantas linhas (a partir da atual) a correspondência consome: 1 ou 2. */
  consumed: number;
  /** Conteúdo adicional das linhas consumidas (fora do trecho casado), para não ser descartado em silêncio. */
  extras: string[];
}

function leftovers(parts: Array<{ seg: Segment; from: number; to: number }>, others: Segment[][]): string[] {
  const out: string[] = [];
  for (const { seg, from, to } of parts) {
    const rest = seg.words.filter((_, i) => i < from || i >= to).map((w) => w.w);
    if (rest.length > 0) out.push(rest.join(" "));
  }
  for (const list of others) for (const s of list) out.push(s.words.map((w) => w.w).join(" "));
  return out;
}

/**
 * Título do resumo ancorado: palavras inteiras, no INÍCIO ou no FIM do segmento da coluna (nunca no
 * meio de uma linha), ou fragmentado entre o fim de uma linha e o início da seguinte (mesma coluna).
 * Segmento com padrão data+valor (lançamento) nunca é título.
 */
export function matchSummaryHeading(rows: readonly Row[], i: number, split: number): RuleMatch | null {
  const H = SUMMARY_HEADING_WORDS;
  const row = rows[i];
  if (!row) return null;
  const segsA = segments(row, split);
  for (const a of segsA) {
    if (transactionLike(a)) continue;
    const atStart = eq(a.words, 0, H);
    const atEnd = eq(a.words, a.words.length - H.length, H);
    if (atStart || atEnd) {
      const from = atStart ? 0 : a.words.length - H.length;
      return { consumed: 1, extras: leftovers([{ seg: a, from, to: from + H.length }], [segsA.filter((s) => s !== a)]) };
    }
  }
  const next = rows[i + 1];
  if (!next) return null;
  const segsB = segments(next, split);
  for (const a of segsA) {
    const b = segsB.find((s) => s.side === a.side);
    if (!b || transactionLike(a) || transactionLike(b)) continue;
    for (let k = 1; k < H.length; k++) {
      if (eq(a.words, a.words.length - k, H.slice(0, k)) && eq(b.words, 0, H.slice(k))) {
        return {
          consumed: 2,
          extras: leftovers(
            [
              { seg: a, from: a.words.length - k, to: a.words.length },
              { seg: b, from: 0, to: H.length - k },
            ],
            [segsA.filter((s) => s !== a), segsB.filter((s) => s !== b)],
          ),
        };
      }
    }
  }
  return null;
}

export type TotalMatch =
  | { kind: "FOUND"; value: string; excerpt: string; consumed: number; extras: string[] }
  | { kind: "AMBIGUOUS" };

/**
 * Valor após o rótulo: tokens MONEY à direita do rótulo, na MESMA coluna e linha reconstruída.
 * Exatamente 1 candidato, imediatamente após o rótulo (aceita só um "R$" no meio); 2+ => ambíguo.
 */
function valueAfter(words: readonly Word[], labelEnd: number): { index: number } | "AMBIGUOUS" | null {
  const candidates: number[] = [];
  for (let k = labelEnd; k < words.length; k++) if (MONEY.test(words[k]!.w)) candidates.push(k);
  if (candidates.length >= 2) return "AMBIGUOUS";
  const only = candidates[0];
  if (only === undefined) return null;
  const adjacent = only === labelEnd || (only === labelEnd + 1 && words[labelEnd]!.f === "r$");
  return adjacent ? { index: only } : null;
}

/**
 * Rótulo "total desta fatura" + valor na mesma linha e coluna. O rótulo deve começar no início do
 * segmento (admite só símbolos antes, ex.: "(=)") para não casar descrições como "pagamento do total...".
 * Aceita rótulo fragmentado entre linhas adjacentes da mesma coluna; o valor vem após o trecho final.
 */
export function matchTotalInvoice(rows: readonly Row[], i: number, split: number): TotalMatch | null {
  const L = TOTAL_LABEL_WORDS;
  const row = rows[i];
  if (!row) return null;
  let ambiguous = false;
  const segsA = segments(row, split);

  for (const a of segsA) {
    for (let p = 0; p + L.length <= a.words.length; p++) {
      if (!eq(a.words, p, L) || !a.words.slice(0, p).every((w) => symbolOnly(w.w))) continue;
      const v = valueAfter(a.words, p + L.length);
      if (v === "AMBIGUOUS") ambiguous = true;
      else if (v) {
        return {
          kind: "FOUND",
          value: a.words[v.index]!.w,
          excerpt: a.words.slice(p, v.index + 1).map((w) => w.w).join(" "),
          consumed: 1,
          extras: leftovers([{ seg: a, from: 0, to: v.index + 1 }], [segsA.filter((s) => s !== a)]),
        };
      }
      break;
    }
  }

  const next = rows[i + 1];
  if (next) {
    const segsB = segments(next, split);
    for (const a of segsA) {
      const b = segsB.find((s) => s.side === a.side);
      if (!b) continue;
      for (let k = 1; k < L.length; k++) {
        const p = a.words.length - k;
        if (!eq(a.words, p, L.slice(0, k)) || !a.words.slice(0, p).every((w) => symbolOnly(w.w)) || !eq(b.words, 0, L.slice(k))) continue;
        const v = valueAfter(b.words, L.length - k);
        if (v === "AMBIGUOUS") ambiguous = true;
        else if (v) {
          return {
            kind: "FOUND",
            value: b.words[v.index]!.w,
            excerpt: [...a.words.slice(p), ...b.words.slice(0, v.index + 1)].map((w) => w.w).join(" "),
            consumed: 2,
            extras: leftovers(
              [
                { seg: a, from: 0, to: a.words.length },
                { seg: b, from: 0, to: v.index + 1 },
              ],
              [segsA.filter((s) => s !== a), segsB.filter((s) => s !== b)],
            ),
          };
        }
      }
    }
  }
  return ambiguous ? { kind: "AMBIGUOUS" } : null;
}

/** Título numa linha cujas células ficam nos DOIS lados de columnSplitX (mistura colunas distintas). */
export function rowCrossesColumns(row: Row, split: number): boolean {
  const cells = row.cells.filter((c) => c.words.length > 0);
  return cells.some((c) => c.x < split) && cells.some((c) => c.x >= split);
}

/**
 * Linha "rótulo valor" cujas células do RÓTULO (tudo menos a última palavra, o valor) cruzam
 * columnSplitX. Rótulo à esquerda + valor à direita NÃO é cruzamento: é o layout exigido pela
 * fixture itau-like (rótulo em x=40, valor em x=400) e fica preservado.
 */
export function labelCellsCrossColumns(row: Row, split: number): boolean {
  const cells = row.cells.filter((c) => c.words.length > 0).map((c) => ({ x: c.x, n: c.words.length }));
  const last = cells.at(-1);
  if (last) {
    last.n -= 1; // a última palavra é o valor
    if (last.n === 0) cells.pop();
  }
  return cells.some((c) => c.x < split) && cells.some((c) => c.x >= split);
}
