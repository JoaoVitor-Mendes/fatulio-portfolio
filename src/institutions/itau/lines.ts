/** Remontagem de linhas a partir de itens com granularidade instável (palavras, espaços, frases). */

export const MONEY = /^-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/;
export const COLUMN_HEADER = "data estabelecimento valor em r$";
export const isExplicitPaymentDescription = (description: string): boolean =>
  ["pagamento", "pagamento efetuado", "pagamento exemplo"].includes(fold(description));

export interface InputItem {
  text: string;
  x: number;
  y: number;
}
export interface Cell {
  x: number;
  y: number;
  words: string[];
  /** Tokens anteriores ao reparo restrito; preservados na auditoria. */
  originalWords?: string[];
}
export interface Row {
  y: number;
  cells: Cell[];
}
export interface ColumnRows {
  LEFT: Row[];
  RIGHT: Row[];
}

export interface MoneyColumnBounds {
  leftAmountX: number;
  rightDateX: number;
}

/** Gutter por âncoras DATA/VALOR e valores isolados; nunca pela metade da página. */
export function resolveBlockSplit(items: readonly InputItem[], yTolerance: number, fallback: number): number {
  const dates = items.filter(i => fold(readItemWords(i.text).join(" ")) === "data" || fold(readItemWords(i.text).join(" ")) === COLUMN_HEADER)
    .map(i => i.x).sort((a, b) => a - b);
  const anchors = dates.filter((x, i) => i === 0 || x - dates[i - 1]! > 3);
  if (anchors.length !== 2) return fallback;
  const [left, right] = anchors as [number, number];
  const amounts = items.filter(i => fold(readItemWords(i.text).join(" ")) === "valor em r$" && i.x > left && i.x < right &&
    items.some(d => Math.abs(d.x - left) <= 3 && Math.abs(d.y - i.y) <= yTolerance));
  if (amounts.length === 0) return fallback;
  const amountX = Math.max(...amounts.map(i => i.x));
  const values = items.filter(i => MONEY.test(readItemWords(i.text).join(" ")) && i.x >= amountX && i.x < right);
  const lastLeft = Math.max(amountX, ...values.map(i => i.x));
  return (lastLeft + right) / 2;
}

/** Campo monetário comprovado por cabeçalhos fragmentados, sem aumentar tolerâncias. */
export function resolveMoneyColumnBounds(
  items: readonly InputItem[], yTolerance: number, splitX: number,
  previous: MoneyColumnBounds | null = null,
): MoneyColumnBounds | null {
  const headers = (left: boolean) => buildRows(items.filter(item => (item.x < splitX) === left), yTolerance)
    .flatMap(row => {
      if (fold(cellsText(row.cells)) !== COLUMN_HEADER || row.cells.length < 3) return [];
      const first = row.cells[0]!;
      const description = row.cells.find(cell => fold(cell.words.join(" ")) === "estabelecimento");
      const amount = row.cells.find(cell => fold(cell.words[0] ?? "") === "valor");
      if (fold(first.words.join(" ")) !== "data" || !description || !amount ||
          !(first.x < description.x && description.x < amount.x)) return [];
      return [{ dateX: first.x, amountX: amount.x }];
    });
  const left = headers(true);
  const right = headers(false);
  const leftXs = new Set(left.map(header => header.amountX));
  const rightXs = new Set(right.map(header => header.dateX));
  if (leftXs.size !== 1 || rightXs.size > 1) return null;
  const leftAmountX = left[0]!.amountX;
  const rightDateX = right[0]?.dateX ?? previous?.rightDateX;
  if (rightDateX === undefined || !(leftAmountX < splitX && splitX < rightDateX)) return null;
  return { leftAmountX, rightDateX };
}

/** Distância máxima, em pontos, entre fragmentos e o limite para reuni-los na mesma linha. */
export const DEFAULT_SPLIT_X_TOLERANCE = 8;

/**
 * Agrupa itens por ordenada (tolerância `yTolerance`, ancorada no primeiro item da linha) e ordena
 * por x. Espaços (inclusive NBSP) são normalizados; itens só de espaço são descartados.
 * Linhas saem de cima para baixo (y decrescente, origem PDF no canto inferior esquerdo).
 */
