import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { parseSerializedDiagnoseReport } from "../../src/cli/diagnose-report.js";
import { EXIT } from "../../src/cli/exit-codes.js";
import { defaultExtract, main, type CliDeps } from "../../src/cli/main.js";
import type { Prompter } from "../../src/cli/prompt.js";
import { extractPdfText } from "../../src/pdf/index.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD as ITAU_PASSWORD } from "../fixtures/synthetic/itau-like/build.mjs";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD as GENERIC_PASSWORD } from "../fixtures/synthetic/build.mjs";

const itauPdf = fileURLToPath(new URL("../fixtures/synthetic/itau-like/itau-like-invoice.pdf", import.meta.url));
const genericPdf = fileURLToPath(new URL("../fixtures/synthetic/synthetic-invoice.pdf", import.meta.url));

let dir: string;
beforeAll(() => {
  dir = join(mkdtempSync(join(tmpdir(), "fatulio diag ")), "pasta com espaço");
  mkdirSync(dir);
});
afterAll(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

function harness(passwords: string[], opts: { confirm?: boolean } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const queue = [...passwords];
  const prompter: Prompter = { interactive: true, askPassword: async () => queue.shift(), confirm: async () => opts.confirm ?? false };
  const deps: CliDeps = { stdout: (l) => out.push(l), stderr: (l) => err.push(l), prompter, extract: defaultExtract };
  return { deps, terminal: () => [...out, ...err].join("\n") };
}

describe("--diagnose-itau", () => {
  it("args: flag; incompatível com --parse e --include-text", () => {
    expect(parseArgs(["a.pdf", "--diagnose-itau"])).toMatchObject({ kind: "run", options: { diagnose: true, parse: false } });
    expect(parseArgs(["a.pdf"])).toMatchObject({ options: { diagnose: false } });
    expect(parseArgs(["a.pdf", "--diagnose-itau", "--parse"]).kind).toBe("error");
    expect(parseArgs(["a.pdf", "--diagnose-itau", "--include-text"]).kind).toBe("error");
  });

  it("fixture itau-like: PASS, JSON v3 válido, terminal sem conteúdo nem nome do arquivo", async () => {
    const ex = await extractPdfText(itauPdf, { password: ITAU_PASSWORD });
    const sensitive = new Set<string>();
    for (const p of ex.pages) {
      for (const m of p.text.matchAll(/\d{1,3}(?:\.\d{3})*,\d{2}/g)) sensitive.add(m[0]);
      for (const l of p.text.split("\n")) if (/EXEMPLO/.test(l)) sensitive.add(l.trim());
    }
    expect(sensitive.size).toBeGreaterThan(5);
    const out = join(dir, "NOME-SECRETO-diag.json");
    const h = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--diagnose-itau", "--out", out], h.deps)).toBe(EXIT.OK);
    const term = h.terminal();
    expect(term).toContain("PASS");
    expect(term).toContain("HEADING_SUMMARY: PASS");
    expect(term).not.toContain("NOME-SECRETO");
    expect(term).not.toContain(ITAU_PASSWORD);
    for (const s of sensitive) expect(term).not.toContain(s);
    const raw = readFileSync(out, "utf8");
    for (const s of sensitive) expect(raw).not.toContain(s);
    const rep = parseSerializedDiagnoseReport(raw);
    expect(rep.layoutWouldBeDetected).toBe(true);
    expect(rep.pages.length).toBe(ex.pageCount);
  });

  it("fixture genérica: FAIL, ainda código 0 (diagnóstico), sem sobrescrever sem confirmação", async () => {
    const out = join(dir, "g.json");
    const h = harness([GENERIC_PASSWORD]);
    expect(await main([genericPdf, "--diagnose-itau", "--out", out], h.deps)).toBe(EXIT.OK);
    expect(h.terminal()).toContain("FAIL");
    expect(h.terminal()).not.toContain("CAFE DELTA");
    expect(parseSerializedDiagnoseReport(readFileSync(out, "utf8")).layoutWouldBeDetected).toBe(false);
    const before = readFileSync(out, "utf8");
    expect(await main([genericPdf, "--diagnose-itau", "--out", out], harness([GENERIC_PASSWORD], { confirm: false }).deps)).toBe(EXIT.OUTPUT_REFUSED);
    expect(readFileSync(out, "utf8")).toBe(before);
  });
});