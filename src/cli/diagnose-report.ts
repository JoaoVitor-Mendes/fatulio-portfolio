import { z } from "zod";
import type { ItauLayoutDiagnosis } from "../institutions/itau/index.js";

/** Relatório do diagnóstico de layout: somente booleanos, contagens e IDs constantes (sem conteúdo). */

const nonNegInt = z.number().int().nonnegative();

export const diagnoseReportSchema = z.strictObject({
  schemaVersion: z.literal(3),
  kind: z.literal("itau-poc-layout-diagnosis"),
  inputValid: z.boolean(),
  configValid: z.boolean(),
  yTolerance: z.number().finite().nonnegative(),
  layoutWouldBeDetected: z.boolean(),
  pages: z.array(
    z.strictObject({ page: z.number().int().positive(), lineCount: nonNegInt, itemCount: nonNegInt, moneyTokenCount: nonNegInt }),
  ),
  conditions: z.array(
    z.strictObject({
      id: z.string().regex(/^[A-Z][A-Z0-9_]{2,60}$/),
      kind: z.enum(["HEADING", "LABEL"]),
      required: z.boolean(),
      exactLine: z.boolean(),
      containedInLine: z.boolean(),
      foundAcrossAdjacentRows: z.boolean(),
      valueTokenOnSameRow: z.boolean(),
      splitAcrossAdjacentRows: z.boolean(),
      anchoredMatch: z.boolean(),
      ambiguousValue: z.boolean(),
      wouldPass: z.boolean(),
    }),
  ),
});
export type DiagnoseReport = z.infer<typeof diagnoseReportSchema>;

export function buildDiagnoseReport(d: ItauLayoutDiagnosis): DiagnoseReport {
  return diagnoseReportSchema.parse({ schemaVersion: 3, kind: "itau-poc-layout-diagnosis", ...d });
}
export const serializeDiagnoseReport = (r: DiagnoseReport): string => `${JSON.stringify(diagnoseReportSchema.parse(r), null, 2)}\n`;
export const parseSerializedDiagnoseReport = (json: string): DiagnoseReport => diagnoseReportSchema.parse(JSON.parse(json));

export function formatDiagnoseSummary(r: DiagnoseReport): string {
  const lines = [
    `Diagnóstico de layout Itaú (yTolerance=${r.yTolerance}): ${r.layoutWouldBeDetected ? "PASS" : "FAIL"}`,
    `Entrada válida: ${r.inputValid ? "sim" : "não"}; opções válidas: ${r.configValid ? "sim" : "não"}`,
    "Páginas (linhas / itens / tokens monetários):",
    ...r.pages.map((p) => `  p${p.page}: ${p.lineCount} / ${p.itemCount} / ${p.moneyTokenCount}`),
    "Condições (obrigatórias marcadas com *):",
  ];
  for (const c of r.conditions) {
    const hints = [
      c.containedInLine && !c.exactLine ? "contida-em-linha" : "",
      c.foundAcrossAdjacentRows ? "valor-na-linha-seguinte" : "",
      c.splitAcrossAdjacentRows ? "dividida-entre-linhas" : "",
      c.valueTokenOnSameRow && !c.exactLine ? "valor-na-mesma-linha" : "",
      c.anchoredMatch && !c.exactLine ? "regra-ancorada" : "",
      c.ambiguousValue ? "valor-ambiguo" : "",
    ].filter(Boolean);
    lines.push(`  ${c.required ? "*" : " "} ${c.id}: ${c.wouldPass ? "PASS" : "FAIL"}${hints.length ? ` [${hints.join(", ")}]` : ""}`);
  }
  return lines.join("\n");
}