export function buildRows(items: readonly InputItem[], yTolerance: number): Row[] {
  const prepared = items
    .map((it, idx) => ({ x: it.x, y: it.y, idx, originalWords: it.text.split(/\s+/).filter(Boolean), words: readItemWords(it.text) }))
    .filter((it) => it.words.length > 0);
  prepared.sort((a, b) => b.y - a.y || a.idx - b.idx);
  const groups: Array<{ y: number; items: typeof prepared }> = [];
  for (const it of prepared) {
    const last = groups.at(-1);
    if (last && last.y - it.y <= yTolerance) last.items.push(it);
    else groups.push({ y: it.y, items: [it] });
  }

  return groups.map((g) => ({
    y: g.y,
    cells: g.items.sort((a, b) => a.x - b.x || a.idx - b.idx).map((i) => ({ x: i.x, y: i.y, words: i.words,
      ...(i.words.join(" ") !== i.originalWords.join(" ") ? { originalWords: i.originalWords } : {}) })),
  }));
}

/**
 * Reconstroi cada coluna, reunindo fragmentos próximos que cruzam o limite configurado.
 * Itens exatamente no limite permanecem na coluna determinada por `columnSplitX`.
 */
export function buildColumnRows(
  items: readonly InputItem[],
  yTolerance: number,
  columnSplitX: number,
  splitXTolerance = DEFAULT_SPLIT_X_TOLERANCE,
  moneyColumnBounds: MoneyColumnBounds | null = null,
): ColumnRows {
  if (!Number.isFinite(yTolerance) || yTolerance < 0) {
    throw new RangeError("yTolerance must be a finite non-negative number");
  }
  if (!Number.isFinite(columnSplitX)) {
    throw new RangeError("columnSplitX must be a finite number");
  }
  if (!Number.isFinite(splitXTolerance) || splitXTolerance < 0) {
    throw new RangeError("splitXTolerance must be a finite non-negative number");
  }

  if (moneyColumnBounds && (!Number.isFinite(moneyColumnBounds.leftAmountX) || !Number.isFinite(moneyColumnBounds.rightDateX) ||
      !(moneyColumnBounds.leftAmountX < columnSplitX && columnSplitX < moneyColumnBounds.rightDateX))) {
    throw new RangeError("moneyColumnBounds must describe a valid column interval");
  }
  const belongsLeft = (item: InputItem) => item.x < columnSplitX ||
    (moneyColumnBounds !== null && item.x >= moneyColumnBounds.leftAmountX && item.x < moneyColumnBounds.rightDateX &&
      readItemWords(item.text).length === 1 && MONEY.test(readItemWords(item.text)[0] ?? ""));
  const leftRows = buildRows(items.filter(belongsLeft), yTolerance);
  const rightRows = buildRows(items.filter(item => !belongsLeft(item)), yTolerance);
  const consumedRightRows = new Set<number>();

  // Um split fixo pode deixar o valor da LEFT antes da data da compra RIGHT.
  // Só reúna se a RIGHT já contém sua própria compra completa e há correspondência
  // exclusiva nos dois sentidos. A posição do valor deve ficar entre as duas compras.
  const date = /^\d{2}\/\d{2}$/;
  const nationalShape = (words: string[], withAmount: boolean): boolean => {
    if (!date.test(words[0] ?? "")) return false;
    const body = words.slice(1);
    if (withAmount && !MONEY.test(body.pop() ?? "")) return false;
    if (date.test(body.at(-1) ?? "")) body.pop(); // parcela opcional
    return body.length > 0 && body.every((word) => !MONEY.test(word) && !date.test(word));
  };
  const proposals: Array<{ left: Row; right: Row; amount: Cell }> = [];
  const candidateLeftRows = new Set<Row>();
  const candidateRightRows = new Set<Row>();
  const incompletePayments = new Set(leftRows.filter(row => {
    const words = row.cells.flatMap(cell => cell.words);
    return date.test(words[0] ?? "") && isExplicitPaymentDescription(words.slice(1).join(" "));
  }));
  for (const right of rightRows) {
    const amount = right.cells[0];
    const next = right.cells[1];
    if (!amount || !next || amount.words.length !== 1 || !MONEY.test(amount.words[0]!)) continue;
    if (amount.x <= columnSplitX || amount.x >= next.x || !nationalShape(right.cells.slice(1).flatMap((cell) => cell.words), true)) continue;
    for (const left of leftRows) {
      if (incompletePayments.has(left)) continue;
      if (!nationalShape(left.cells.flatMap((cell) => cell.words), false)) continue;
      if (left.cells.some((cell) => cell.x >= amount.x)) continue;
      const ys = [...left.cells, ...right.cells].map((cell) => cell.y);
      if (Math.max(...ys) - Math.min(...ys) > yTolerance) continue;
      proposals.push({ left, right, amount });
      // Mesmo uma proposta ambígua não pode ser resolvida pelo fallback geométrico.
      candidateLeftRows.add(left);
      candidateRightRows.add(right);
    }
  }
  for (const proposal of proposals) {
    if (proposals.filter((p) => p.left === proposal.left).length !== 1 ||
        proposals.filter((p) => p.right === proposal.right).length !== 1) continue;
    proposal.left.cells.push(proposal.amount);
    proposal.right.cells = proposal.right.cells.slice(1);
  }

  for (const leftRow of leftRows) {
    if (candidateLeftRows.has(leftRow) || incompletePayments.has(leftRow)) continue;
    const leftEdge = Math.max(...leftRow.cells.map((cell) => cell.x));
    if (columnSplitX - leftEdge > splitXTolerance) continue;

    let matchIndex = -1;
    let closestYDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < rightRows.length; index++) {
      if (consumedRightRows.has(index)) continue;
      const rightRow = rightRows[index]!;
      if (candidateRightRows.has(rightRow)) continue;
      const rightEdge = Math.min(...rightRow.cells.map((cell) => cell.x));
      // A component exactly on the configured split remains in its original column.
      if (rightEdge <= columnSplitX || rightEdge - columnSplitX > splitXTolerance) continue;

      const yDistance = Math.abs(leftRow.y - rightRow.y);
      if (yDistance <= yTolerance && yDistance < closestYDistance) {
        matchIndex = index;
        closestYDistance = yDistance;
      }
    }

    if (matchIndex >= 0) {
      const rightRow = rightRows[matchIndex]!;
      const crossingCells = rightRow.cells.filter((cell) =>
        cell.x > columnSplitX && cell.x - columnSplitX <= splitXTolerance);
      if (crossingCells.length === 0) continue;
      const crossing = new Set(crossingCells);
      leftRow.cells = [...leftRow.cells, ...crossingCells].sort((a, b) => a.x - b.x);
      rightRow.cells = rightRow.cells.filter((cell) => !crossing.has(cell));
      if (rightRow.cells.length === 0) consumedRightRows.add(matchIndex);
    }
  }

  return {
    LEFT: leftRows,
    RIGHT: rightRows.filter((_, index) => !consumedRightRows.has(index)),
  };
}

