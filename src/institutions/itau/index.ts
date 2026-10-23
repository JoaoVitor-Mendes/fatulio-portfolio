export * from "./errors.js";
export * from "./schema.js";
export { parseItauInvoice, parseItauInvoiceWithAudit, DEFAULT_ITAU_OPTIONS } from "./parse.js";
export type { ItauParseOptions, ItauParseResult, ItauParseAuditResult } from "./parse.js";
export {
  buildItauAuditReport,
  formatItauAuditSummary,
  parseSerializedItauAuditReport,
  serializeItauAuditReport,
  ItauAuditReportSchema,
  ItauAuditTraceSchema,
} from "./audit.js";
export type { ItauAuditReport, ItauAuditTrace, ItauAuditLine } from "./audit.js";
export { diagnoseItauLayout } from "./diagnose.js";
export type { ConditionDiagnosis, PageDiagnosis, ItauLayoutDiagnosis } from "./diagnose.js";
export { summarizeClassifications } from "./diagnostics.js";
export { buildItauGeometryReport, ItauGeometryReportSchema, serializeItauGeometryReport, parseSerializedItauGeometryReport } from "./geometry.js";
export type { ItauGeometryReport } from "./geometry.js";
