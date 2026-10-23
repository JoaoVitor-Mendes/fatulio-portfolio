export type MoneyParseErrorCode = "EMPTY" | "INVALID_FORMAT" | "AMBIGUOUS" | "OUT_OF_RANGE";

const MESSAGES: Record<MoneyParseErrorCode, string> = {
  EMPTY: "Valor monetario vazio.",
  INVALID_FORMAT: "Valor monetario em formato invalido.",
  AMBIGUOUS: "Valor monetario ambiguo; esperado formato brasileiro com duas casas decimais.",
  OUT_OF_RANGE: "Valor monetario fora do intervalo seguro.",
};

/** Erro com mensagem fixa: nunca ecoa a entrada (pode conter dado financeiro). */
export class MoneyParseError extends Error {
  readonly code: MoneyParseErrorCode;

  constructor(code: MoneyParseErrorCode) {
    super(MESSAGES[code]);
    this.name = "MoneyParseError";
    this.code = code;
  }
}

export type MoneyParseResult =
  | { readonly ok: true; readonly cents: number }
  | { readonly ok: false; readonly error: MoneyParseError };

const MAX_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

/** Tamanho maximo da entrada bruta (o maior valor valido tem ~25 caracteres). */
export const MAX_MONEY_INPUT_LENGTH = 64;

// Sinal unico (antes ou depois de "R$"), "R$" opcional, milhar exato com ponto, 2 casas.
const BRL = /^([+-]?)(?:R\$ *)?([+-]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})$/;
const AMBIGUOUS_NO_COMMA = /^[+-]?(?:R\$ *)?[+-]?\d[\d.]*$/;
const AMBIGUOUS_US = /^[+-]?(?:R\$ *)?[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;

function classify(input: string): number {
  // Rejeita cedo, antes de trim/regex/BigInt, para limitar custo com entradas gigantes.
  // INVALID_FORMAT: o texto nao e um valor plausivel (OUT_OF_RANGE e so para magnitude).
  if (input.length > MAX_MONEY_INPUT_LENGTH) throw new MoneyParseError("INVALID_FORMAT");
  const text = input.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  if (text === "") throw new MoneyParseError("EMPTY");
  const m = BRL.exec(text);
  if (!m) {
    if (AMBIGUOUS_NO_COMMA.test(text) || AMBIGUOUS_US.test(text)) {
      throw new MoneyParseError("AMBIGUOUS");
    }
    throw new MoneyParseError("INVALID_FORMAT");
  }
  const [, s1, s2, whole, frac] = m as unknown as [string, string, string, string, string];
  if (s1 !== "" && s2 !== "") throw new MoneyParseError("INVALID_FORMAT");
  const abs = BigInt(whole.replaceAll(".", "") + frac);
  if (abs > MAX_CENTS) throw new MoneyParseError("OUT_OF_RANGE");
  const n = Number(abs); // inteiro seguro, sem arredondamento
  // Zero e aceito aqui; sua rejeicao como transacao e do schema (ADR-003).
  return n === 0 || (s1 + s2) !== "-" ? n : -n;
}

/** Converte valor BRL ("1.234,56") em centavos inteiros. Lanca MoneyParseError. */
export function parseBrlToCents(input: string): number {
  if (typeof input !== "string") throw new MoneyParseError("INVALID_FORMAT");
  return classify(input);
}

/** Variante sem excecao para erros de parsing. */
export function safeParseBrlToCents(input: string): MoneyParseResult {
  try {
    return { ok: true, cents: parseBrlToCents(input) };
  } catch (e) {
    if (e instanceof MoneyParseError) return { ok: false, error: e };
    throw e;
  }
}

