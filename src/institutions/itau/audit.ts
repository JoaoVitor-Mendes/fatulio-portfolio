import { z } from "zod";
import { ColumnSchema, SectionSchema } from "./schema.js";

export const ItauAuditClassificationSchema = z.enum([
  "TRANSACTION",
  "PENDING",
  "FUTURE_PROJECTION",
  "IGNORED_BY_RULE",
]);
export type ItauAuditClassification = z.infer<typeof ItauAuditClassificationSchema>;

export const ItauAuditLineSchema = z.strictObject({
  sourceId: z.string().regex(/^p\d+-(LEFT|RIGHT|FULL)-l\d+$/),
  page: z.number().int().positive(),
  lineNumber: z.number().int().positive(),
  column: ColumnSchema,
  section: SectionSchema,
  text: z.string().min(1),
  position: z.strictObject({
    xMin: z.number().finite(),
    xMax: z.number().finite(),
    y: z.number().finite(),
  }),
  classification: ItauAuditClassificationSchema,
  reasonCode: z.string().min(1),
  logicalRecordId: z.string().min(1),
  possibleDuplicateOf: z.string().nullable(),
  unrecognizedPurchaseCandidate: z.boolean(),
});
export type ItauAuditLine = z.infer<typeof ItauAuditLineSchema>;

export const ItauAuditOriginSchema = ItauAuditLineSchema.omit({
  possibleDuplicateOf: true,
  unrecognizedPurchaseCandidate: true,
}).extend({
  classification: ItauAuditClassificationSchema.nullable(),
  reasonCode: z.string().nullable(),
  logicalRecordId: z.string().nullable(),
});
export type ItauAuditOrigin = z.infer<typeof ItauAuditOriginSchema>;

export const ItauAuditTraceSchema = z.strictObject({ lines: z.array(ItauAuditOriginSchema) });
export type ItauAuditTrace = z.infer<typeof ItauAuditTraceSchema>;

const ItauAuditGroupSchema = z.strictObject({
  page: z.number().int().positive(),
  column: ColumnSchema,
  section: SectionSchema,
  physicalLines: z.number().int().nonnegative(),
  logicalRecords: z.number().int().nonnegative(),
  transactions: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  futureProjections: z.number().int().nonnegative(),
  ignored: z.number().int().nonnegative(),
  possibleDuplicates: z.number().int().nonnegative(),
  unrecognizedPurchaseCandidates: z.number().int().nonnegative(),
});

