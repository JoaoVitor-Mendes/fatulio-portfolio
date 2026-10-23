import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { EXIT, exitCodeForPdfError } from "../../src/cli/exit-codes.js";
import { MAX_PASSWORD_ATTEMPTS, defaultExtract, main, type CliDeps } from "../../src/cli/main.js";
import { feedKeys, type Prompter } from "../../src/cli/prompt.js";
import {
  FINANCIAL_PARSER_WARNING,
  buildReport,
  formatSummary,
  parseSerializedReport,
  pocReportSchema,
  serializeReport,
} from "../../src/cli/report.js";
import { PDF_ERROR_CODES, PdfExtractionError } from "../../src/pdf/index.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD } from "../fixtures/synthetic/build.mjs";

const PASSWORD: string = USER_PASSWORD;
const fixture = fileURLToPath(new URL("../fixtures/synthetic/synthetic-invoice.pdf", import.meta.url));

let dir: string;
let plainPdf: string;
beforeAll(async () => {
  dir = join(mkdtempSync(join(tmpdir(), "fatulio cli ")), "com espaço");
  mkdirSync(dir);
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  page.drawText("TEXTO SINTETICO SEM SENHA 123", { x: 20, y: 150, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  plainPdf = join(dir, "sem senha.pdf");
  writeFileSync(plainPdf, await doc.save());
});
afterAll(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

interface Harness {
  deps: CliDeps;
  out: string[];
  err: string[];
  asked: { passwords: number; confirms: string[] };
}
function harness(opts: { interactive?: boolean; passwords?: Array<string | undefined>; confirm?: boolean } = {}): Harness {
  const out: string[] = [];
  const err: string[] = [];
  const asked = { passwords: 0, confirms: [] as string[] };
  const queue = [...(opts.passwords ?? [])];
  const prompter: Prompter = {
    interactive: opts.interactive ?? true,
    askPassword: async () => {
      asked.passwords++;
      return queue.shift();
    },
    confirm: async (q) => {
      asked.confirms.push(q);
      return opts.confirm ?? false;
    },
  };
  return { deps: { stdout: (l) => out.push(l), stderr: (l) => err.push(l), prompter, extract: defaultExtract }, out, err, asked };
}

describe("parseArgs", () => {
  it("aceita caminho com espaços, --out e --include-text", () => {
    const r = parseArgs(["C:\\minha pasta\\f.pdf", "--out", "C:\\x y\\o.json", "--include-text"]);
    expect(r).toEqual({ kind: "run", options: { pdfPath: "C:\\minha pasta\\f.pdf", outPath: "C:\\x y\\o.json", auditOutPath: undefined, auditSummary: false, includeText: true, parse: false, diagnose: false } });
    expect(parseArgs(["a.pdf", "--out=b.json"])).toMatchObject({ options: { outPath: "b.json", includeText: false } });
    expect(parseArgs(["a.pdf", "--parse", "--audit-out", "audit.json"])).toMatchObject({
      options: { parse: true, auditOutPath: "audit.json" },
    });
    expect(parseArgs(["a.pdf", "--parse", "--audit-summary"])).toMatchObject({
      options: { parse: true, auditSummary: true },
    });
  });
  it("rejeita entradas inválidas sem ecoar argumentos (inclusive tentativa de senha)", () => {
    for (const argv of [
      [], ["a.pdf", "b.pdf"], ["a.pdf", "--out"], ["a.pdf", "--out", "--include-text"],
      ["a.pdf", "--out", "x", "--out", "y"], ["a.pdf", "--audit-out"],
      ["a.pdf", "--audit-out", "x", "--audit-out", "y"], ["a.pdf", "--audit-out", "x"],
      ["a.pdf", "--diagnose-itau", "--audit-out", "x"],
      ["a.pdf", "--audit-summary"], ["a.pdf", "--diagnose-itau", "--audit-summary"],
    ]) {
      expect(parseArgs(argv).kind).toBe("error");
    }
    for (const argv of [["a.pdf", "--password", "segredo-123"], ["a.pdf", "--password=segredo-123"], ["a.pdf", "-p"]]) {
      const r = parseArgs(argv);
      expect(r.kind).toBe("error");
      expect(JSON.stringify(r)).not.toContain("segredo-123");
      expect(JSON.stringify(r)).not.toContain("password");
    }
  });
  it("--help", () => expect(parseArgs(["--help"]).kind).toBe("help"));
});

describe("códigos de saída", () => {
  it("mapeia todo PdfErrorCode para 3", () => {
    for (const c of PDF_ERROR_CODES) expect(exitCodeForPdfError(c)).toBe(EXIT.EXTRACTION_FAILED);
    expect(new Set([EXIT.OK, EXIT.INVALID_INPUT, EXIT.EXTRACTION_FAILED, EXIT.OUTPUT_REFUSED]).size).toBe(4);
  });
});

describe("feedKeys (leitura sem eco)", () => {
  it("edita, apaga e envia; cancela com Ctrl-C", () => {
    const s0 = { buffer: "", status: "reading" as const };
    expect(feedKeys(s0, "abc\u007fd\r")).toEqual({ buffer: "abd", status: "submitted" });
    expect(feedKeys(s0, "ab\u0003").status).toBe("cancelled");
    expect(feedKeys(s0, "\u0004").status).toBe("cancelled");
    expect(feedKeys(s0, "ab").status).toBe("reading");
  });
});

describe("relatório", () => {
  const extracted = {
    pageCount: 1,
    pages: [{ page: 1, text: "CAFE 0,01\nOUTRO", items: [{ text: "CAFE 0,01", x: 1, y: 2 }, { text: "OUTRO", x: 3, y: 4 }] }],
  };
  it("padrão não contém texto; estágios separados; transactions vazio", () => {
    const r = buildReport(extracted, { includeText: false });
    const json = serializeReport(r);
    expect(json).not.toContain("CAFE");
    expect(json).not.toContain("OUTRO");
    expect(r.stages.TEXT_EXTRACTION.status).toBe("SUCCEEDED");
    expect(r.stages.FINANCIAL_PARSING).toEqual({ stage: "FINANCIAL_PARSING", status: "NOT_AVAILABLE", warnings: [FINANCIAL_PARSER_WARNING] });
    expect(r.transactions).toEqual([]);
    expect(r.pages[0]).toMatchObject({ page: 1, textLength: 15, itemCount: 2 });
    expect(parseSerializedReport(json)).toEqual(r);
    const summary = formatSummary(r);
    expect(summary).not.toContain("CAFE");
    expect(summary).toContain("NOT_AVAILABLE");
  });
  it("--include-text inclui texto com aviso", () => {
    const r = buildReport(extracted, { includeText: true });
    expect(serializeReport(r)).toContain("CAFE 0,01");
    expect(r.stages.TEXT_EXTRACTION.warnings.length).toBe(1);
  });
  it("schema rejeita transações, texto sem flag e contagens inconsistentes", () => {
    const base = JSON.parse(serializeReport(buildReport(extracted, { includeText: false })));
    expect(pocReportSchema.safeParse({ ...base, transactions: [{}] }).success).toBe(false);
    expect(pocReportSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(pocReportSchema.safeParse({ ...base, pages: [{ ...base.pages[0], text: "x" }] }).success).toBe(false);
    expect(pocReportSchema.safeParse({ ...base, pages: [{ ...base.pages[0], itemCount: 9 }] }).success).toBe(false);
    const fp = { ...base.stages.FINANCIAL_PARSING, status: "SUCCEEDED" };
    expect(pocReportSchema.safeParse({ ...base, stages: { ...base.stages, FINANCIAL_PARSING: fp } }).success).toBe(false);
  });
});

describe("main (DI)", () => {
  it("senha correta via prompt: sucesso, resumo sem conteúdo", async () => {
    const h = harness({ passwords: [PASSWORD] });
    expect(await main([fixture], h.deps)).toBe(EXIT.OK);
    const all = [...h.out, ...h.err].join("\n");
    expect(all).toContain("Páginas: 1");
    expect(all).not.toContain(PASSWORD);
    expect(all).not.toContain("CAFE DELTA");
    expect(all).not.toContain(fixture);
    expect(h.asked.passwords).toBe(1);
  });
  it("senha incorreta e depois correta", async () => {
    const h = harness({ passwords: ["errada-1", PASSWORD] });
    expect(await main([fixture], h.deps)).toBe(EXIT.OK);
    expect(h.asked.passwords).toBe(2);
    expect([...h.out, ...h.err].join("\n")).not.toContain("errada-1");
  });
  it("senha sempre incorreta: 3 após limite de tentativas", async () => {
    const h = harness({ passwords: Array(10).fill("errada-2") });
    expect(await main([fixture], h.deps)).toBe(EXIT.EXTRACTION_FAILED);
    expect(h.asked.passwords).toBe(MAX_PASSWORD_ATTEMPTS);
    expect([...h.out, ...h.err].join("\n")).not.toContain("errada-2");
  });
  it("prompt cancelado: 2; sem TTY e senha necessária: 2 sem perguntar", async () => {
    expect(await main([fixture], harness({ passwords: [undefined] }).deps)).toBe(EXIT.INVALID_INPUT);
    const h = harness({ interactive: false });
    expect(await main([fixture], h.deps)).toBe(EXIT.INVALID_INPUT);
    expect(h.asked.passwords).toBe(0);
    expect(h.err.join("\n")).toContain("terminal interativo");
  });
  it("entradas inválidas: 2", async () => {
    const cases: string[][] = [[], [join(dir, "nao existe.pdf")], [dir], [join(dir, "x.txt")], [plainPdf, "--out", plainPdf], [plainPdf, "--out", join(dir, "o.txt")]];
    for (const argv of cases) {
      const h = harness();
      expect(await main(argv, h.deps)).toBe(EXIT.INVALID_INPUT);
    }
  });
  it("PDF corrompido: 3 sem vazar caminho", async () => {
    const bad = join(dir, "ruim.pdf");
    writeFileSync(bad, "isto não é pdf");
    const h = harness();
    expect(await main([bad], h.deps)).toBe(EXIT.EXTRACTION_FAILED);
    expect(h.err.join("\n")).not.toContain("ruim");
  });
  it("erro não PDF vira 1 sem detalhes", async () => {
    const h = harness();
    h.deps.extract = async () => {
      throw new Error("segredo C:\\caminho");
    };
    expect(await main([plainPdf], h.deps)).toBe(EXIT.INTERNAL);
    expect(h.err.join("")).not.toContain("segredo");
  });
  it("PdfExtractionError mapeado para 3", async () => {
    const h = harness();
    h.deps.extract = async () => {
      throw new PdfExtractionError("NO_TEXT_LAYER");
    };
    expect(await main([plainPdf], h.deps)).toBe(EXIT.EXTRACTION_FAILED);
  });
  it("grava JSON válido (caminho com espaços) e não sobrescreve sem confirmação", async () => {
    const out = join(dir, "saida nova.json");
    const h = harness();
    expect(await main([plainPdf, "--out", out], h.deps)).toBe(EXIT.OK);
    const report = parseSerializedReport(readFileSync(out, "utf8"));
    expect(report.transactions).toEqual([]);
    expect(readFileSync(out, "utf8")).not.toContain("SINTETICO");
    const before = readFileSync(out, "utf8");

    const refused = harness({ confirm: false });
    expect(await main([plainPdf, "--out", out], refused.deps)).toBe(EXIT.OUTPUT_REFUSED);
    expect(refused.asked.confirms.length).toBe(1);
    const noTty = harness({ interactive: false });
    expect(await main([plainPdf, "--out", out], noTty.deps)).toBe(EXIT.OUTPUT_REFUSED);
    expect(readFileSync(out, "utf8")).toBe(before);

    const yes = harness({ confirm: true });
    expect(await main([plainPdf, "--out", out, "--include-text"], yes.deps)).toBe(EXIT.OK);
    expect(readFileSync(out, "utf8")).toContain("SINTETICO");
    expect(yes.err.join("\n")).toContain("sensível");
  });
  it("saída em diretório/pasta inexistente: 4", async () => {
    expect(await main([plainPdf, "--out", join(dir, "sub.json")], harness().deps)).toBe(EXIT.OK);
    expect(await main([plainPdf, "--out", join(dir, "nada", "o.json")], harness().deps)).toBe(EXIT.OUTPUT_REFUSED);
  });
});
