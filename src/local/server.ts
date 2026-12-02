import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { join } from "node:path";
import { BackupService } from "../backup/service.js";
import { backupIdSchema } from "../backup/schema.js";
import { InvoiceLibrary } from "./library.js";
import { LocalError, type LocalErrorCode } from "./errors.js";
import { importInvoice, publicError } from "./import.js";
import { CategoryRepository } from "../categories/repository.js";
import { buildDashboard, dashboardFiltersSchema } from "../analytics/dashboard.js";
import { LocalAuth } from "../auth/session.js";
import { generateRecoveryCode, passwordSchema, recoverPassword, recoveryCodeSchema } from "../auth/credentials.js";

export const MAX_REQUEST_BYTES = 28 * 1024 * 1024;
const uploadSchema = z.strictObject({ pdf: z.string().min(4), password: z.string().max(256).optional() });
const assets = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "text/javascript; charset=utf-8" }],
  ["/style.css", { file: "style.css", type: "text/css; charset=utf-8" }],
  ["/dashboard.js", { file: "dashboard.js", type: "text/javascript; charset=utf-8" }],
  ["/importer.js", { file: "importer.js", type: "text/javascript; charset=utf-8" }],
  ["/backups.js", { file: "backups.js", type: "text/javascript; charset=utf-8" }],
]);
function headers(response: ServerResponse): void {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
}
function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}
async function body(request: IncomingMessage, maximum = MAX_REQUEST_BYTES, limitCode: LocalErrorCode = "TOO_LARGE"): Promise<unknown> {
  if (request.headers["content-type"] !== "application/json") throw new LocalError("INVALID_INPUT");
  const length = request.headers["content-length"];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maximum)) throw new LocalError(limitCode);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const fail = (error: Error) => { request.pause(); reject(error); };
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maximum) { fail(new LocalError(limitCode)); return; }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(new LocalError("INVALID_INPUT")); }
    });
    request.on("error", () => reject(new LocalError("INVALID_INPUT")));
    request.on("aborted", () => reject(new LocalError("INVALID_INPUT")));
  });
}

