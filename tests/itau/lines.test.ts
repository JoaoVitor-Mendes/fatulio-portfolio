import { describe, expect, it } from "vitest";
import { buildColumnRows, cellsText } from "../../src/institutions/itau/lines.js";

describe("reconstrução geométrica de linhas", () => {
  it("usa âncoras nacionais exclusivas sem exigir descrição encostada no split", () => {
    const input = [
      { text: "03/02", x: 133, y: 600 },
      { text: "LOJA LEFT 02/05", x: 165, y: 599.5 },
      { text: "20,00", x: 310, y: 599 },
      { text: "04/02 LOJA RIGHT 30,00", x: 351, y: 600 },
    ];
    const rows = buildColumnRows(input, 2, 297.5);
    expect(cellsText(rows.LEFT[0]!.cells)).toBe("03/02 LOJA LEFT 02/05 20,00");
    expect(cellsText(rows.RIGHT[0]!.cells)).toBe("04/02 LOJA RIGHT 30,00");
    expect(rows.LEFT[0]!.cells.at(-1)).toMatchObject({ x: 310, y: 599 });
    const reversed = buildColumnRows([...input].reverse(), 2, 297.5);
    expect(reversed).toEqual(rows);
  });

  it("não aplica a junção por proximidade novamente às compras já associadas por âncoras", () => {
    const rows = buildColumnRows([
      { text: "03/02 LOJA LEFT", x: 133, y: 600 },
      { text: "20,00", x: 298, y: 600 },
      { text: "04/02 LOJA RIGHT 30,00", x: 300, y: 600 },
    ], 2, 297.5);
    expect(cellsText(rows.LEFT[0]!.cells)).toBe("03/02 LOJA LEFT 20,00");
    expect(cellsText(rows.RIGHT[0]!.cells)).toBe("04/02 LOJA RIGHT 30,00");
  });

  it.each([
    { name: "sem âncora RIGHT", right: "INFORMATIVO", amountY: 600, left: "03/02 LOJA LEFT" },
    { name: "RIGHT incompleta", right: "04/02 LOJA RIGHT", amountY: 600, left: "03/02 LOJA LEFT" },
    { name: "LEFT já tem valor", right: "04/02 LOJA RIGHT 30,00", amountY: 600, left: "03/02 LOJA LEFT 10,00" },
    { name: "LEFT sem descrição", right: "04/02 LOJA RIGHT 30,00", amountY: 600, left: "03/02" },
    { name: "y fora da tolerância", right: "04/02 LOJA RIGHT 30,00", amountY: 597.9, left: "03/02 LOJA LEFT" },
    { name: "múltiplos valores RIGHT", right: "04/02 LOJA RIGHT 40,00 30,00", amountY: 600, left: "03/02 LOJA LEFT" },
  ])("não move valor com $name", ({ right, amountY, left }) => {
    const rows = buildColumnRows([
      { text: left, x: 133, y: 600 },
      { text: "20,00", x: 310, y: amountY },
      { text: right, x: 351, y: 600 },
    ], 2, 297.5);
    expect(cellsText(rows.LEFT[0]!.cells)).toBe(left);
    expect(rows.RIGHT.flatMap((row) => row.cells).some((cell) => cell.x === 310)).toBe(true);
    expect([...rows.LEFT, ...rows.RIGHT].flatMap((row) => row.cells)).toHaveLength(3);
  });

  it("não escolhe entre duas compras LEFT candidatas ao mesmo valor", () => {
    const rows = buildColumnRows([
      { text: "03/02 LEFT A", x: 133, y: 602 },
      { text: "04/02 LEFT B", x: 133, y: 598 },
      { text: "20,00", x: 310, y: 600 },
      { text: "05/02 RIGHT 30,00", x: 351, y: 600 },
    ], 2, 297.5);
    expect(rows.LEFT.map((row) => cellsText(row.cells))).toEqual(["03/02 LEFT A", "04/02 LEFT B"]);
    expect(cellsText(rows.RIGHT[0]!.cells)).toBe("20,00 05/02 RIGHT 30,00");
  });

  it("não resolve ambiguidade pelo fallback mesmo quando as candidatas estão perto do split", () => {
    const rows = buildColumnRows([
      { text: "03/02 LEFT A", x: 290, y: 602 },
      { text: "04/02 LEFT B", x: 290, y: 598 },
      { text: "20,00", x: 300, y: 600 },
      { text: "05/02 RIGHT 30,00", x: 351, y: 600 },
    ], 2, 297.5);
    expect(rows.LEFT.map((row) => cellsText(row.cells))).toEqual(["03/02 LEFT A", "04/02 LEFT B"]);
    expect(cellsText(rows.RIGHT[0]!.cells)).toBe("20,00 05/02 RIGHT 30,00");
    expect([...rows.LEFT, ...rows.RIGHT].flatMap((row) => row.cells)).toHaveLength(4);
  });

  it("não escolhe entre dois valores candidatos nem associa item exatamente no split", () => {
    const input = [
      { text: "03/02 LEFT", x: 133, y: 600 },
      { text: "20,00", x: 310, y: 600 },
      { text: "21,00", x: 315, y: 600 },
      { text: "04/02 RIGHT 30,00", x: 351, y: 600 },
    ];
    expect(cellsText(buildColumnRows(input, 2, 297.5).LEFT[0]!.cells)).toBe("03/02 LEFT");
    input.splice(2, 1);
    input[1]!.x = 297.5;
    expect(cellsText(buildColumnRows(input, 2, 297.5).LEFT[0]!.cells)).toBe("03/02 LEFT");
  });

  it("reúne componentes próximos que cruzam o limite de coluna", () => {
    const rows = buildColumnRows([
      { text: "DESCRIÇÃO", x: 290, y: 600 },
      { text: "VALOR", x: 300, y: 600 },
    ], 2, 297.5);

    expect(rows.LEFT).toHaveLength(1);
    expect(rows.RIGHT).toHaveLength(0);
    expect(cellsText(rows.LEFT[0]!.cells)).toBe("DESCRIÇÃO VALOR");
    expect(rows.LEFT[0]!.cells).toHaveLength(2);
    expect(rows.LEFT[0]!.cells.map(({ x, y }) => [x, y])).toEqual([[290, 600], [300, 600]]);
  });

  it("mantém linhas independentes das colunas separadas quando compartilham y", () => {
    const rows = buildColumnRows([
      { text: "ESQUERDA", x: 133, y: 600 },
      { text: "DIREITA", x: 351, y: 600 },
    ], 2, 297.5, 8);

    expect(rows.LEFT).toHaveLength(1);
    expect(rows.RIGHT).toHaveLength(1);
    expect(cellsText(rows.LEFT[0]!.cells)).toBe("ESQUERDA");
    expect(cellsText(rows.RIGHT[0]!.cells)).toBe("DIREITA");
  });

  it("reúne só fragmentos próximos ao limite e preserva o conteúdo independente da outra coluna", () => {
    const rows = buildColumnRows([
      { text: "DESCRIÇÃO ESQUERDA", x: 290, y: 600 },
      { text: "65,00", x: 300, y: 600 },
      { text: "04/02 COMPRA DIREITA 30,00", x: 351, y: 600 },
    ], 2, 297.5, 8);

    expect(rows.LEFT).toHaveLength(1);
    expect(rows.RIGHT).toHaveLength(1);
    expect(cellsText(rows.LEFT[0]!.cells)).toBe("DESCRIÇÃO ESQUERDA 65,00");
    expect(cellsText(rows.RIGHT[0]!.cells)).toBe("04/02 COMPRA DIREITA 30,00");
  });

  it("reúne fragmentos dentro da tolerância y e mantém separados os que ultrapassam o limite", () => {
    const within = buildColumnRows([
      { text: "03/02 LOJA", x: 290, y: 600 },
      { text: "10,00", x: 300, y: 598.5 },
    ], 2, 297.5, 8);
    expect(within.LEFT).toHaveLength(1);
    expect(within.RIGHT).toHaveLength(0);
    expect(within.LEFT[0]!.cells).toHaveLength(2);

    const outside = buildColumnRows([
      { text: "03/02 LOJA", x: 290, y: 600 },
      { text: "10,00", x: 300, y: 597.9 },
    ], 2, 297.5, 8);
    expect(outside.LEFT).toHaveLength(1);
    expect(outside.RIGHT).toHaveLength(1);
    expect(outside.LEFT[0]!.cells.length + outside.RIGHT[0]!.cells.length).toBe(2);
  });

  it("permite configurar a tolerância de junção sem usar coordenadas absolutas", () => {
    const items = [
      { text: "A", x: 290, y: 600 },
      { text: "B", x: 300, y: 600 },
    ];

    const narrow = buildColumnRows(items, 2, 297.5, 4);
    const wide = buildColumnRows(items, 2, 297.5, 8);

    expect(narrow.LEFT).toHaveLength(1);
    expect(narrow.RIGHT).toHaveLength(1);
    expect(wide.LEFT).toHaveLength(1);
    expect(wide.RIGHT).toHaveLength(0);
    expect(wide.LEFT[0]!.cells).toHaveLength(2);
  });

  it("rejeita tolerância de junção negativa ou não finita", () => {
    const item = [{ text: "A", x: 290, y: 600 }];

    expect(() => buildColumnRows(item, 2, 297.5, -1)).toThrow(RangeError);
    expect(() => buildColumnRows(item, 2, 297.5, Number.NaN)).toThrow(RangeError);
    expect(() => buildColumnRows(item, -1, 297.5, 8)).toThrow(RangeError);
    expect(() => buildColumnRows(item, Number.POSITIVE_INFINITY, 297.5, 8)).toThrow(RangeError);
  });
});