export const ItauAuditReportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal("itau-local-audit"),
  sensitive: z.literal(true),
  totals: z.strictObject({
    physicalLines: z.number().int().nonnegative(),
    logicalRecords: z.number().int().nonnegative(),
    transactions: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    futureProjections: z.number().int().nonnegative(),
    ignored: z.number().int().nonnegative(),
    possibleDuplicates: z.number().int().nonnegative(),
    unrecognizedPurchaseCandidates: z.number().int().nonnegative(),
  }),
  groups: z.array(ItauAuditGroupSchema),
  lines: z.array(ItauAuditLineSchema),
}).superRefine((report, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (report.totals.physicalLines !== report.lines.length) issue("totais de linhas físicas divergem das origens");
  const sourceIds = new Set<string>();
  const logicalIds = new Set<string>();
  const priorByText = new Map<string, string>();
  const groupTotals = new Map<string, {
    physicalLines: number;
    logicalRecords: number;
    transactions: number;
    pending: number;
    futureProjections: number;
    ignored: number;
    possibleDuplicates: number;
    unrecognizedPurchaseCandidates: number;
  }>();
  for (const group of report.groups) {
    const key = `${group.page}|${group.column}|${group.section}`;
    if (groupTotals.has(key)) issue("grupo de página, coluna e seção duplicado");
    groupTotals.set(key, {
      physicalLines: group.physicalLines,
      logicalRecords: group.logicalRecords,
      transactions: group.transactions,
      pending: group.pending,
      futureProjections: group.futureProjections,
      ignored: group.ignored,
      possibleDuplicates: group.possibleDuplicates,
      unrecognizedPurchaseCandidates: group.unrecognizedPurchaseCandidates,
    });
  }
  for (const line of report.lines) {
    if (sourceIds.has(line.sourceId)) issue("sourceId duplicado");
    sourceIds.add(line.sourceId);
    if (logicalIds.has(line.logicalRecordId)) issue("logicalRecordId duplicado");
    logicalIds.add(line.logicalRecordId);
    const eligible = line.section === "PURCHASES" && line.classification === "TRANSACTION";
    const key = duplicateKey(line.text);
    const expectedDuplicate = eligible ? priorByText.get(key) ?? null : null;
    if (line.possibleDuplicateOf !== expectedDuplicate) issue("indicador de duplicidade não corresponde ao texto exato");
    if (eligible && expectedDuplicate === null) priorByText.set(key, line.sourceId);
    const group = groupTotals.get(`${line.page}|${line.column}|${line.section}`);
    if (group === undefined) {
      issue("linha sem grupo");
      continue;
    }
    const field = ({
      TRANSACTION: "transactions",
      PENDING: "pending",
      FUTURE_PROJECTION: "futureProjections",
      IGNORED_BY_RULE: "ignored",
    } as const)[line.classification];
    if (line.unrecognizedPurchaseCandidate !== (line.section === "PURCHASES" && line.classification === "PENDING")) {
      issue("indicador de lançamento não reconhecido inconsistente");
    }
    if (field === "transactions") group.transactions--;
    else if (field === "pending") group.pending--;
    else if (field === "futureProjections") group.futureProjections--;
    else group.ignored--;
    group.physicalLines--;
    group.logicalRecords--;
    if (line.possibleDuplicateOf !== null) group.possibleDuplicates--;
    if (line.unrecognizedPurchaseCandidate) group.unrecognizedPurchaseCandidates--;
  }
  if ([...groupTotals.values()].some((group) => Object.values(group).some((value) => value !== 0))) {
    issue("contagens por página, coluna e seção divergem das linhas");
  }
  const classes = {
    transactions: report.lines.filter((line) => line.classification === "TRANSACTION").length,
    pending: report.lines.filter((line) => line.classification === "PENDING").length,
    futureProjections: report.lines.filter((line) => line.classification === "FUTURE_PROJECTION").length,
    ignored: report.lines.filter((line) => line.classification === "IGNORED_BY_RULE").length,
    possibleDuplicates: report.lines.filter((line) => line.possibleDuplicateOf !== null).length,
    unrecognizedPurchaseCandidates: report.lines.filter((line) => line.unrecognizedPurchaseCandidate).length,
  };
  for (const [key, count] of Object.entries(classes)) {
    if (report.totals[key as keyof typeof classes] !== count) issue(`total ${key} diverge das linhas`);
  }
});
export type ItauAuditReport = z.infer<typeof ItauAuditReportSchema>;

