import { open } from "node:fs/promises";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentLoadingTask } from "pdfjs-dist/types/src/display/api.js";
import { PdfExtractionError, type PdfErrorCode } from "./errors.js";

/**
 * Extração textual genérica de PDF, local e somente leitura. Não contém regras de
 * nenhuma instituição. Não grava arquivos, não usa rede e não registra logs.
 */

/**
 * Provedor de senha. Recebe o `signal` de cancelamento (timeout). Uma Promise do provedor não é
 * interrompível: se ele ignorar o signal, o resultado tardio é descartado sem criar tarefa.
 */
export type PasswordProvider =
  | string
  | ((ctx: { signal: AbortSignal }) => string | undefined | Promise<string | undefined>);

export interface ExtractLimits {
  /** Tamanho máximo do PDF em bytes. Padrão: 20 MiB. */
  maxBytes: number;
  /** Número máximo de páginas. Padrão: 100. */
  maxPages: number;
  /** Tempo máximo total em ms. Padrão: 30000. */
  timeoutMs: number;
  /** Mínimo de caracteres não-brancos no documento para haver camada textual. Padrão: 20. */
  minTextChars: number;
}

export const DEFAULT_LIMITS: Readonly<ExtractLimits> = {
  maxBytes: 20 * 1024 * 1024,
  maxPages: 100,
  timeoutMs: 30_000,
  minTextChars: 20,
};

export interface ExtractOptions {
  /** Senha em tempo de execução (valor ou provedor). Nunca vem de argv e nunca é registrada. */
  password?: PasswordProvider;
  limits?: { [K in keyof ExtractLimits]?: ExtractLimits[K] | undefined };
}

export interface TextItem {
  text: string;
  /** Posição na página em unidades PDF (origem no canto inferior esquerdo). */
  x: number;
  y: number;
}

export interface PageText {
  /** Localizador de proveniência: página 1-based. */
  page: number;
  text: string;
  items: TextItem[];
}

export interface ExtractedPdf {
  pageCount: number;
  pages: PageText[];
}

export type PdfInput = Uint8Array | string;

function mapError(e: unknown): PdfExtractionError {
  if (e instanceof PdfExtractionError) return e;
  const name = (e as { name?: string } | null)?.name;
  const code = (e as { code?: number } | null)?.code;
  let mapped: PdfErrorCode = "CORRUPT_DOCUMENT";
  if (name === "PasswordException") {
    // pdfjs: 1 = NEED_PASSWORD, 2 = INCORRECT_PASSWORD
    mapped = code === 2 ? "PASSWORD_INCORRECT" : "PASSWORD_REQUIRED";
  }
  // Erro novo e sem `cause`: o original (que pode conter dados sensíveis) é descartado.
  return new PdfExtractionError(mapped);
}

function resolveLimits(partial: ExtractOptions["limits"]): ExtractLimits {
  const limits: ExtractLimits = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(DEFAULT_LIMITS) as Array<keyof ExtractLimits>) {
    const v = partial?.[key];
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) {
      throw new PdfExtractionError("INVALID_CONFIG");
    }
    limits[key] = v;
  }
  return limits;
}

const CHUNK = 64 * 1024;

