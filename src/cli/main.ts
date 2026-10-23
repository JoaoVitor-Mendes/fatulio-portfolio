import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { PdfExtractionError, extractPdfText, type ExtractedPdf, type PdfInput } from "../pdf/index.js";
import {
  buildItauAuditReport,
  buildItauGeometryReport,
  serializeItauGeometryReport,
  parseSerializedItauGeometryReport,
  diagnoseItauLayout,
  formatItauAuditSummary,
  parseItauInvoice,
  parseItauInvoiceWithAudit,
  parseSerializedItauAuditReport,
  serializeItauAuditReport,
  itauError,
  type ItauParseAuditResult,
} from "../institutions/itau/index.js";
import { buildDiagnoseReport, formatDiagnoseSummary, parseSerializedDiagnoseReport, serializeDiagnoseReport } from "./diagnose-report.js";
import { USAGE, parseArgs } from "./args.js";
import { EXIT, exitCodeForPdfError, type ExitCode } from "./exit-codes.js";
import type { Prompter } from "./prompt.js";
import { buildParseReport, formatParseSummary, parseSerializedParseReport, serializeParseReport, type ParseOutcome } from "./parse-report.js";
import { buildReport, formatSummary, parseSerializedReport, serializeReport } from "./report.js";

export const MAX_PASSWORD_ATTEMPTS = 3;

export interface CliDeps {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  prompter: Prompter;
  extract: (
    input: PdfInput,
    options: { password?: string },
  ) => Promise<ExtractedPdf>;
  /** Interpretador financeiro (padrão: parseItauInvoice). Injetável em testes. */
  parse?: (extracted: ExtractedPdf) => ParseOutcome;
  /** Interpretador com rastreamento de origem (padrão: parseItauInvoiceWithAudit). */
  parseWithAudit?: (extracted: ExtractedPdf) => ItauParseAuditResult;
}

export function defaultExtract(input: PdfInput, options: { password?: string }): Promise<ExtractedPdf> {
  return extractPdfText(input, options.password !== undefined ? { password: options.password } : {});
}

type PathCheck = { ok: true } | { ok: false; message: string };

async function checkInput(pdfPath: string): Promise<PathCheck> {
  if (extname(pdfPath).toLowerCase() !== ".pdf") return { ok: false, message: "O arquivo de entrada deve ter extensão .pdf." };
  try {
    const s = await stat(pdfPath);
    if (s.isDirectory()) return { ok: false, message: "O caminho de entrada é um diretório, não um arquivo PDF." };
    if (!s.isFile()) return { ok: false, message: "O caminho de entrada não é um arquivo regular." };
  } catch {
    return { ok: false, message: "O arquivo de entrada não existe ou não pode ser lido." };
  }
  return { ok: true };
}

async function sameFile(a: string, b: string): Promise<boolean> {
  const norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
  if (norm(a) === norm(b)) return true;
  try {
    const [sa, sb] = await Promise.all([stat(a), stat(b)]);
    if (sa.isFile() && sb.isFile() && sa.dev === sb.dev && sa.ino !== 0 && sa.ino === sb.ino) return true;
  } catch {
    // A destination may not exist yet; continue with canonical path comparison.
  }
  try {
    const [ra, rb] = await Promise.all([realpath(a), realpath(b)]);
    return norm(ra) === norm(rb);
  } catch {
    return false; // saída ainda não existe
  }
}

async function exists(p: string): Promise<"file" | "dir" | "none"> {
  try {
    return (await stat(p)).isDirectory() ? "dir" : "file";
  } catch {
    return "none";
  }
}

/** Obtém o texto tentando primeiro sem senha; só pede a senha (sem eco) se o PDF exigir. */
async function extractWithPrompt(
  pdfPath: string,
  deps: CliDeps,
): Promise<{ ok: true; value: ExtractedPdf } | { ok: false; code: ExitCode; message: string }> {
  let password: string | undefined;
  for (let attempt = 0; attempt <= MAX_PASSWORD_ATTEMPTS; attempt++) {
    try {
      return { ok: true, value: await deps.extract(pdfPath, password !== undefined ? { password } : {}) };
    } catch (e) {
      if (!(e instanceof PdfExtractionError)) throw e;
      const needs = e.code === "PASSWORD_REQUIRED" || e.code === "PASSWORD_INCORRECT";
      if (!needs) return { ok: false, code: exitCodeForPdfError(e.code), message: e.message };
      if (!deps.prompter.interactive) {
        return {
          ok: false,
          code: EXIT.INVALID_INPUT,
          message: "O PDF exige senha, mas não há terminal interativo para solicitá-la. A senha não pode ser passada por argumento.",
        };
      }
      if (e.code === "PASSWORD_INCORRECT" && attempt >= MAX_PASSWORD_ATTEMPTS) {
        return { ok: false, code: exitCodeForPdfError(e.code), message: e.message };
      }
      if (e.code === "PASSWORD_INCORRECT") deps.stderr(e.message);
      password = await deps.prompter.askPassword();
      if (password === undefined || password === "") {
        return { ok: false, code: EXIT.INVALID_INPUT, message: "Senha não informada; operação cancelada." };
      }
    }
  }
  return { ok: false, code: EXIT.EXTRACTION_FAILED, message: "A senha informada não abre o PDF." };
}