export const cellsText = (cells: readonly Cell[]): string => cells.flatMap((c) => c.words).join(" ");
export const originalCellsText = (cells: readonly Cell[]): string => cells.flatMap(c => c.originalWords ?? c.words).join(" ");

const SPACED_HEADINGS = [
  "Resumo da fatura em R$", "Pagamentos efetuados", "Lançamentos: compras e saques",
  "Lançamentos internacionais", "Compras parceladas - próximas faturas", "Limites de crédito",
  "Encargos cobrados nesta fatura", "DATA ESTABELECIMENTO VALOR EM R$",
  "DATA", "ESTABELECIMENTO", "VALOR EM R$",
];
/** Só repara o item inteiro; não atravessa células nem altera descrições. */
export function readItemWords(text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 2) return words;
  const compact = fold(text).replace(/\s/g, "");
  const heading = SPACED_HEADINGS.find(value => fold(value).replace(/\s/g, "") === compact);
  if (heading) return fold(text) === fold(heading) ? words : heading.split(" ");
  const number = text.replace(/\s/g, "");
  if (/^\d{2}\/\d{2}(?:\/\d{4})?$/.test(number)) return [number];
  const integerPart = text.trim().split(",")[0] ?? "";
  // Sem separador de milhar, dois grupos inteiros também podem ser dois campos.
  if (/\s/.test(integerPart) && !integerPart.includes(".")) return words;
  if (MONEY.test(number) && words.filter(word => MONEY.test(word)).length < 2 &&
      /^-?[\d.\s]+,\s*\d\s*\d$/.test(text.trim())) return [number];
  return words;
}

/**
 * Minúsculas, sem acentos e com espaços colapsados; só para comparar rótulos. Normaliza Unicode de
 * forma genérica: NFKC (":" de largura total, NBSP e espaços especiais), remoção de caracteres
 * invisíveis (hífen suave, largura zero, BOM) e travessões/hífens Unicode para "-".
 */
export const fold = (s: string): string =>
  s
    .normalize("NFKC")
    .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/gu, "")
    .replace(/\p{Pd}/gu, "-")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
