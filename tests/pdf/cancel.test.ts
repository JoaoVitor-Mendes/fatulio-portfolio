import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ tasks: [] as Array<{ destroy: ReturnType<typeof vi.fn> }> }));

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", async (orig) => {
  const actual = await orig<typeof import("pdfjs-dist/legacy/build/pdf.mjs")>();
  return {
    ...actual,
    getDocument: (...args: Parameters<typeof actual.getDocument>) => {
      const task = actual.getDocument(...args);
      const real = task.destroy.bind(task);
      task.destroy = vi.fn(() => real());
      h.tasks.push(task as unknown as { destroy: ReturnType<typeof vi.fn> });
      return task;
    },
  };
});

// stat devolve 0: se o código dependesse de stat, o limite de bytes seria burlado.
vi.mock("node:fs/promises", async (orig) => {
  const actual = await orig<typeof import("node:fs/promises")>();
  return { ...actual, stat: async () => ({ size: 0 }) };
});

import { extractPdfText, PdfExtractionError } from "../../src/pdf/index.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD } from "../fixtures/synthetic/build.mjs";

const fixturePath = fileURLToPath(new URL("../fixtures/synthetic/synthetic-invoice.pdf", import.meta.url));

async function manyPages(n: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) doc.addPage().drawText(`Pagina sintetica numero ${i}`, { x: 10, y: 100, size: 12, font });
  return doc.save();
}

describe("cancelamento e limpeza", () => {
  it("timeout durante a extração destrói a tarefa do pdfjs", async () => {
    const bytes = await manyPages(150);
    h.tasks.length = 0;
    const e = await extractPdfText(bytes, { limits: { timeoutMs: 1, maxPages: 1000 } }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(PdfExtractionError);
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "timeout" });
    expect(h.tasks.length).toBe(1);
    expect(h.tasks[0]?.destroy).toHaveBeenCalled();
  });

  it("timeout antes de abrir o documento não cria tarefa depois do cancelamento", async () => {
    h.tasks.length = 0;
    const e = await extractPdfText(readFileSync(fixturePath), {
      password: async () => (await new Promise((r) => setTimeout(r, 80)), USER_PASSWORD as string),
      limits: { timeoutMs: 5 },
    }).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "timeout" });
    await new Promise((r) => setTimeout(r, 150));
    expect(h.tasks.length).toBe(0);
  });

  it.each([
    ["sucesso", fixturePath, USER_PASSWORD as string],
    ["senha errada", fixturePath, "errada"],
  ])("destrói a tarefa em %s", async (_n, input, password) => {
    h.tasks.length = 0;
    await extractPdfText(input, { password }).catch(() => undefined);
    expect(h.tasks.length).toBe(1);
    expect(h.tasks[0]?.destroy).toHaveBeenCalled();
  });

  it("limite de bytes por caminho não depende de stat (stat mockado retorna 0)", async () => {
    const e = await extractPdfText(fixturePath, { password: USER_PASSWORD, limits: { maxBytes: 100 } }).catch(
      (x: unknown) => x,
    );
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "bytes" });
    // exatamente no limite passa; um byte a menos falha
    const size = readFileSync(fixturePath).length;
    await expect(
      extractPdfText(fixturePath, { password: USER_PASSWORD, limits: { maxBytes: size } }),
    ).resolves.toMatchObject({ pageCount: 1 });
    await expect(
      extractPdfText(fixturePath, { password: USER_PASSWORD, limits: { maxBytes: size - 1 } }),
    ).rejects.toMatchObject({ code: "LIMIT_EXCEEDED", limit: "bytes" });
  });
});