/** Função principal testável: nunca chama process.exit e nunca lê a senha de argv/ambiente. */
export async function main(argv: readonly string[], deps: CliDeps): Promise<ExitCode> {
  const fail = (code: ExitCode, message: string): ExitCode => {
    deps.stderr(`Erro: ${message}`);
    return code;
  };

  const parsed = parseArgs(argv);
  if (parsed.kind === "help") {
    deps.stdout(USAGE);
    return EXIT.OK;
  }
  if (parsed.kind === "error") {
    deps.stderr(`Erro: ${parsed.message}`);
    deps.stderr(USAGE);
    return EXIT.INVALID_INPUT;
  }
  const { pdfPath, outPath, auditOutPath, geometryOutPath, auditSummary: auditSummaryRequested, includeText, parse, diagnose } = parsed.options;
  const anon = parse || diagnose || geometryOutPath !== undefined || auditOutPath !== undefined || auditSummaryRequested; // modos sem nome de arquivo no terminal

  const input = await checkInput(pdfPath);
  if (!input.ok) return fail(EXIT.INVALID_INPUT, input.message);

  const outputPaths = [outPath, auditOutPath, geometryOutPath].filter((path): path is string => path !== undefined);
  const normalizedPaths = outputPaths.map((path) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
  if (new Set(normalizedPaths).size !== normalizedPaths.length) {
    return fail(EXIT.INVALID_INPUT, "Os arquivos de saída devem ser diferentes.");
  }
  for (let i = 0; i < outputPaths.length; i++) {
    for (let j = i + 1; j < outputPaths.length; j++) {
      if (await sameFile(outputPaths[i] as string, outputPaths[j] as string)) {
        return fail(EXIT.INVALID_INPUT, "Os arquivos de saída devem ser diferentes.");
      }
    }
  }
  const overwritePaths = new Set<string>();
  for (const outputPath of outputPaths) {
    if (extname(outputPath).toLowerCase() !== ".json") return fail(EXIT.INVALID_INPUT, "O arquivo de saída deve ter extensão .json.");
    if (await sameFile(pdfPath, outputPath)) return fail(EXIT.INVALID_INPUT, "O arquivo de saída não pode ser o próprio arquivo de entrada.");
    if ((await exists(dirname(resolve(outputPath)))) !== "dir") return fail(EXIT.OUTPUT_REFUSED, "O diretório do arquivo de saída não existe.");
    const kind = await exists(outputPath);
    if (kind === "dir") return fail(EXIT.OUTPUT_REFUSED, "O caminho de saída é um diretório.");
    if (kind === "file") {
      if (!deps.prompter.interactive) {
        return fail(EXIT.OUTPUT_REFUSED, "O arquivo de saída já existe e não há terminal interativo para confirmar a sobrescrita.");
      }
      if (!(await deps.prompter.confirm(`${anon ? "O arquivo de saída" : `O arquivo ${basename(outputPath)}`} já existe. Sobrescrever?`))) {
        return fail(EXIT.OUTPUT_REFUSED, "Sobrescrita recusada; nada foi gravado.");
      }
      overwritePaths.add(outputPath);
    }
  }

  let extracted: ExtractedPdf;
  try {
    const r = await extractWithPrompt(pdfPath, deps);
    if (!r.ok) return fail(r.code, r.message);
    extracted = r.value;
  } catch {
    return fail(EXIT.INTERNAL, "Falha interna inesperada durante a extração.");
  }

  let outcome: ParseOutcome | undefined;
  let auditJson: string | undefined;
  let auditSummary: string | undefined;
  let json: string;
  let summary: string;
  try {
    if (geometryOutPath !== undefined) {
      const report = buildItauGeometryReport(extracted);
      json = serializeItauGeometryReport(report);
      summary = `GEOMETRY_PAGES=${report.pages.length}\nGEOMETRY_ITEMS=${report.pages.reduce((count, page) => count + page.items.length, 0)}\nGEOMETRY_ROWS=${report.pages.reduce((count, page) => count + page.rows.length, 0)}\nGEOMETRY_PARSING_SUCCEEDED=${Number(report.parsingSucceeded)}`;
    } else if (diagnose) {
      const dr = buildDiagnoseReport(diagnoseItauLayout(extracted));
      json = serializeDiagnoseReport(dr);
      summary = formatDiagnoseSummary(dr);
    } else if (parse) {
      if (auditOutPath !== undefined) {
        const parsedWithAudit = (deps.parseWithAudit ?? parseItauInvoiceWithAudit)(extracted);
        outcome = parsedWithAudit.outcome;
        if (outcome.ok) {
          const auditReport = buildItauAuditReport(parsedWithAudit.audit);
          auditJson = serializeItauAuditReport(auditReport);
          auditSummary = formatItauAuditSummary(auditReport);
        } else {
          auditSummary = `AUDIT_SUMMARY_UNAVAILABLE=${outcome.error.code}`;
        }
      } else if (auditSummaryRequested) {
        const parsedWithAudit = (deps.parseWithAudit ?? parseItauInvoiceWithAudit)(extracted);
        outcome = parsedWithAudit.outcome;
        if (outcome.ok) auditSummary = formatItauAuditSummary(buildItauAuditReport(parsedWithAudit.audit));
        else auditSummary = `AUDIT_SUMMARY_UNAVAILABLE=${outcome.error.code}`;
      } else {
        try {
          outcome = (deps.parse ?? parseItauInvoice)(extracted);
        } catch {
          outcome = { ok: false, error: itauError("INVALID_INPUT") };
        }
      }
      const pr = buildParseReport(extracted, outcome, { includeText });
      json = serializeParseReport(pr);
      summary = [formatParseSummary(pr), auditSummary].filter(Boolean).join("\n");
    } else {
      const report = buildReport(extracted, { includeText });
      json = serializeReport(report);
      summary = formatSummary(report);
    }
  } catch {
    return fail(EXIT.INTERNAL, "O relatório gerado não passou na validação do schema.");
  }

  const reportOutPath = geometryOutPath ?? outPath;
  if (reportOutPath !== undefined) {
    try {
      await writeFile(reportOutPath, json, { encoding: "utf8", flag: overwritePaths.has(reportOutPath) ? "w" : "wx" });
      const back = await readFile(reportOutPath, "utf8");
      if (geometryOutPath !== undefined) parseSerializedItauGeometryReport(back);
      else if (diagnose) parseSerializedDiagnoseReport(back);
      else if (parse) parseSerializedParseReport(back);
      else parseSerializedReport(back);
    } catch (e) {
      const eexist = (e as NodeJS.ErrnoException | null)?.code === "EEXIST";
      return fail(
        EXIT.OUTPUT_REFUSED,
        eexist ? "O arquivo de saída já existe; nada foi sobrescrito." : "Não foi possível gravar ou validar o arquivo de saída.",
      );
    }
  }
  if (auditOutPath !== undefined) {
    if (auditJson !== undefined) {
      try {
        await writeFile(auditOutPath, auditJson, { encoding: "utf8", flag: overwritePaths.has(auditOutPath) ? "w" : "wx" });
        parseSerializedItauAuditReport(await readFile(auditOutPath, "utf8"));
      } catch (e) {
        const eexist = (e as NodeJS.ErrnoException | null)?.code === "EEXIST";
        return fail(
          EXIT.OUTPUT_REFUSED,
          eexist ? "O arquivo de auditoria já existe; nada foi sobrescrito." : "Não foi possível gravar ou validar a auditoria local.",
        );
      }
    }
  }

  deps.stdout(summary);
  if (geometryOutPath !== undefined) deps.stdout("GEOMETRY_JSON_WRITTEN=1");
  if (auditOutPath !== undefined) deps.stdout(auditJson === undefined ? "AUDIT_JSON_WRITTEN=0" : "AUDIT_JSON_WRITTEN=1");
  if (parse && outcome && !outcome.ok) {
    // Mensagem fixa do parser (nunca conteúdo do documento).
    deps.stderr(`Erro: ${outcome.error.message}`);
    if (outPath !== undefined) deps.stdout(`Relatório de falha gravado e revalidado${anon ? "" : `: ${basename(outPath)}`}.`);
    return EXIT.EXTRACTION_FAILED;
  }
  if (parse && outPath === undefined) {
    deps.stderr(auditOutPath === undefined
      ? "Aviso: --parse sem --out: o resultado financeiro NÃO foi gravado. Use --out <arquivo.json> para salvá-lo."
      : "FINANCIAL_JSON_NOT_WRITTEN=1");
  }
  if (outPath !== undefined) {
    deps.stdout(auditOutPath === undefined
      ? `JSON gravado e revalidado${anon ? "" : `: ${basename(outPath)}`}.`
      : "PARSE_JSON_WRITTEN=1");
    if (parse && auditOutPath === undefined) deps.stderr("Aviso: o JSON contém dados financeiros interpretados (descrições e valores).");
    if (includeText) deps.stderr("Aviso: o JSON contém texto extraído do PDF (dado sensível).");
  }
  return EXIT.OK;
}
