import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { request as httpRequest } from "node:http";
import { startLocalServer, MAX_REQUEST_BYTES } from "../../src/local/server.js";
import { setPassword } from "../../src/auth/credentials.js";
import { IDLE_MS, LOGIN_WINDOW_MS } from "../../src/auth/session.js";

const parent = resolve("tmp"), password = "senha-sintetica-http-01";
let root: string, running: Awaited<ReturnType<typeof startLocalServer>>, now: number;
beforeEach(async () => {
  await mkdir(parent, { recursive: true }); root = await mkdtemp(join(parent, "auth-http-")); now = 0;
  await setPassword(join(root, "auth"), password);
  running = await startLocalServer({ root: join(root, "library"), port: 0, auth: { directory: join(root, "auth"), now: () => now } });
});
async function stop() { running.server.closeAllConnections(); await new Promise<void>(done => running.server.close(() => done())); }
afterEach(async () => {
  await stop();
  if (dirname(root) !== parent || !basename(root).startsWith("auth-http-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});
function post(path: string, data: unknown, cookie = "", origin = running.url) {
  return fetch(running.url + path, { method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(data) });
}
async function login() {
  const response = await post("/api/auth/login", { password }); expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800/);
  const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  await response.text(); return cookie;
}
describe("fronteira HTTP autenticada", () => {
  it("protege todas as famílias de rotas, assets privados e cadastro ausente", async () => {
    const id = "a".repeat(64);
    const routes = [
      ["GET", "/api/invoices"], ["GET", `/api/invoices/${id}`], ["GET", `/api/invoices/${id}/category-history`],
      ["POST", `/api/invoices/${id}/reviews`], ["GET", "/api/categories"], ["POST", "/api/categories"],
      ["POST", "/api/categories/cat-food"], ["POST", "/api/classifications"], ["POST", "/api/dashboard"],
      ["POST", "/api/import"], ["GET", "/api/backups"], ["POST", "/api/backups/create"],
      ["POST", "/api/backups/validate"], ["POST", "/api/backups/restore"], ["GET", "/api/auth/status"],
      ["POST", "/api/auth/logout"], ["POST", "/api/auth/register"],
      ...["/app.js", "/dashboard.js", "/backups.js", "/importer.js", "/style.css"].map(path => ["GET", path]),
    ];
    const expiredCookie = await login(); now = IDLE_MS;
    for (const cookie of ["", expiredCookie.replace(/=.+$/, "=forjado"), expiredCookie]) {
      for (const [method, path] of routes) {
        const response = method === "POST" ? await post(path!, {}, cookie) : await fetch(running.url + path, { headers: { Cookie: cookie } });
        expect(response.status, `${method} ${path}`).toBe(401);
        expect(await response.json()).toMatchObject({ code: "UNAUTHORIZED" });
      }
    }
    const rootPage = await fetch(running.url, { redirect: "manual" });
    expect(rootPage.status).toBe(303); expect(rootPage.headers.get("location")).toBe("/login");
    expect(rootPage.headers.has("set-cookie")).toBe(false); await rootPage.text();
    const publicPage = await fetch(running.url + "/login");
    expect(publicPage.status).toBe(200); expect(publicPage.headers.has("set-cookie")).toBe(false);
    const loginPage = await publicPage.text();
    expect(loginPage).toContain("Sua senha");
    expect(loginPage).toContain("Código de recuperação");
    expect(loginPage).toContain("SOMENTE NESTE COMPUTADOR");
    expect(loginPage).not.toContain("terminal SSH da VPS");
    const cookie = await login();
    expect((await post("/api/auth/register", {}, cookie)).status).toBe(404);
  });
  it("nega origem/host externos, cookie forjado e CSRF inclusive no login", async () => {
    for (const path of ["/api/auth/login", "/api/auth/logout", "/api/import", "/api/backups/create"]) {
      const response = await post(path, { password }, "", "https://externo.invalid");
      expect(response.status).toBe(403); await response.text();
    }
    const noOrigin = await fetch(running.url + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
    expect(noOrigin.status).toBe(403); await noOrigin.text();
    for (const headers of [{ Host: "externo.invalid" }, { "Sec-Fetch-Site": "cross-site" }]) {
      const status = await new Promise<number | undefined>((done, reject) => {
        const request = httpRequest(running.url + "/login", { headers }, response => { response.resume(); response.on("end", () => done(response.statusCode)); });
        request.on("error", reject); request.end();
      });
      expect(status).toBe(403);
    }
    const response = await fetch(running.url + "/api/invoices", { headers: { Cookie: "fatulio_session_fake=forjado" } });
    expect(response.status).toBe(401); await response.text();
  });
  it("não concede sessão em falhas, limita tentativas/corpo e permite nova janela", async () => {
    const wrong = await post("/api/auth/login", { password: "senha-incorreta-sintetica" });
    expect(wrong.status).toBe(401); expect(wrong.headers.has("set-cookie")).toBe(false); await wrong.text();
    const oversized = await post("/api/auth/login", { password: "a".repeat(5000) });
    expect(oversized.status).toBe(413); expect(await oversized.json()).toMatchObject({ code: "AUTH_TOO_LARGE" });
    for (let i = 0; i < 3; i++) {
      const invalid = await post("/api/auth/login", { password, extra: true });
      expect(invalid.status).toBe(422); await invalid.text();
    }
    const limited = await post("/api/auth/login", { password }); expect(limited.status).toBe(429); await limited.text();
    now = LOGIN_WINDOW_MS; await login();
  });
  it("preserva o limite de upload depois da autenticação", async () => {
    const cookie = await login();
    const status = await new Promise<number | undefined>((done, reject) => {
      const request = httpRequest(running.url + "/api/import", { method: "POST", headers: {
        Cookie: cookie, Origin: running.url, "Content-Type": "application/json", "Content-Length": String(MAX_REQUEST_BYTES + 1),
      } }, response => { response.resume(); response.on("end", () => done(response.statusCode)); });
      request.on("error", reject); request.end();
    });
    expect(status).toBe(413);
    expect((await running.library.list()).invoices).toHaveLength(0);
  });
  it("sessão autenticada funciona, logout/expiração/reset revogam e configuração inválida falha fechada", async () => {
    let cookie = await login();
    const get = () => fetch(running.url + "/api/invoices", { headers: { Cookie: cookie } });
    expect(await (await get()).json()).toEqual({ invoices: [], unavailableCount: 0 });
    const status = await fetch(running.url + "/api/auth/status", { headers: { Cookie: cookie } });
    expect(await status.json()).toEqual({ enabled: true });
    const page = await fetch(running.url, { headers: { Cookie: cookie } }); expect(page.status).toBe(200);
    expect(page.headers.has("set-cookie")).toBe(false); await page.text();
    const out = await post("/api/auth/logout", {}, cookie); expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0"); await out.text();
    expect((await get()).status).toBe(401);
    cookie = await login(); now += IDLE_MS; expect((await get()).status).toBe(401);
    cookie = await login(); await setPassword(join(root, "auth"), "outra-senha-sintetica", true);
    expect((await get()).status).toBe(401);
    await writeFile(join(root, "auth", "credential.json"), "{}");
    expect((await get()).status).toBe(503);
    await expect(startLocalServer({ root: join(root, "library"), port: 0, auth: { directory: join(root, "auth") } })).rejects.toMatchObject({ code: "AUTH_CONFIG" });
  });
});
