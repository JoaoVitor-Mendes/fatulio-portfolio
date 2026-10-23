import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD, buildExpected, buildPdf } from "./build.mjs";

const path = (f: string) => fileURLToPath(new URL(f, import.meta.url));
const read = (f: string) => readFileSync(path(f));
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

async function open(password?: string) {
  const data = new Uint8Array(read("synthetic-invoice.pdf"));
  return pdfjs.getDocument({ data, password, verbosity: 0 }).promise;
}

describe("fixture sintética protegida", () => {
  it("abre com a senha fictícia correta e expõe metadado synthetic-only", async () => {
    const doc = await open(USER_PASSWORD);
    expect(doc.numPages).toBe(1);
    const meta = await doc.getMetadata();
    expect((meta.info as Record<string, string>).Keywords).toBe("synthetic-only");
    const page = await doc.getPage(1);
    const tc = await page.getTextContent();
    const text = tc.items.map((i) => ("str" in i ? i.str : "")).join("\n");
    expect(text).toContain("NAO REPRESENTA O ITAU REAL");
    expect(text).toContain("LANCAMENTOS SEM CARTAO IDENTIFICADO");
    expect(text).toContain("CAFE DELTA FICTICIO 0,01");
    await doc.loadingTask.destroy();
  });

  it("falha sem senha e com senha errada, sem vazar a senha na mensagem", async () => {
    for (const pw of [undefined, "senha-errada"]) {
      const err = await open(pw).then(
        () => null,
        (e: unknown) => e as { name: string; message: string },
      );
      expect(err?.name).toBe("PasswordException");
      expect(err?.message).not.toContain(USER_PASSWORD);
    }
  });

  it("hashes conferem com SHA256SUMS e com o hash gravado em expected.json", () => {
    const sums = read("SHA256SUMS").toString("utf8");
    expect(sums).toContain(`${sha(read("synthetic-invoice.pdf"))}  synthetic-invoice.pdf`);
    expect(sums).toContain(`${sha(read("expected.json"))}  expected.json`);
    const expected = JSON.parse(read("expected.json").toString("utf8"));
    expect(expected.pdfSha256).toBe(sha(read("synthetic-invoice.pdf")));
    const readme = readFileSync(path("README.md"), "utf8");
    expect(readme).toContain(expected.pdfSha256);
    expect(readme).toContain(sha(read("expected.json")));
  });

  it("o gerador reproduz os arquivos versionados byte a byte", () => {
    const pdf = buildPdf() as Buffer;
    expect(sha(pdf)).toBe(sha(read("synthetic-invoice.pdf")));
    expect(`${JSON.stringify(buildExpected(pdf), null, 2)}\n`).toBe(read("expected.json").toString("utf8"));
  });

  it("referência: centavos inteiros, linha sem cartão ausente, pagamento fora do consumo", () => {
    const e = JSON.parse(read("expected.json").toString("utf8"));
    expect(e.syntheticOnly).toBe(true);
    expect(e.disclaimer).toContain("NAO REPRESENTA O ITAU REAL");
    for (const t of e.transactions) expect(Number.isInteger(t.amountCents)).toBe(true);
    expect(e.transactions.filter((t: { cardLastFour: string | null }) => t.cardLastFour === null)).toHaveLength(1);
    expect(new Set(e.transactions.map((t: { cardLastFour: string | null }) => t.cardLastFour))).toEqual(
      new Set(["1111", "2222", null]),
    );
    expect(e.summary).toEqual({ purchasesCents: 31886, refundsCents: -2000, paymentsCents: -50000, totalCents: 29886 });
  });

  it("referência não depende de parser: gerador não importa pdfjs e o teste não grava referência", () => {
    const gen = [read("build.mjs"), read("generate.mjs")].map((b) => b.toString("utf8")).join("\n");
    expect(gen).not.toMatch(/pdfjs|pdf-parse|pdf2json|unpdf/);
    const self = readFileSync(fileURLToPath(import.meta.url), "utf8");
    expect(self).not.toContain(["write", "FileSync"].join(""));
  });
});