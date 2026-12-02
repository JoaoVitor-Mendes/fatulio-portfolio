import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, rmdir, symlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { request } from "node:http";
import { productionConfig, productionSettings } from "../../src/config/production.js";
import { startLocalServer } from "../../src/local/server.js";
import { setPassword } from "../../src/auth/credentials.js";

const parent = resolve("tmp"), origin = "https://fatulio.example.test", password = "senha-producao-sintetica";
let directory: string;
let running: Awaited<ReturnType<typeof startLocalServer>> | undefined;
beforeEach(async () => {
  await mkdir(parent, { recursive: true });
  directory = await mkdtemp(join(parent, "production-test-"));
  for (const child of ["library", "recovery", "auth"]) await mkdir(join(directory, child));
});
afterEach(async () => {
  if (running) { running.server.closeAllConnections(); await new Promise<void>(done => running!.server.close(() => done())); running = undefined; }
  if (dirname(directory) !== parent || !basename(directory).startsWith("production-test-")) throw new Error("Temporário fora do escopo");
  await rm(directory, { recursive: true, force: true });
});
const env = () => ({ FATULIO_MODE: "production", FATULIO_ORIGIN: origin, FATULIO_DATA_ROOT: directory });
function call(path: string, method = "GET", data?: unknown, custom: Record<string, string> = {}) {
  const address = running!.server.address();
  if (!address || typeof address === "string") throw new Error();
  return new Promise<{ status: number; headers: import("node:http").IncomingHttpHeaders; body: string }>((done, reject) => {
    const req = request({ agent: false, host: "127.0.0.1", port: address.port, path, method, headers: { Host: "fatulio.example.test", ...(method === "POST" ? { Origin: origin, "Content-Type": "application/json" } : {}), ...custom } }, response => {
      let body = ""; response.setEncoding("utf8"); response.on("data", chunk => { body += chunk; });
      response.on("end", () => done({ status: response.statusCode!, headers: response.headers, body }));
    });
    req.on("error", reject); req.end(data === undefined ? undefined : JSON.stringify(data));
  });
}
describe("preparação de produção", () => {
  it("permite navegação externa nas páginas de entrada sem liberar API ou gravação", async () => {
    await setPassword(join(directory, "auth"), password);
    running = await startLocalServer({ ...await productionConfig(env()), port: 0 });
    const navigation = { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
    expect((await call("/login", "GET", undefined, navigation)).status).toBe(200);
    const root = await call("/", "GET", undefined, navigation);
    expect(root.status).toBe(303); expect(root.headers.location).toBe("/login");
    for (const path of ["/api/invoices", "/api/backups", "/health/ready", "/app.js"]) {
      expect((await call(path, "GET", undefined, navigation)).status).toBe(403);
    }
    expect((await call("/api/auth/login", "POST", { password }, navigation)).status).toBe(403);
    expect((await call("/login", "GET", undefined, { ...navigation, Host: "externo.test" })).status).toBe(403);
    expect((await call("/login", "GET", undefined, { ...navigation, Origin: "https://externo.test" })).status).toBe(403);
    expect((await call("/login", "GET", undefined, { ...navigation, "Sec-Fetch-Dest": "iframe" })).status).toBe(403);
    expect((await call("/login", "GET", undefined, { ...navigation, "Sec-Fetch-Mode": "cors" })).status).toBe(403);
  });
  it("exige configuração explícita, origem HTTPS canônica e raiz absoluta", () => {
    for (const value of ["http://fatulio.example.test", origin + "/", origin + "/rota", "https://usuario:senha@fatulio.example.test", origin + ":444", "https://localhost", "https://fatulio.example.test?segredo=1"]) {
      expect(() => productionSettings({ ...env(), FATULIO_ORIGIN: value })).toThrow();
    }
    expect(() => productionSettings({ ...env(), FATULIO_MODE: "local" })).toThrow();
    expect(() => productionSettings({ ...env(), FATULIO_DATA_ROOT: "relative" })).toThrow();
    expect(productionSettings(env()).authDirectory).toBe(join(directory, "auth"));
  });
  it("valida armazenamento existente e recusa volume ou subdiretório ausente", async () => {
    const config = await productionConfig(env());
    expect(config.root).toBe(join(directory, "library"));
    expect(config.auth.directory).toBe(join(directory, "auth"));
    await expect(productionConfig({ ...env(), FATULIO_DATA_ROOT: join(directory, "ausente") })).rejects.toThrow();
    await rmdir(join(directory, "recovery"));
    await expect(productionConfig(env())).rejects.toThrow();
  });
  it("recusa subdiretório de armazenamento vinculado", async () => {
    await rmdir(join(directory, "recovery"));
    await symlink(join(directory, "library"), join(directory, "recovery"), "junction");
    await expect(productionConfig(env())).rejects.toThrow();
  });
  it("falha sem credencial e nunca permite produção anônima", async () => {
    await expect(startLocalServer({ root: directory, port: 0, production: { origin } })).rejects.toThrow();
    await expect(startLocalServer({ ...await productionConfig(env()), port: 0 })).rejects.toThrow();
  });
  it("mantém dados protegidos, origem estrita e cookie Secure sem confiar em Forwarded", async () => {
    await setPassword(join(directory, "auth"), password);
    running = await startLocalServer({ ...await productionConfig(env()), port: 0 });
    const loginPage = await call("/login");
    expect(loginPage.status).toBe(200);
    expect(loginPage.body).toContain("Código de recuperação");
    expect(loginPage.body).toContain("ÁREA PESSOAL · ACESSO RESTRITO");
    expect(loginPage.body).not.toMatch(/pnpm auth:reset|terminal SSH|terminal deste computador|SOMENTE NESTE COMPUTADOR/);
    expect((await call("/api/invoices")).status).toBe(401);
    const health = await call("/health/ready");
    expect(health.status).toBe(200); expect(health.body).toBe('{"ready":true}');
    expect(health.headers["set-cookie"]).toBeUndefined();
    expect((await call("/health/ready", "GET", undefined, { Host: "externo.test", "X-Forwarded-Host": "fatulio.example.test", "X-Forwarded-Proto": "https" })).status).toBe(403);
    expect((await call("/api/auth/login", "POST", { password }, { Origin: "https://externo.test", "X-Forwarded-Host": "fatulio.example.test" })).status).toBe(403);
    const login = await call("/api/auth/login", "POST", { password });
    expect(login.status).toBe(200);
    const cookie = login.headers["set-cookie"]![0]!;
    expect(cookie).toMatch(/^__Host-fatulio_session=/); expect(cookie).toContain("; Secure"); expect(cookie).not.toContain("Domain=");
    const token = cookie.split(";")[0]!;
    expect((await call("/api/invoices", "GET", undefined, { Cookie: token })).status).toBe(200);
    const privatePage = await call("/", "GET", undefined, { Cookie: token });
    expect(privatePage.body).toContain("ÁREA PESSOAL · ACESSO RESTRITO");
    expect(privatePage.body).not.toContain("SOMENTE NESTE COMPUTADOR");
    const logout = await call("/api/auth/logout", "POST", {}, { Cookie: token });
    expect(logout.status).toBe(200); expect(logout.headers["set-cookie"]![0]).toContain("Max-Age=0; Secure");
    expect((await call("/api/invoices", "GET", undefined, { Cookie: token })).status).toBe(401);
  });
});
