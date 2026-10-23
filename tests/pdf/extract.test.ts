import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PdfExtractionError, extractPdfText, tryExtractPdfText } from "../../src/pdf/index.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD } from "../fixtures/synthetic/build.mjs";

const PASSWORD: string = USER_PASSWORD;
const fixturePath = fileURLToPath(new URL("../fixtures/synthetic/synthetic-invoice.pdf", import.meta.url));
const fixture = () => new Uint8Array(readFileSync(fixturePath));

async function codeOf(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(PdfExtractionError);
  return (e as PdfExtractionError).code;
}

async function plainPdf(text: string | null): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  if (text) page.drawText(text, { x: 20, y: 150, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  return doc.save();
}

afterEach(() => vi.restoreAllMocks());

describe("extractPdfText - fixture sintética protegida", () => {
  it("extrai texto por página com proveniência e posições (bytes e caminho)", async () => {
    for (const input of [fixture(), fixturePath]) {
      const r = await extractPdfText(input, { password: PASSWORD });
      expect(r.pageCount).toBe(1);
      expect(r.pages[0]?.page).toBe(1);
      expect(r.pages[0]?.text).toContain("CAFE DELTA FICTICIO 0,01");
      expect(r.pages[0]?.items.length).toBeGreaterThan(5);
      expect(r.pages[0]?.items.every((i) => Number.isFinite(i.x) && Number.isFinite(i.y))).toBe(true);
    }
  });

  it("aceita senha por provedor (síncrono e assíncrono)", async () => {
    expect((await extractPdfText(fixture(), { password: () => PASSWORD })).pageCount).toBe(1);
    expect((await extractPdfText(fixture(), { password: async () => PASSWORD })).pageCount).toBe(1);
  });

  it("não destaca o buffer do chamador", async () => {
    const bytes = fixture();
    await extractPdfText(bytes, { password: PASSWORD });
    expect(bytes.byteLength).toBeGreaterThan(0);
    await extractPdfText(bytes, { password: PASSWORD });
  });

  it("senha ausente => PASSWORD_REQUIRED; errada => PASSWORD_INCORRECT", async () => {
    expect(await codeOf(extractPdfText(fixture()))).toBe("PASSWORD_REQUIRED");
    expect(await codeOf(extractPdfText(fixture(), { password: () => undefined }))).toBe("PASSWORD_REQUIRED");
    expect(await codeOf(extractPdfText(fixture(), { password: "errada-123" }))).toBe("PASSWORD_INCORRECT");
  });

  it("união discriminada sem exceção", async () => {
    const ok = await tryExtractPdfText(fixture(), { password: PASSWORD });
    expect(ok.ok).toBe(true);
    const bad = await tryExtractPdfText(fixture(), { password: "x" });
    expect(bad).toEqual({
      ok: false,
      error: { code: "PASSWORD_INCORRECT", message: "A senha informada não abre o PDF." },
    });
  });
});

describe("documentos inválidos", () => {
  it("arquivo truncado => CORRUPT_DOCUMENT", async () => {
    const b = fixture();
    expect(await codeOf(extractPdfText(b.slice(0, Math.floor(b.length / 3)), { password: PASSWORD }))).toBe(
      "CORRUPT_DOCUMENT",
    );
  });

  it("bytes aleatórios, vazio e caminho inexistente => CORRUPT_DOCUMENT", async () => {
    let seed = 12345;
    const rnd = new Uint8Array(2048).map(() => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 255);
    expect(await codeOf(extractPdfText(rnd))).toBe("CORRUPT_DOCUMENT");
    expect(await codeOf(extractPdfText(new Uint8Array(0)))).toBe("CORRUPT_DOCUMENT");
    expect(await codeOf(extractPdfText("Z:/nao/existe.pdf"))).toBe("CORRUPT_DOCUMENT");
  });

  it("PDF sem texto => NO_TEXT_LAYER; limiar configurável", async () => {
    expect(await codeOf(extractPdfText(await plainPdf(null)))).toBe("NO_TEXT_LAYER");
    const withText = await plainPdf("Texto sintetico de teste curto");
    expect((await extractPdfText(withText)).pages[0]?.text).toContain("Texto sintetico de teste curto");
    expect(await codeOf(extractPdfText(withText, { limits: { minTextChars: 1000 } }))).toBe("NO_TEXT_LAYER");
  });
});

describe("PDF de ferramenta independente (pdf-lib, sem dados reais)", () => {
  it("extrai texto e posição", async () => {
    const r = await extractPdfText(await plainPdf("Linha sintetica independente 1,23"));
    expect(r.pages[0]?.text).toContain("Linha sintetica independente 1,23");
    expect(r.pages[0]?.items[0]?.y).toBeCloseTo(150, 0);
  });

  it("múltiplas páginas preservam o localizador", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const t of ["Pagina um sintetica", "Pagina dois sintetica"]) {
      doc.addPage([300, 200]).drawText(t, { x: 10, y: 100, size: 12, font });
    }
    const r = await extractPdfText(await doc.save());
    expect(r.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(r.pages[1]?.text).toContain("dois");
  });
});

