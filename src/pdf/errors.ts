export const PDF_ERROR_CODES = [
  "PASSWORD_REQUIRED",
  "PASSWORD_INCORRECT",
  "CORRUPT_DOCUMENT",
  "NO_TEXT_LAYER",
  "LIMIT_EXCEEDED",
  "INVALID_CONFIG",
] as const;
export type PdfErrorCode = (typeof PDF_ERROR_CODES)[number];

/** Mensagens fixas: nunca incluem senha, caminho, nem conteúdo do documento. */
const MESSAGES: Record<PdfErrorCode, string> = {
  PASSWORD_REQUIRED: "O PDF é protegido e exige senha.",
  PASSWORD_INCORRECT: "A senha informada não abre o PDF.",
  CORRUPT_DOCUMENT: "O documento não é um PDF válido ou está corrompido.",
  NO_TEXT_LAYER: "O PDF não possui camada textual utilizável.",
  LIMIT_EXCEEDED: "Um limite configurado de processamento foi excedido.",
  INVALID_CONFIG: "Os limites configurados são inválidos: use inteiros positivos.",
};

export type PdfLimitKind = "bytes" | "pages" | "timeout";

export class PdfExtractionError extends Error {
  readonly code: PdfErrorCode;
  /** Somente para LIMIT_EXCEEDED: qual limite foi excedido. */
  readonly limit: PdfLimitKind | undefined;

  constructor(code: PdfErrorCode, limit?: PdfLimitKind) {
    // Nunca recebe nem preserva o erro original (sem `cause`): evita vazar dados sensíveis.
    super(limit ? `${MESSAGES[code]} (${limit})` : MESSAGES[code]);
    this.name = "PdfExtractionError";
    this.code = code;
    this.limit = limit;
  }
}