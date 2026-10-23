import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { EXIT } from "../../src/cli/exit-codes.js";
import { defaultExtract, main, type CliDeps } from "../../src/cli/main.js";
import {
  buildParseReport,
  formatParseSummary,
  parseReportSchema,
  parseSerializedParseReport,
  serializeParseReport,
  warningCode,
  type ParseOutcome,
} from "../../src/cli/parse-report.js";
import type { Prompter } from "../../src/cli/prompt.js";
import { pocReportSchema } from "../../src/cli/report.js";
import { itauError, parseItauInvoice } from "../../src/institutions/itau/index.js";
import { parseSerializedItauAuditReport } from "../../src/institutions/itau/index.js";
import { extractPdfText } from "../../src/pdf/index.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD as ITAU_PASSWORD } from "../fixtures/synthetic/itau-like/build.mjs";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD as GENERIC_PASSWORD } from "../fixtures/synthetic/build.mjs";

const itauPdf = fileURLToPath(new URL("../fixtures/synthetic/itau-like/itau-like-invoice.pdf", import.meta.url));
const genericPdf = fileURLToPath(new URL("../fixtures/synthetic/synthetic-invoice.pdf", import.meta.url));

let dir: string;
beforeAll(() => {
  dir = join(mkdtempSync(join(tmpdir(), "fatulio parse ")), "pasta com espaço");
  mkdirSync(dir);
});
afterAll(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

function harness(passwords: string[], opts: { interactive?: boolean; confirm?: boolean } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const queue = [...passwords];
  const prompter: Prompter = {
    interactive: opts.interactive ?? true,
    askPassword: async () => queue.shift(),
    confirm: async () => opts.confirm ?? false,
  };
  const deps: CliDeps = { stdout: (l) => out.push(l), stderr: (l) => err.push(l), prompter, extract: defaultExtract };
  return { deps, terminal: () => [...out, ...err].join("\n"), out, err };
}

/** Termos sensíveis da fixture: descrições, linhas cruas e valores formatados. */
async function sensitiveTerms(): Promise<string[]> {
  const ex = await extractPdfText(itauPdf, { password: ITAU_PASSWORD });
  const r = parseItauInvoice(ex);
  if (!r.ok) throw new Error("fixture itau-like deveria interpretar");
  const terms = new Set<string>();
  for (const t of r.value.transactions) {
    if (t.description) terms.add(t.description);
  }
  for (const p of r.value.pending) terms.add(p.rawText);
  for (const f of r.value.futureInstallments.items) if (f.description) terms.add(f.description);
  for (const page of ex.pages) {
    for (const m of page.text.matchAll(/\d{1,3}(?:\.\d{3})*,\d{2}/g)) terms.add(m[0]);
  }
  return [...terms];
}

describe("parseArgs --parse", () => {
  it("flag opcional; padrão false; não implica --include-text", () => {
    expect(parseArgs(["a.pdf"])).toMatchObject({ options: { parse: false } });
    expect(parseArgs(["a.pdf", "--parse", "--out", "o.json"])).toMatchObject({ options: { parse: true, includeText: false } });
  });
});

describe("parse-report (puro)", () => {
  it("warningCode extrai só o código", () => {
    expect(warningCode("IOF_NOT_TRANSACTION: texto livre 12,34")).toBe("IOF_NOT_TRANSACTION");
    expect(warningCode("qualquer coisa 12,34")).toBe("OTHER");
  });
  it("falha: schema v2 FAILED sem financial; resumo só com código e mensagem fixa", () => {
    const ex = { pageCount: 1, pages: [{ page: 1, text: "SEGREDO 9,99", items: [{ text: "SEGREDO 9,99", x: 1, y: 2 }] }] };
    const outcome: ParseOutcome = { ok: false, error: itauError("UNSUPPORTED_LAYOUT", ["X"]) };
    const rep = buildParseReport(ex, outcome, { includeText: false });
    expect(rep.stages.FINANCIAL_PARSING).toMatchObject({ status: "FAILED", error: { code: "UNSUPPORTED_LAYOUT" } });
    expect(rep.financial).toBeNull();
    const s = formatParseSummary(rep);
    expect(s).toContain("UNSUPPORTED_LAYOUT");
    expect(s).not.toContain("SEGREDO");
    expect(serializeParseReport(rep)).not.toContain("SEGREDO");
    expect(parseSerializedParseReport(serializeParseReport(rep))).toEqual(rep);
  });
  it("schema rejeita inconsistências e é distinto do v1", async () => {
    const ex = await extractPdfText(itauPdf, { password: ITAU_PASSWORD });
    const r = parseItauInvoice(ex);
    if (!r.ok) throw new Error("x");
    const rep = buildParseReport(ex, r, { includeText: false });
    const base = JSON.parse(serializeParseReport(rep));
    expect(base.schemaVersion).toBe(2);
    expect(pocReportSchema.safeParse(base).success).toBe(false);
    expect(parseReportSchema.safeParse({ ...base, financial: null }).success).toBe(false);
    expect(parseReportSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    const forgedInputLines = {
      ...base,
      financial: {
        ...base.financial,
        classificationDiagnostics: {
          ...base.financial.classificationDiagnostics,
          totals: {
            ...base.financial.classificationDiagnostics.totals,
            inputLines: base.financial.classificationDiagnostics.totals.inputLines + 1,
          },
        },
      },
    };
    expect(parseReportSchema.safeParse(forgedInputLines).success).toBe(false);
    const f = { ...base.financial, reconciliation: { status: "VERIFIED", statedTotalCents: 1, computedTotalCents: 1, differenceCents: 0 } };
    expect(parseReportSchema.safeParse({ ...base, financial: f }).success).toBe(false);
    const failed = { ...base, stages: { ...base.stages, FINANCIAL_PARSING: { ...base.stages.FINANCIAL_PARSING, status: "FAILED" } } };
    expect(parseReportSchema.safeParse(failed).success).toBe(false);
  });
});

describe("main --parse (fixture itau-like, senha via prompt injetado)", () => {
  it("sucesso: JSON v2 válido e terminal sem descrições/valores/texto", async () => {
    const terms = await sensitiveTerms();
    expect(terms.length).toBeGreaterThan(10);
    const out = join(dir, "parse ok.json");
    const h = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--parse", "--out", out], h.deps)).toBe(EXIT.OK);

    const term = h.terminal();
    for (const t of terms) expect(term, `vazou: ${t}`).not.toContain(t);
    expect(term).not.toContain(ITAU_PASSWORD);
    expect(term).toContain("Transações:");
    expect(term).toContain("Classificação: compras=");
    expect(term).toContain("Informações ignoradas por regra:");
    expect(term).toContain("NOT_VERIFIABLE");
    expect(term).toContain("FORMULAS_PENDING_HUMAN_APPROVAL=1");
    expect(term).toContain("PURCHASE=");

    const rep = parseSerializedParseReport(readFileSync(out, "utf8"));
    expect(rep.schemaVersion).toBe(2);
    expect(rep.stages.TEXT_EXTRACTION.status).toBe("SUCCEEDED");
    expect(rep.stages.FINANCIAL_PARSING.status).toBe("INCOMPLETE");
    expect(rep.financial?.completeness).toBe("INCOMPLETE");
    expect(rep.financial?.transactions.length).toBeGreaterThan(0);
    expect(rep.financial?.classificationDiagnostics.totals.purchases).toBe(
      rep.financial?.transactions.filter((transaction) => transaction.type === "PURCHASE").length,
    );
    expect(rep.financial?.classificationDiagnostics.totals.payments).toBe(
      rep.financial?.transactions.filter((transaction) => transaction.type === "PAYMENT").length,
    );
    expect(rep.financial?.ignored.length).toBe(rep.financial?.classificationDiagnostics.totals.ignored);
    expect(rep.financial?.ignored.every((item) => !("rawText" in item) && !("excerpt" in item))).toBe(true);
    expect(rep.financial?.transactions.every((t) => t.cardLastFour === null)).toBe(true);
    expect(rep.financial?.reconciliation.status).toBe("NOT_VERIFIABLE");
    expect(rep.includesText).toBe(false);
    expect(rep.pages.every((p) => p.text === undefined)).toBe(true);
    expect(rep.pages.length).toBe(rep.stages.TEXT_EXTRACTION.pageCount);
  });
  it("sem --out: não grava, avisa claramente e não vaza", async () => {
    const terms = await sensitiveTerms();
    const h = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--parse"], h.deps)).toBe(EXIT.OK);
    expect(h.err.join("\n")).toContain("NÃO foi gravado");
    for (const t of terms) expect(h.terminal()).not.toContain(t);
  });
  it("grava sidecar auditável sob caminho explícito e mantém só contagens/códigos no terminal", async () => {
    const terms = await sensitiveTerms();
    const auditPath = join(dir, "auditoria privada.json");
    const h = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--parse", "--audit-out", auditPath], h.deps)).toBe(EXIT.OK);
    const report = parseSerializedItauAuditReport(readFileSync(auditPath, "utf8"));

    expect(report.sensitive).toBe(true);
    expect(report.totals.physicalLines).toBe(report.lines.length);
    expect(report.totals.transactions).toBeGreaterThan(0);
    expect(report.groups.reduce((total, group) => total + group.physicalLines, 0)).toBe(report.lines.length);
    expect(report.lines.every((line) => line.logicalRecordId.length > 0 && line.sourceId.length > 0)).toBe(true);
    expect(h.terminal()).toContain("TRANSACTIONS_BY_PAGE_COLUMN_SECTION");
    for (const term of terms) expect(h.terminal(), `vazou: ${term}`).not.toContain(term);
    expect(h.terminal()).not.toContain(auditPath);
  });
  it("--audit-summary funciona sem gravar sidecar e não imprime dados financeiros", async () => {
    const terms = await sensitiveTerms();
    const h = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--parse", "--audit-summary"], h.deps)).toBe(EXIT.OK);
    expect(h.terminal()).toContain("TRANSACTIONS_BY_PAGE_COLUMN_SECTION");
    expect(h.terminal()).toContain("PENDING_BY_PAGE_COLUMN_SECTION_REASON");
    expect(h.terminal()).toContain("INFORMATIONAL_BY_PAGE_COLUMN_SECTION_CODE");
    expect(h.terminal()).toContain("TRACEABILITY");
    expect(h.terminal()).not.toContain("AUDIT_JSON_WRITTEN=1");
    for (const term of terms) expect(h.terminal(), `vazou: ${term}`).not.toContain(term);
    expect(h.terminal()).not.toMatch(/\d+,\d{2}/u);
  });
  it("recusa colisão e sobrescrita do arquivo de auditoria antes de solicitar senha", async () => {
    const auditPath = join(dir, "auditoria existente.json");
    writeFileSync(auditPath, "preservar", "utf8");
    const h = harness([], { confirm: false });
    expect(await main([itauPdf, "--parse", "--audit-out", auditPath], h.deps)).toBe(EXIT.OUTPUT_REFUSED);
    expect(readFileSync(auditPath, "utf8")).toBe("preservar");
    expect(h.err.join("\n")).not.toContain("preservar");
    expect(h.terminal()).not.toContain(auditPath);
  });
  it("recusa que --out e --audit-out apontem para o mesmo arquivo sem gravar", async () => {
    const sharedPath = join(dir, "destino compartilhado.json");
    const h = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--parse", "--out", sharedPath, "--audit-out", sharedPath], h.deps)).toBe(EXIT.INVALID_INPUT);
    expect(existsSync(sharedPath)).toBe(false);
  });
  it("detecta colisões de arquivos físicos por hardlink", async () => {
    const inputHardlink = join(dir, "entrada-hardlink.json");
    linkSync(itauPdf, inputHardlink);
    expect(await main([itauPdf, "--out", inputHardlink], harness([]).deps)).toBe(EXIT.INVALID_INPUT);

    const output = join(dir, "auditoria-hardlink-a.json");
    const auditOutput = join(dir, "auditoria-hardlink-b.json");
    writeFileSync(output, "{}", "utf8");
    linkSync(output, auditOutput);
    expect(await main([itauPdf, "--parse", "--out", output, "--audit-out", auditOutput], harness([]).deps)).toBe(EXIT.INVALID_INPUT);
  });
  it("sem --parse segue só extração (v1, sem financeiro)", async () => {
    const out = join(dir, "v1.json");
    const h = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--out", out], h.deps)).toBe(EXIT.OK);
    const j = JSON.parse(readFileSync(out, "utf8"));
    expect(j.schemaVersion).toBe(1);
    expect(j.stages.FINANCIAL_PARSING.status).toBe("NOT_AVAILABLE");
    expect(j.transactions).toEqual([]);
  });
  it("--include-text só com flag explícita", async () => {
    const out = join(dir, "parse text.json");
    expect(await main([itauPdf, "--parse", "--include-text", "--out", out], harness([ITAU_PASSWORD]).deps)).toBe(EXIT.OK);
    const rep = parseSerializedParseReport(readFileSync(out, "utf8"));
    expect(rep.includesText).toBe(true);
    expect(rep.pages[0]?.text).toBeTruthy();
  });
  it("não sobrescreve sem confirmação; senha incorreta limitada", async () => {
    const out = join(dir, "exist.json");
    writeFileSync(out, "{}");
    expect(await main([itauPdf, "--parse", "--out", out], harness([], { interactive: false }).deps)).toBe(EXIT.OUTPUT_REFUSED);
    expect(await main([itauPdf, "--parse", "--out", out], harness([], { confirm: false }).deps)).toBe(EXIT.OUTPUT_REFUSED);
    expect(readFileSync(out, "utf8")).toBe("{}");
    const bad = harness(Array(6).fill("errada-parse"));
    expect(await main([itauPdf, "--parse"], bad.deps)).toBe(EXIT.EXTRACTION_FAILED);
    expect(bad.terminal()).not.toContain("errada-parse");
  });
});

describe("main --parse: layout não suportado", () => {
  it("fixture genérica antiga => UNSUPPORTED_LAYOUT, código 3, mensagem fixa, relatório FAILED sem conteúdo", async () => {
    const out = join(dir, "unsupported.json");
    const h = harness([GENERIC_PASSWORD]);
    expect(await main([genericPdf, "--parse", "--out", out], h.deps)).toBe(EXIT.EXTRACTION_FAILED);
    expect(h.terminal()).toContain("UNSUPPORTED_LAYOUT");
    expect(h.terminal()).toContain(itauError("UNSUPPORTED_LAYOUT").message);
    expect(h.terminal()).not.toContain("CAFE DELTA");
    expect(h.terminal()).not.toContain(GENERIC_PASSWORD);
    const raw = readFileSync(out, "utf8");
    expect(raw).not.toContain("CAFE DELTA");
    const rep = parseSerializedParseReport(raw);
    expect(rep.stages.FINANCIAL_PARSING.status).toBe("FAILED");
    expect(rep.stages.FINANCIAL_PARSING.error?.code).toBe("UNSUPPORTED_LAYOUT");
    expect(rep.financial).toBeNull();
  });
  it("parser que lança exceção vira 3 sem detalhes", async () => {
    const h = harness([ITAU_PASSWORD]);
    h.deps.parse = () => {
      throw new Error("SEGREDO C:\\x");
    };
    expect(await main([itauPdf, "--parse"], h.deps)).toBe(EXIT.EXTRACTION_FAILED);
    expect(h.terminal()).not.toContain("SEGREDO");
  });
});

describe("correções de revisão do --parse", () => {
  it("terminal não exibe o nome do arquivo de saída (pós-gravação e confirmação de sobrescrita)", async () => {
    const out = join(dir, "NOME-SECRETO-saida.json");
    const h1 = harness([ITAU_PASSWORD]);
    expect(await main([itauPdf, "--parse", "--out", out], h1.deps)).toBe(EXIT.OK);
    expect(h1.terminal()).not.toContain("NOME-SECRETO");
    expect(h1.terminal()).toContain("JSON gravado e revalidado");

    let asked = "";
    const h2 = harness([ITAU_PASSWORD]);
    h2.deps.prompter = { interactive: true, askPassword: async () => ITAU_PASSWORD, confirm: async (q) => ((asked = q), true) };
    expect(await main([itauPdf, "--parse", "--out", out], h2.deps)).toBe(EXIT.OK);
    expect(asked).toContain("arquivo de saída");
    expect(asked).not.toContain("NOME-SECRETO");
    expect(h2.terminal()).not.toContain("NOME-SECRETO");

    const bad = join(dir, "NOME-SECRETO-falha.json");
    const h3 = harness([GENERIC_PASSWORD]);
    expect(await main([genericPdf, "--parse", "--out", bad], h3.deps)).toBe(EXIT.EXTRACTION_FAILED);
    expect(h3.terminal()).not.toContain("NOME-SECRETO");
  });
  it("relatório FAILED nunca inclui texto, mesmo com --include-text", async () => {
    const out = join(dir, "failed text.json");
    const h = harness([GENERIC_PASSWORD]);
    expect(await main([genericPdf, "--parse", "--include-text", "--out", out], h.deps)).toBe(EXIT.EXTRACTION_FAILED);
    const raw = readFileSync(out, "utf8");
    expect(raw).not.toContain("CAFE DELTA");
    const rep = parseSerializedParseReport(raw);
    expect(rep.includesText).toBe(false);
    expect(rep.stages.FINANCIAL_PARSING.status).toBe("FAILED");
    expect(rep.pages.length).toBeGreaterThan(0);
    expect(rep.pages.every((p) => p.text === undefined && p.items.every((i) => i.text === undefined))).toBe(true);
    expect(rep.stages.TEXT_EXTRACTION.warnings).toEqual([]);
  });
  it("schema rejeita FAILED com texto", () => {
    const ex = { pageCount: 1, pages: [{ page: 1, text: "SEGREDO", items: [{ text: "SEGREDO", x: 1, y: 2 }] }] };
    const failed: ParseOutcome = { ok: false, error: itauError("UNSUPPORTED_LAYOUT") };
    const base = JSON.parse(serializeParseReport(buildParseReport(ex, failed, { includeText: true })));
    const withText = { ...base, includesText: true, pages: [{ ...base.pages[0], text: "SEGREDO", items: [{ ...base.pages[0].items[0], text: "SEGREDO" }] }] };
    expect(parseReportSchema.safeParse(withText).success).toBe(false);
  });
});