function duplicateKey(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

export function buildItauAuditReport(trace: ItauAuditTrace): ItauAuditReport {
  const parsedTrace = ItauAuditTraceSchema.parse(trace);
  const firstSourceByText = new Map<string, string>();
  const lines: ItauAuditLine[] = parsedTrace.lines.map((origin) => {
    if (origin.classification === null || origin.reasonCode === null || origin.logicalRecordId === null) {
      throw new Error("Origem sem classificação final não pode ser incluída na auditoria");
    }
    const eligibleForDuplicateCheck = origin.section === "PURCHASES" && origin.classification === "TRANSACTION";
    const key = eligibleForDuplicateCheck ? duplicateKey(origin.text) : null;
    const first = key === null ? undefined : firstSourceByText.get(key);
    if (key !== null && first === undefined) firstSourceByText.set(key, origin.sourceId);
    return ItauAuditLineSchema.parse({
      ...origin,
      possibleDuplicateOf: first ?? null,
      unrecognizedPurchaseCandidate: origin.section === "PURCHASES" && origin.classification === "PENDING",
    });
  });

  const zero = () => ({
    physicalLines: 0,
    logicalRecords: 0,
    transactions: 0,
    pending: 0,
    futureProjections: 0,
    ignored: 0,
    possibleDuplicates: 0,
    unrecognizedPurchaseCandidates: 0,
  });
  const totals = zero();
  const groups = new Map<string, ReturnType<typeof zero> & { page: number; column: ItauAuditLine["column"]; section: ItauAuditLine["section"] }>();
  for (const line of lines) {
    totals.physicalLines += 1;
    totals.logicalRecords += 1;
    const key = `${line.page}|${line.column}|${line.section}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { page: line.page, column: line.column, section: line.section, ...zero() };
      groups.set(key, group);
    }
    group.physicalLines += 1;
    group.logicalRecords += 1;
    switch (line.classification) {
      case "TRANSACTION": totals.transactions += 1; group.transactions += 1; break;
      case "PENDING": totals.pending += 1; group.pending += 1; break;
      case "FUTURE_PROJECTION": totals.futureProjections += 1; group.futureProjections += 1; break;
      case "IGNORED_BY_RULE": totals.ignored += 1; group.ignored += 1; break;
    }
    if (line.possibleDuplicateOf !== null) {
      totals.possibleDuplicates += 1;
      group.possibleDuplicates += 1;
    }
    if (line.unrecognizedPurchaseCandidate) {
      totals.unrecognizedPurchaseCandidates += 1;
      group.unrecognizedPurchaseCandidates += 1;
    }
  }
  return ItauAuditReportSchema.parse({
    schemaVersion: 1,
    kind: "itau-local-audit",
    sensitive: true,
    totals,
    groups: [...groups.values()].sort((a, b) =>
      a.page - b.page || a.column.localeCompare(b.column) || a.section.localeCompare(b.section)),
    lines,
  });
}

export function serializeItauAuditReport(report: ItauAuditReport): string {
  return `${JSON.stringify(ItauAuditReportSchema.parse(report), null, 2)}\n`;
}

export function parseSerializedItauAuditReport(json: string): ItauAuditReport {
  return ItauAuditReportSchema.parse(JSON.parse(json));
}

export function formatItauAuditSummary(report: ItauAuditReport): string {
  const group = (prefix: string, keyOf: (line: ItauAuditLine) => string, filter: (line: ItauAuditLine) => boolean) => {
    const counts = new Map<string, number>();
    for (const line of report.lines) {
      if (!filter(line)) continue;
      const key = keyOf(line);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const entries = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
    return `${prefix} ${entries.map(([key, count]) => `${key}=${count}`).join(" ") || "NONE=0"}`;
  };
  const classified = report.lines.filter((line) => line.classification !== null).length;
  const linked = report.lines.filter((line) => line.logicalRecordId.length > 0).length;
  const uniqueSources = new Set(report.lines.map((line) => line.sourceId)).size;
  return [
    group("TRANSACTIONS_BY_PAGE_COLUMN_SECTION", (line) =>
      `p${line.page}|${line.column}|${line.section}`, (line) => line.classification === "TRANSACTION"),
    group("PENDING_BY_PAGE_COLUMN_SECTION_REASON", (line) =>
      `p${line.page}|${line.column}|${line.section}|${line.reasonCode}`, (line) => line.classification === "PENDING"),
    group("INFORMATIONAL_BY_PAGE_COLUMN_SECTION_CODE", (line) =>
      `p${line.page}|${line.column}|${line.section}|${line.reasonCode}`, (line) => line.classification === "IGNORED_BY_RULE"),
    `POSSIBLE_DUPLICATES=${report.totals.possibleDuplicates}`,
    `COVERAGE physical_lines=${report.totals.physicalLines} classified_lines=${classified} classification_coverage=${report.totals.physicalLines === 0 ? 100 : Math.floor(classified * 100 / report.totals.physicalLines)}%`,
    `TRACEABILITY unique_source_ids=${uniqueSources}/${report.totals.physicalLines} linked_logical_records=${linked}/${report.totals.logicalRecords} unclassified_lines=${report.totals.physicalLines - classified}`,
  ].join("\n");
}