describe("limites", () => {
  it("bytes (entrada e caminho) => LIMIT_EXCEEDED", async () => {
    const opts = { password: PASSWORD, limits: { maxBytes: 100 } };
    for (const input of [fixture(), fixturePath]) {
      const e = await extractPdfText(input, opts).catch((x: PdfExtractionError) => x);
      expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "bytes" });
    }
  });

  it("páginas => LIMIT_EXCEEDED", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 3; i++) doc.addPage().drawText("Pagina sintetica de teste", { x: 10, y: 100, size: 12, font });
    const e = await extractPdfText(await doc.save(), { limits: { maxPages: 2 } }).catch((x: PdfExtractionError) => x);
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "pages" });
  });

  it("timeout => LIMIT_EXCEEDED", async () => {
    const e = await extractPdfText(fixture(), { password: async () => (await new Promise((r) => setTimeout(r, 100)), PASSWORD), limits: { timeoutMs: 5 } }).catch(
      (x: PdfExtractionError) => x,
    );
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "timeout" });
  });
});

describe("sigilo, logs e disco", () => {
  const SECRETS = [PASSWORD, "errada-123", "CAFE DELTA", "LOJA ALFA", "9.990"];

  it("não emite console/stdout/stderr e erros não vazam senha nem conteúdo", async () => {
    const out: string[] = [];
    const grab = (...a: unknown[]) => void out.push(a.map(String).join(" "));
    for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation(grab);
    vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((c: unknown) => (out.push(String(c)), true));

    const messages: string[] = [];
    const attempts: Array<[Uint8Array | string, string | undefined]> = [
      [fixture(), PASSWORD],
      [fixture(), "errada-123"],
      [fixture(), undefined],
      [fixture().slice(0, 500), PASSWORD],
      [await plainPdf(null), undefined],
      [fixturePath, "errada-123"],
    ];
    for (const [input, password] of attempts) {
      const r = await tryExtractPdfText(input, password === undefined ? {} : { password });
      if (!r.ok) messages.push(r.error.message);
    }
    expect(messages.length).toBe(5);
    expect(out).toEqual([]);
    for (const m of messages) for (const s of SECRETS) expect(m).not.toContain(s);
    expect(messages.join()).not.toContain(fixturePath);
  });

  it("não cria arquivos no diretório temporário nem no diretório de trabalho", async () => {
    const snap = () => [readdirSync(tmpdir()).length, readdirSync(process.cwd()).sort().join("|")];
    const before = snap();
    await extractPdfText(fixture(), { password: PASSWORD });
    await extractPdfText(fixture(), { password: "x" }).catch(() => undefined);
    expect(snap()).toEqual(before);
  });

  it("o módulo não importa APIs de escrita, rede ou processo filho", () => {
    const src = ["errors.ts", "extract.ts"]
      .map((f) => readFileSync(fileURLToPath(new URL(`../../src/pdf/${f}`, import.meta.url)), "utf8"))
      .join("\n");
    expect(src).not.toMatch(/writeFile|appendFile|createWriteStream|mkdtemp|child_process|node:http|node:https|fetch\(|console\./);
    expect(src).not.toMatch(/process\.argv/);
  });
});
describe("configuração de limites", () => {
  const bad = [0, -1, NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, "10" as unknown as number, null as unknown as number];
  it.each(["maxBytes", "maxPages", "timeoutMs", "minTextChars"] as const)("%s inválido => INVALID_CONFIG", async (key) => {
    for (const v of bad) {
      expect(await codeOf(extractPdfText(fixture(), { password: PASSWORD, limits: { [key]: v } }))).toBe(
        "INVALID_CONFIG",
      );
    }
  });

  it("valor undefined usa o padrão; positivos inteiros são aceitos", async () => {
    const r = await extractPdfText(fixture(), {
      password: PASSWORD,
      limits: { maxBytes: undefined, maxPages: 5, timeoutMs: 20000, minTextChars: 1 },
    });
    expect(r.pageCount).toBe(1);
  });

  it("tryExtractPdfText devolve INVALID_CONFIG sem exceção", async () => {
    const r = await tryExtractPdfText(fixture(), { limits: { maxPages: 0 } });
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID_CONFIG" } });
  });
});

describe("senha vazia", () => {
  it("'' e provedor retornando '' em PDF protegido não abrem (nunca tratado como correto)", async () => {
    for (const password of ["", () => "", async () => ""] as const) {
      const code = await codeOf(extractPdfText(fixture(), { password }));
      expect(["PASSWORD_REQUIRED", "PASSWORD_INCORRECT"]).toContain(code);
    }
  });

  it("'' em PDF sem proteção funciona", async () => {
    const r = await extractPdfText(await plainPdf("Texto sintetico de teste longo"), { password: "" });
    expect(r.pageCount).toBe(1);
  });
});

describe("erros internos não vazam", () => {
  const SECRET = "SEGREDO-INTERNO-123";

  it("provedor que lança com mensagem sensível: sem message/cause/stack/serialização com o segredo", async () => {
    const boom = new Error(`falha ${SECRET} ${PASSWORD}`);
    const e = (await extractPdfText(fixture(), {
      password: () => {
        throw boom;
      },
    }).catch((x: unknown) => x)) as PdfExtractionError;
    expect(e).toBeInstanceOf(PdfExtractionError);
    expect(e.cause).toBeUndefined();
    expect("cause" in e).toBe(false);
    const dump = [e.message, e.stack ?? "", JSON.stringify(e), JSON.stringify(e, Object.getOwnPropertyNames(e)), String(e)].join("\n");
    expect(dump).not.toContain(SECRET);
    expect(dump).not.toContain(PASSWORD);
  });

  it("provedor assíncrono que rejeita com segredo também é sanitizado", async () => {
    const r = await tryExtractPdfText(fixture(), { password: async () => Promise.reject(new Error(SECRET)) });
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(r.ok).toBe(false);
  });
});