export async function startLocalServer(options: { root: string; port?: number; recoveryRoot?: string; auth?: { directory: string; now?: () => number }; production?: { origin: string } }) {
  if (options.production) {
    const canonical = new URL(options.production.origin);
    if (!options.auth || canonical.protocol !== "https:" || canonical.origin !== options.production.origin || canonical.username || canonical.password) throw new LocalError("AUTH_CONFIG");
  }
  const auth = options.auth ? new LocalAuth(options.auth.directory, options.auth.now) : null;
  if (auth) await auth.initialize();
  const library = new InvoiceLibrary(options.root);
  const categories = new CategoryRepository(library);
  const backups = new BackupService(library, categories, options.recoveryRoot ?? join(options.root, ".recovery"));
  let writers = 0, recovering = false;
  const write = async <T>(action: () => Promise<T>): Promise<T> => {
    if (recovering) throw new LocalError("BUSY");
    writers++;
    try { return await action(); } finally { writers--; }
  };
  const recover = async <T>(action: () => Promise<T>): Promise<T> => {
    if (recovering || writers) throw new LocalError("BUSY");
    recovering = true;
    try { return await action(); } finally { recovering = false; }
  };
  const session = randomBytes(32).toString("hex");
  let authority = "";
  let cookieName = "";
  let importing = false;
  const server = createServer((request, response) => {
    headers(response);
    void (async () => {
      const origin = options.production?.origin ?? `http://${authority}`;
      const path = request.url ?? "";
      const entryNavigation = options.production !== undefined && request.method === "GET" &&
        (path === "/" || path === "/login") &&
        request.headers["sec-fetch-mode"] === "navigate" && request.headers["sec-fetch-dest"] === "document";
      if (request.headers.host !== authority ||
        (request.headers.origin !== undefined && request.headers.origin !== origin) ||
        (request.headers["sec-fetch-site"] === "cross-site" && !entryNavigation)) throw new LocalError("FORBIDDEN");
      if (path.includes("?") || path.includes("#")) throw new LocalError("INVALID_INPUT");
      if (options.production && request.method === "GET" && path === "/health/ready") {
        json(response, 200, { ready: true }); return;
      }
      const cookieValues = (request.headers.cookie ?? "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${cookieName}=`));
      const token = cookieValues.length === 1 ? cookieValues[0]!.slice(cookieName.length + 1) : "";
      const setCookie = (value: string, maxAge?: number) => response.setHeader("Set-Cookie", `${cookieName}=${value}; HttpOnly; SameSite=Strict; Path=/${maxAge === undefined ? "" : `; Max-Age=${maxAge}`}${options.production ? "; Secure" : ""}`);
      if (auth && request.method === "GET" && ["/login", "/login.js", "/auth.css"].includes(path)) {
        const file = path === "/login" ? "login.html" : path.slice(1);
        const type = path === "/login" ? "text/html" : path.endsWith(".css") ? "text/css" : "text/javascript";
        let content: Buffer | string = await readFile(new URL(`./web/${file}`, import.meta.url));
        if (path === "/login" && options.production) content = content.toString("utf8")
          .replaceAll("SOMENTE NESTE COMPUTADOR", "ÁREA PESSOAL · ACESSO RESTRITO");
        response.writeHead(200, { "Content-Type": `${type}; charset=utf-8` }); response.end(content); return;
      }
      if (request.method === "POST" && request.headers.origin !== origin) throw new LocalError("FORBIDDEN");
      if (auth && request.method === "POST" && path === "/api/auth/recover") {
        auth.reserveRecoveryAttempt();
        try {
          const parsed = z.strictObject({ code: recoveryCodeSchema, password: passwordSchema }).safeParse(await body(request, 4096, "AUTH_TOO_LARGE"));
          if (!parsed.success) throw new LocalError("INVALID_INPUT");
          await recoverPassword(auth.directory, parsed.data.code, parsed.data.password);
          auth.clear(); setCookie("", 0);
          json(response, 200, { ok: true });
        } finally { auth.releaseRecoveryAttempt(); }
        return;
      }
      if (auth && request.method === "POST" && path === "/api/auth/login") {
        auth.reserveAttempt();
        try {
          const parsed = z.strictObject({ password: passwordSchema }).safeParse(await body(request, 4096, "AUTH_TOO_LARGE"));
          if (!parsed.success) throw new LocalError("INVALID_INPUT");
          const nextToken = await auth.login(parsed.data.password);
          auth.logout(token);
          setCookie(nextToken, 8 * 60 * 60);
          json(response, 200, { ok: true });
        } finally { auth.releaseAttempt(); }
        return;
      }
      if (auth) {
        try { await auth.authorize(token); }
        catch (error) {
          if (path === "/" && request.method === "GET" && error instanceof LocalError && error.code === "UNAUTHORIZED") {
            response.writeHead(303, { Location: "/login" }); response.end(); return;
          }
          throw error;
        }
      }
      const asset = assets.get(path);
      if (auth && request.method === "POST" && path === "/api/auth/recovery-code") {
        auth.reserveAttempt();
        try {
          const parsed = z.strictObject({ password: passwordSchema }).safeParse(await body(request, 4096, "AUTH_TOO_LARGE"));
          if (!parsed.success) throw new LocalError("INVALID_INPUT");
          const code = await generateRecoveryCode(auth.directory, parsed.data.password);
          json(response, 200, { code });
        } finally { auth.releaseAttempt(); }
        return;
      }
      if (request.method === "GET" && asset) {
        if (path === "/" && !auth) setCookie(session);
        let content: Buffer | string = await readFile(new URL(`./web/${asset.file}`, import.meta.url));
        if (path === "/" && options.production) content = content.toString("utf8")
          .replaceAll("SOMENTE NESTE COMPUTADOR", "ÁREA PESSOAL · ACESSO RESTRITO")
          .replaceAll("neste computador", "na sua VPS")
          .replaceAll("Processamento local", "Processamento na sua VPS")
          .replaceAll("Faturas locais", "Área pessoal");
        response.writeHead(200, { "Content-Type": asset.type });
        response.end(content);
        return;
      }
      if (!auth && token !== session) throw new LocalError("FORBIDDEN");
      if (request.method === "GET" && path === "/api/auth/status") {
        json(response, 200, { enabled: auth !== null }); return;
      }
      if (auth && request.method === "POST" && path === "/api/auth/logout") {
        if (!z.strictObject({}).safeParse(await body(request, 4096, "AUTH_TOO_LARGE")).success) throw new LocalError("INVALID_INPUT");
        auth.logout(token); setCookie("", 0); json(response, 200, { ok: true }); return;
      }
      if (request.method === "GET" && path === "/api/backups") {
        json(response, 200, { backups: await backups.list() }); return;
      }
      if (request.method === "POST" && path === "/api/backups/create") {
        json(response, 201, await recover(async () => {
          if (!z.strictObject({}).safeParse(await body(request)).success) throw new LocalError("INVALID_INPUT");
          return backups.create();
        })); return;
      }
      if (request.method === "POST" && ["/api/backups/validate", "/api/backups/restore"].includes(path)) {
        json(response, path.endsWith("restore") ? 201 : 200, await recover(async () => {
          const parsed = z.strictObject({ id: backupIdSchema }).safeParse(await body(request));
          if (!parsed.success) throw new LocalError("INVALID_INPUT");
          return path.endsWith("restore") ? backups.restore(parsed.data.id) : backups.validate(parsed.data.id);
        })); return;
      }
      if (request.method === "GET" && path === "/api/categories") {
        json(response, 200, await categories.state()); return;
      }
      if (request.method === "POST" && path === "/api/categories") {
        json(response, 201, await write(async () => categories.create(await body(request)))); return;
      }
      const categoryRoute = /^\/api\/categories\/(cat-[a-z0-9-]{1,64})$/.exec(path);
      if (request.method === "POST" && categoryRoute) {
        json(response, 200, await write(async () => categories.update(categoryRoute[1]!, await body(request)))); return;
      }
      if (request.method === "POST" && path === "/api/classifications") {
        json(response, 200, await write(async () => categories.classify(await body(request)))); return;
      }
      if (request.method === "POST" && path === "/api/dashboard") {
        const filters = dashboardFiltersSchema.safeParse(await body(request));
        if (!filters.success) throw new LocalError("INVALID_INPUT");
        const listed = await library.list();
        const invoices = await Promise.all(listed.invoices.map(invoice => library.get(invoice.id)));
        json(response, 200, buildDashboard(invoices, await categories.state(), filters.data, listed.unavailableCount)); return;
      }
      if (request.method === "GET" && path === "/api/invoices") {
        json(response, 200, await library.list()); return;
      }
      const invoiceRoute = /^\/api\/invoices\/([a-f0-9]{64})$/.exec(path);
      const categoryHistoryRoute = /^\/api\/invoices\/([a-f0-9]{64})\/category-history$/.exec(path);
      if (request.method === "GET" && categoryHistoryRoute) {
        await library.get(categoryHistoryRoute[1]!); await categories.state();
        const events = (await categories.events()).filter(event => event.type === "ASSIGN" && event.assignment.invoiceId === categoryHistoryRoute[1]);
        json(response, 200, events); return;
      }
      if (request.method === "GET" && invoiceRoute) {
        json(response, 200, await library.get(invoiceRoute[1]!)); return;
      }
      const reviewRoute = /^\/api\/invoices\/([a-f0-9]{64})\/reviews$/.exec(path);
      if (request.method === "POST" && reviewRoute) {
        json(response, 201, await write(async () => library.annotate(reviewRoute[1]!, await body(request)))); return;
      }
      if (request.method === "POST" && path === "/api/import") {
        if (importing) throw new LocalError("BUSY");
        importing = true;
        try {
          const result = await write(async () => {
            const parsed = uploadSchema.safeParse(await body(request));
            if (!parsed.success || parsed.data.pdf.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(parsed.data.pdf)) {
              throw new LocalError("INVALID_INPUT");
            }
            const bytes = Buffer.from(parsed.data.pdf, "base64");
            if (bytes.toString("base64") !== parsed.data.pdf) throw new LocalError("INVALID_INPUT");
            return importInvoice(library, bytes, parsed.data.password);
          });
          json(response, result.duplicate ? 200 : 201, { id: result.invoice.id, duplicate: result.duplicate });
        } finally { importing = false; }
        return;
      }
      throw new LocalError("NOT_FOUND");
    })().catch(error => {
      if (response.writableEnded || response.destroyed) return;
      const exposed = publicError(error);
      json(response, exposed.status, { code: exposed.code, message: exposed.message });
      // Não deixar um upload recusado continuar retendo corpo/senha em memória.
      if (!request.complete) response.once("finish", () => request.destroy());
    });
  });
  server.requestTimeout = 45_000;
  server.headersTimeout = 10_000;
  server.once("close", () => auth?.clear());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 3210, options.production ? "0.0.0.0" : "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new LocalError("STORAGE_ERROR");
  authority = options.production ? new URL(options.production.origin).host : `127.0.0.1:${address.port}`;
  cookieName = options.production ? "__Host-fatulio_session" : `fatulio_session_${address.port}`;
  return { server, url: options.production?.origin ?? `http://${authority}`, library };
}
