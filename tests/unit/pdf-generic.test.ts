// Testes independentes FAT-006 (fase generica, PDFs sinteticos). Nao declara compatibilidade
// com faturas Itau reais. Resultados esperados escritos a mao, sem depender do parser.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PdfExtractionError, extractPdfText, tryExtractPdfText } from "../../src/pdf/index.js";
// @ts-expect-error modulo .mjs sem tipos
import { USER_PASSWORD } from "../fixtures/synthetic/build.mjs";

const PASSWORD: string = USER_PASSWORD;
const WRONG = "senha-errada-ficticia-xyz";
const fixture = () =>
  new Uint8Array(readFileSync(fileURLToPath(new URL("../fixtures/synthetic/synthetic-invoice.pdf", import.meta.url))));
// Subpasta propria (nao toca o nivel superior de tmpdir/cwd, que outro teste inspeciona).
const TMP = fileURLToPath(new URL("./.tmp-pdf-generic/", import.meta.url));

beforeAll(() => mkdirSync(TMP, { recursive: true }));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

async function pdfWithPages(texts: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of texts) doc.addPage([300, 200]).drawText(t, { x: 20, y: 150, size: 12, font });
  return doc.save();
}

async function failure(p: Promise<unknown>): Promise<PdfExtractionError> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(PdfExtractionError);
  return e as PdfExtractionError;
}

describe("PDF generico: senha", () => {
  it("correta abre; ausente e errada falham com codigos distintos", async () => {
    expect((await extractPdfText(fixture(), { password: PASSWORD })).pages[0]?.text).toContain("LOJA ALFA FICTICIA");
    expect((await failure(extractPdfText(fixture()))).code).toBe("PASSWORD_REQUIRED");
    expect((await failure(extractPdfText(fixture(), { password: WRONG }))).code).toBe("PASSWORD_INCORRECT");
  });

  it("valores do golden manual (expected.json) aparecem no texto extraido", async () => {
    const expected = JSON.parse(
      readFileSync(fileURLToPath(new URL("../fixtures/synthetic/expected.json", import.meta.url)), "utf8"),
    ) as { transactions: { description: string }[] };
    const text = (await extractPdfText(fixture(), { password: PASSWORD })).pages.map((p) => p.text).join("\n");
    for (const t of expected.transactions) expect(text).toContain(t.description);
  });

  it("PDF sem senha abre com e sem senha informada", async () => {
    const pdf = await pdfWithPages(["Texto simples sem protecao pagina um"]);
    for (const opts of [{}, { password: PASSWORD }]) {
      const r = await extractPdfText(pdf, opts);
      expect(r.pageCount).toBe(1);
      expect(r.pages[0]?.text).toBe("Texto simples sem protecao pagina um");
    }
  });
});

describe("PDF generico: entradas malformadas", () => {
  it("zero bytes (buffer e arquivo) e truncamentos => CORRUPT_DOCUMENT", async () => {
    const empty = TMP + "empty.pdf";
    writeFileSync(empty, new Uint8Array(0));
    expect((await failure(extractPdfText(new Uint8Array(0)))).code).toBe("CORRUPT_DOCUMENT");
    expect((await failure(extractPdfText(empty))).code).toBe("CORRUPT_DOCUMENT");
    const plain = await pdfWithPages(["Texto simples sem protecao pagina um"]);
    for (const cut of [1, 8, 40, Math.floor(plain.length / 2), plain.length - 40]) {
      const r = await tryExtractPdfText(plain.subarray(0, cut), { password: PASSWORD });
      expect(r.ok, `corte ${cut}`).toBe(false);
      if (!r.ok) expect(["CORRUPT_DOCUMENT", "NO_TEXT_LAYER"]).toContain(r.error.code);
    }
    const enc = fixture();
    const r = await tryExtractPdfText(enc.subarray(0, Math.floor(enc.length / 2)), { password: PASSWORD });
    expect(r.ok).toBe(false);
  });

  it("sem camada textual: pagina em branco e so espacos => NO_TEXT_LAYER", async () => {
    expect((await failure(extractPdfText(await pdfWithPages([""])))).code).toBe("NO_TEXT_LAYER");
    expect((await failure(extractPdfText(await pdfWithPages(["        "])))).code).toBe("NO_TEXT_LAYER");
  });
});