/** Lê o arquivo com no máximo maxBytes+1 bytes; não depende de stat (sem corrida). */
async function readLimited(path: string, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  let handle;
  try {
    handle = await open(path, "r");
  } catch {
    throw new PdfExtractionError("CORRUPT_DOCUMENT");
  }
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= maxBytes) {
      if (signal.aborted) throw new PdfExtractionError("LIMIT_EXCEEDED", "timeout");
      const want = Math.min(CHUNK, maxBytes + 1 - total);
      const buf = Buffer.allocUnsafe(want);
      const { bytesRead } = await handle.read(buf, 0, want, null);
      if (bytesRead === 0) break;
      chunks.push(bytesRead === want ? buf : buf.subarray(0, bytesRead));
      total += bytesRead;
    }
    if (total > maxBytes) throw new PdfExtractionError("LIMIT_EXCEEDED", "bytes");
    return new Uint8Array(Buffer.concat(chunks, total));
  } catch (e) {
    throw e instanceof PdfExtractionError ? e : new PdfExtractionError("CORRUPT_DOCUMENT");
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function loadBytes(input: PdfInput, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  if (typeof input === "string") return readLimited(input, maxBytes, signal);
  if (input.byteLength > maxBytes) throw new PdfExtractionError("LIMIT_EXCEEDED", "bytes");
  // Cópia: o pdfjs pode transferir/destacar o buffer recebido.
  return new Uint8Array(input);
}

/** Estado compartilhado para cancelamento: o timeout destrói a tarefa do pdfjs. */
interface Ctx {
  controller: AbortController;
  task: PDFDocumentLoadingTask | undefined;
}

async function destroyTask(ctx: Ctx): Promise<void> {
  const task = ctx.task;
  ctx.task = undefined;
  if (task) await task.destroy().catch(() => undefined);
}

async function run(
  bytes: Uint8Array,
  password: string | undefined,
  limits: ExtractLimits,
  ctx: Ctx,
): Promise<ExtractedPdf> {
  const timedOut = () => new PdfExtractionError("LIMIT_EXCEEDED", "timeout");
  if (ctx.controller.signal.aborted) throw timedOut();
  const task = pdfjs.getDocument({
    data: bytes,
    ...(password !== undefined ? { password } : {}),
    verbosity: 0,
    useWorkerFetch: false,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    stopAtErrors: false,
  });
  ctx.task = task;
  try {
    const doc = await task.promise;
    if (ctx.controller.signal.aborted) throw timedOut();
    if (doc.numPages > limits.maxPages) throw new PdfExtractionError("LIMIT_EXCEEDED", "pages");
    const pages: PageText[] = [];
    let chars = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      if (ctx.controller.signal.aborted) throw timedOut();
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const items: TextItem[] = [];
      let text = "";
      let lastY: number | undefined;
      for (const it of content.items) {
        if (!("str" in it) || it.str === "") continue;
        const x = it.transform[4] as number;
        const y = it.transform[5] as number;
        if (lastY !== undefined && Math.abs(y - lastY) > 1) text += "\n";
        else if (lastY !== undefined) text += " ";
        text += it.str;
        lastY = y;
        items.push({ text: it.str, x, y });
        chars += it.str.replace(/\s/g, "").length;
      }
      pages.push({ page: n, text, items });
      page.cleanup();
    }
    if (ctx.controller.signal.aborted) throw timedOut();
    if (chars < limits.minTextChars) throw new PdfExtractionError("NO_TEXT_LAYER");
    return { pageCount: doc.numPages, pages };
  } finally {
    await destroyTask(ctx);
  }
}
/**
 * Abre o PDF (bytes ou caminho local) com a senha fornecida e extrai o texto por página.
 * Lança `PdfExtractionError` com `code` tipado; mensagens nunca contêm senha ou conteúdo.
 */
export async function extractPdfText(input: PdfInput, options: ExtractOptions = {}): Promise<ExtractedPdf> {
  const limits = resolveLimits(options.limits);
  const ctx: Ctx = { controller: new AbortController(), task: undefined };
  let timer: NodeJS.Timeout | undefined;
  const work = (async () => {
    const { signal } = ctx.controller;
    const bytes = await loadBytes(input, limits.maxBytes, signal);
    const pw = typeof options.password === "function" ? await options.password({ signal }) : options.password;
    return run(bytes, pw, limits, ctx);
  })();
  work.catch(() => undefined); // evita rejeição não tratada se o timeout vencer
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctx.controller.abort();
      void destroyTask(ctx); // cancela de fato o parsing em andamento
      reject(new PdfExtractionError("LIMIT_EXCEEDED", "timeout"));
    }, limits.timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } catch (e) {
    throw mapError(e);
  } finally {
    clearTimeout(timer);
    ctx.controller.abort(); // nenhuma etapa pendente pode criar/manter recursos
    await destroyTask(ctx);
  }
}
export type ExtractResult =
  | { ok: true; value: ExtractedPdf }
  | { ok: false; error: { code: PdfErrorCode; message: string } };

/** Variante sem exceção: união discriminada por `ok`. */
export async function tryExtractPdfText(input: PdfInput, options: ExtractOptions = {}): Promise<ExtractResult> {
  try {
    return { ok: true, value: await extractPdfText(input, options) };
  } catch (e) {
    const err = mapError(e);
    return { ok: false, error: { code: err.code, message: err.message } };
  }
}