export const ITAU_PARSE_ERROR_CODES = ["UNSUPPORTED_LAYOUT", "INVALID_INPUT", "INVALID_CONFIG", "OUTPUT_INVALID"] as const;
export type ItauParseErrorCode = (typeof ITAU_PARSE_ERROR_CODES)[number];

/** Mensagens fixas: nunca ecoam conteúdo do documento. */
const MESSAGES: Record<ItauParseErrorCode, string> = {
  UNSUPPORTED_LAYOUT: "O layout do documento não é reconhecido por este parser.",
  INVALID_INPUT: "A extração recebida não tem o formato esperado.",
  INVALID_CONFIG: "As opções do parser são inválidas.",
  OUTPUT_INVALID: "O resultado interpretado não passou na validação de contrato.",
};

export interface ItauParseError {
  readonly code: ItauParseErrorCode;
  readonly message: string;
  /** Identificadores internos (constantes) dos rótulos obrigatórios ausentes; nunca texto do documento. */
  readonly missing: readonly string[];
}

export function itauError(code: ItauParseErrorCode, missing: readonly string[] = []): ItauParseError {
  return { code, message: MESSAGES[code], missing };
}