describe("PDF generico: limites exatos", () => {
  it("bytes: exatamente no limite passa; +1 falha (buffer e arquivo)", async () => {
    const pdf = await pdfWithPages(["Texto simples sem protecao pagina um"]);
    const path = TMP + "limit.pdf";
    writeFileSync(path, pdf);
    for (const input of [pdf, path]) {
      const ok = await extractPdfText(input, { limits: { maxBytes: pdf.length } });
      expect(ok.pageCount).toBe(1);
      const e = await failure(extractPdfText(input, { limits: { maxBytes: pdf.length - 1 } }));
      expect([e.code, e.limit]).toEqual(["LIMIT_EXCEEDED", "bytes"]);
    }
  });

  it("paginas: N passa; N+1 falha", async () => {
    const pdf = await pdfWithPages(["pagina um aaaa", "pagina dois bbbb", "pagina tres cccc"]);
    expect((await extractPdfText(pdf, { limits: { maxPages: 3 } })).pageCount).toBe(3);
    const e = await failure(extractPdfText(pdf, { limits: { maxPages: 2 } }));
    expect([e.code, e.limit]).toEqual(["LIMIT_EXCEEDED", "pages"]);
  });
});

describe("PDF generico: timeout e cancelamento", () => {
  it("timeout curto com provedor que so termina apos o abort => LIMIT_EXCEEDED/timeout, sem esperar o provedor", async () => {
    let sawAbort = false;
    const r = await tryExtractPdfText(fixture(), {
      password: ({ signal }) =>
        new Promise<string>((resolve) => {
          signal.addEventListener("abort", () => {
            sawAbort = true;
            resolve(PASSWORD);
          });
        }),
      limits: { timeoutMs: 1 },
    });
    expect(r).toEqual({
      ok: false,
      error: { code: "LIMIT_EXCEEDED", message: expect.not.stringContaining(PASSWORD) },
    });
    expect(sawAbort).toBe(true);
  });

  it("limite de timeout invalido => INVALID_CONFIG", async () => {
    for (const timeoutMs of [0, -1, 1.5, Number.NaN]) {
      expect((await failure(extractPdfText(fixture(), { limits: { timeoutMs } }))).code).toBe("INVALID_CONFIG");
    }
  });
});

describe("PDF generico: proveniencia por pagina", () => {
  it("5 paginas com texto distinto mantem page 1-based e ordem", async () => {
    const texts = ["alfa um", "beta dois", "gama tres", "delta quatro", "epsilon cinco"];
    const r = await extractPdfText(await pdfWithPages(texts), { limits: { minTextChars: 5 } });
    expect(r.pageCount).toBe(5);
    expect(r.pages.map((p) => p.page)).toEqual([1, 2, 3, 4, 5]);
    expect(r.pages.map((p) => p.text)).toEqual(texts);
    expect(r.pages[2]?.items.map((i) => i.text).join(" ")).toBe("gama tres");
  });
});

describe("PDF generico: sigilo", () => {
  it("message/stack/JSON/stdout/stderr nao contem senha nem conteudo, em todos os modos de falha", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errl = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const secrets = [PASSWORD, WRONG, "LOJA ALFA", "FICTICI", "Texto simples"];
    const plain = await pdfWithPages(["Texto simples sem protecao pagina um"]);
    const attempts: Array<() => Promise<unknown>> = [
      () => extractPdfText(fixture()),
      () => extractPdfText(fixture(), { password: WRONG }),
      () => extractPdfText(plain.subarray(0, 60), { password: PASSWORD }),
      () => extractPdfText(plain, { limits: { maxBytes: 10 } }),
      () => extractPdfText(plain, { limits: { minTextChars: 1000 } }),
      () => extractPdfText(fixture(), { password: () => { throw new Error(`falha ${PASSWORD}`); } }),
    ];
    for (const a of attempts) {
      const e = await failure(a());
      const blob = [e.message, e.stack ?? "", JSON.stringify(e), String(e), JSON.stringify(Object.getOwnPropertyNames(e))].join("\n");
      for (const s of secrets) expect(blob).not.toContain(s);
      expect((e as { cause?: unknown }).cause).toBeUndefined();
    }
    const tried = await tryExtractPdfText(fixture(), { password: WRONG });
    for (const s of secrets) expect(JSON.stringify(tried)).not.toContain(s);
    await extractPdfText(fixture(), { password: PASSWORD });
    for (const spy of [out, err, log, errl, warn]) expect(spy).not.toHaveBeenCalled();
  });
});