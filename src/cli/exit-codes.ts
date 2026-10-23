import type { PdfErrorCode } from "../pdf/index.js";

export const EXIT = {
  OK: 0,
  /** Falha inesperada e interna (sem detalhes). */
  INTERNAL: 1,
  INVALID_INPUT: 2,
  EXTRACTION_FAILED: 3,
  OUTPUT_REFUSED: 4,
} as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** Todo PdfExtractionError.code é uma falha de extração (3); o mapa é exaustivo por tipo. */
const EXTRACTION_EXIT: Record<PdfErrorCode, ExitCode> = {
  PASSWORD_REQUIRED: EXIT.EXTRACTION_FAILED,
  PASSWORD_INCORRECT: EXIT.EXTRACTION_FAILED,
  CORRUPT_DOCUMENT: EXIT.EXTRACTION_FAILED,
  NO_TEXT_LAYER: EXIT.EXTRACTION_FAILED,
  LIMIT_EXCEEDED: EXIT.EXTRACTION_FAILED,
  INVALID_CONFIG: EXIT.EXTRACTION_FAILED,
};

export function exitCodeForPdfError(code: PdfErrorCode): ExitCode {
  return EXTRACTION_EXIT[code];
}
