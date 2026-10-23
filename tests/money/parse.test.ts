import { describe, expect, it } from "vitest";
import { MAX_MONEY_INPUT_LENGTH, MoneyParseError, parseBrlToCents, safeParseBrlToCents } from "../../src/money/index.js";

function codeOf(input: string): string | undefined {
  const r = safeParseBrlToCents(input);
  return r.ok ? undefined : r.error.code;
}

// Formatador de referencia (BigInt, sem float).
function format(cents: number): string {
  const neg = cents < 0;
  const s = BigInt(Math.abs(cents)).toString().padStart(3, "0");
  const whole = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}${whole},${s.slice(-2)}`;
}

describe("parseBrlToCents", () => {
  it.each([
    ["50,00", 5000],
    ["1.234,56", 123456],
    ["-20,00", -2000],
    ["+20,00", 2000],
    ["0,05", 5],
    ["1.234.567,89", 123456789],
    ["1234,56", 123456],
    ["R$ 50,00", 5000],
    ["R$50,00", 5000],
    ["-R$ 50,00", -5000],
    ["R$ -50,00", -5000],
    ["  50,00\n", 5000],
    ["0,00", 0],
  ])("converte %s", (input, cents) => {
    expect(parseBrlToCents(input)).toBe(cents);
  });

  it("-0,00 resulta em 0 positivo", () => {
    expect(Object.is(parseBrlToCents("-0,00"), 0)).toBe(true);
  });

  it.each(["50,5", "12.34,56", "1.23,45", "1.2345,67", ".123,45", "1.234.,56", "--5,00", "5,00-", "(5,00)",
    "1e3", "NaN", "Infinity", "50,00,00", "5,0,00", "R$", "R$ -", "-R$ -5,00", "+-5,00", "abc", "5 0,00",
    "\u00a050,00", "５０,００", "50,00\u200b", "٥٠,٠٠", "R$ R$ 5,00", "1.234,56 R$"])("rejeita formato invalido %j", (input) => {
    expect(codeOf(input)).toBe("INVALID_FORMAT");
  });

  it.each(["50", "50,000", "-50", "1.234", "50.00", "1,234.56", "1,234,567.89", "R$ 50"])("rejeita ambiguo %j", (input) => {
    expect(codeOf(input)).toBe("AMBIGUOUS");
  });

  it.each(["", "   ", "\t\n"])("rejeita vazio %j", (input) => {
    expect(codeOf(input)).toBe("EMPTY");
  });

  it("limites", () => {
    expect(parseBrlToCents("90.071.992.547.409,91")).toBe(Number.MAX_SAFE_INTEGER);
    expect(parseBrlToCents("-90.071.992.547.409,91")).toBe(-Number.MAX_SAFE_INTEGER);
    expect(codeOf("90.071.992.547.409,92")).toBe("OUT_OF_RANGE");
    expect(codeOf("-90.071.992.547.409,92")).toBe("OUT_OF_RANGE");
    expect(codeOf("999.999.999.999.999.999,99")).toBe("OUT_OF_RANGE");
  });

  it("entrada nao string e rejeitada", () => {
    expect(codeOf(undefined as unknown as string)).toBe("INVALID_FORMAT");
  });

  it("lanca MoneyParseError com code e sem vazar a entrada", () => {
    const secrets = ["SEGREDO-123,45x", "9.999.999.999.999.999,99", "4321", ""];
    for (const input of secrets) {
      let err: unknown;
      try {
        parseBrlToCents(input);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(MoneyParseError);
      const e = err as MoneyParseError;
      expect(e.code).toBeTypeOf("string");
      expect(e.message).not.toContain(input === "" ? "\u0000" : input);
      expect(e.message).not.toMatch(/\d/);
      const r = safeParseBrlToCents(input);
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain("SEGREDO");
    }
  });

  it("variante segura retorna cents", () => {
    expect(safeParseBrlToCents("1,01")).toEqual({ ok: true, cents: 101 });
  });

  it("round-trip deterministico", () => {
    const samples: number[] = [0, 1, 5, 99, 100, 101, 999, 1000, 99999, 100000, 123456, 100000000, 123456789];
    let x = 12345;
    for (let i = 0; i < 500; i++) {
      x = (x * 1103515245 + 12345) % 2147483648;
      samples.push(x * (1 + (i % 4000)));
    }
    samples.push(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1);
    for (const c of samples) {
      if (!Number.isSafeInteger(c)) continue;
      expect(parseBrlToCents(format(c))).toBe(c);
      expect(parseBrlToCents(format(-c))).toBe(-c || 0);
      expect(parseBrlToCents(`R$ ${format(c)}`)).toBe(c);
    }
  });

  describe("limite de tamanho da entrada", () => {
    it("maximo valido com sinal, R$ e espacos de borda continua passando", () => {
      const input = "  -R$ 90.071.992.547.409,91  ";
      expect(input.length).toBeLessThanOrEqual(MAX_MONEY_INPUT_LENGTH);
      expect(parseBrlToCents(input)).toBe(-Number.MAX_SAFE_INTEGER);
    });

    it("limite exato: 64 caracteres passam pelo filtro, 65 sao rejeitados", () => {
      const at = " ".repeat(MAX_MONEY_INPUT_LENGTH - 4) + "1,00";
      const over = " ".repeat(MAX_MONEY_INPUT_LENGTH - 3) + "1,00";
      expect(at).toHaveLength(MAX_MONEY_INPUT_LENGTH);
      expect(parseBrlToCents(at)).toBe(100);
      expect(over).toHaveLength(MAX_MONEY_INPUT_LENGTH + 1);
      expect(codeOf(over)).toBe("INVALID_FORMAT");
    });

    it("string de 1e6 caracteres e rejeitada rapido com INVALID_FORMAT", () => {
      for (const input of ["9".repeat(1_000_000), " ".repeat(1_000_000), "1." + "000.".repeat(250_000) + ",00"]) {
        const start = performance.now();
        const r = safeParseBrlToCents(input);
        expect(performance.now() - start).toBeLessThan(50);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.code).toBe("INVALID_FORMAT");
      }
    });

    it("mensagem nao ecoa a entrada longa", () => {
      const input = "SEGREDO" + "7".repeat(100) + ",00";
      const r = safeParseBrlToCents(input);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.message).not.toContain("SEGREDO");
        expect(r.error.message).not.toContain("7777");
        expect(r.error.message).not.toMatch(/\d/);
      }
    });
  });
});


