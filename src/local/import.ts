import { extractPdfText, PdfExtractionError, DEFAULT_LIMITS } from "../pdf/index.js";
import { parseItauInvoiceWithAudit, buildItauAuditReport } from "../institutions/itau/index.js";
import { buildParseReport } from "../cli/parse-report.js";
import { LocalError } from "./errors.js";
import { InvoiceLibrary } from "./library.js";

export async function importInvoice(library: InvoiceLibrary, bytes: Uint8Array, password?: string) {
  if (bytes.byteLength > DEFAULT_LIMITS.maxBytes) throw new LocalError("TOO_LARGE");
  if (!bytes.byteLength || (password !== undefined && password.length > 256)) throw new LocalError("INVALID_INPUT");
  const extracted = await extractPdfText(bytes, password === undefined ? {} : { password });
  const parsed = parseItauInvoiceWithAudit(extracted);
  if (!parsed.outcome.ok) throw new LocalError("PARSE_FAILED");
  const report = buildParseReport(extracted, parsed.outcome, { includeText: false });
  const audit = buildItauAuditReport(parsed.audit);
  return library.save(bytes, report, audit);
}
export function publicError(error: unknown): { code: string; message: string; status: number } {
  if (error instanceof PdfExtractionError) return { code: error.code, message: error.message, status: 422 };
  if (error instanceof LocalError) {
    const status = error.code === "UNAUTHORIZED" ? 401 : error.code === "RECOVERY_INVALID" ? 422 : error.code === "LOGIN_LIMIT" ? 429 :
      error.code === "AUTH_CONFIG" ? 503 : error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 :
      error.code === "TOO_LARGE" || error.code === "AUTH_TOO_LARGE" ? 413 : error.code === "BUSY" ? 409 :
      error.code === "CORRUPT_RECORD" || error.code === "STORAGE_ERROR" ? 500 : 422;
    return { code: error.code, message: error.message, status };
  }
  return { code: "INTERNAL_ERROR", message: "Não foi possível concluir a operação local.", status: 500 };
}
