import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { request } from "node:http";
import { seedDemo, readDemoSnapshot } from "../../src/local/demo-seed.js";
import { startDemoServer } from "../../src/local/demo.js";
import { buildDashboard } from "../../src/analytics/dashboard.js";
import { startLocalServer } from "../../src/local/server.js";
import { setPassword } from "../../src/auth/credentials.js";

const parent = resolve("tmp"); let directory: string, root: string, app: Awaited<ReturnType<typeof startDemoServer>>;
beforeAll(async () => { await mkdir(parent, { recursive: true }); directory = await mkdtemp(join(parent, "demo-test-")); root = join(directory, "public"); await seedDemo(root); app = await startDemoServer({ root, port: 0 }); });
afterAll(async () => { if (app) { app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done())); } if (dirname(directory) !== parent || !basename(directory).startsWith("demo-test-")) throw new Error(); await rm(directory, { recursive: true, force: true }); });
const post = (path: string, data: unknown, headers: Record<string, string> = {}) => fetch(app.url + path, { method: "POST", headers: { Origin: app.url, "Content-Type": "application/json", ...headers }, body: JSON.stringify(data) });
describe("demonstração isolada", () => {
  it("gera seis competências fictícias, centavos coerentes e categorias", async () => {
    const snapshot = await readDemoSnapshot(root), result = buildDashboard(snapshot.invoices, snapshot.categories, {});
    expect(snapshot.invoices).toHaveLength(6); expect(result.purchases).toHaveLength(48); expect(result.months).toHaveLength(6);
    expect(result.categories.length).toBeGreaterThan(4);
    expect(result.purchases.every(item => /FICTICI|EXEMPLO/.test(item.description!))).toBe(true);
    const another = join(directory, "other-public"); await seedDemo(another);
    const other = await readDemoSnapshot(another);
    expect(buildDashboard(other.invoices, other.categories, {}).purchases).toEqual(result.purchases);
  });
  it("recusa sobrescrita, biblioteca sem marcador, arquivos extras ou adulterados", async () => {
    const before = await readFile(join(root, "synthetic-demo.json"), "utf8");
    await expect(seedDemo(root)).rejects.toThrow(); expect(await readFile(join(root, "synthetic-demo.json"), "utf8")).toBe(before);
    const privateRoot = join(directory, "private"); await mkdir(privateRoot);
    await writeFile(join(privateRoot, "sentinel.txt"), "NAO_PUBLICAR");
    await expect(startDemoServer({ root: privateRoot, port: 0 })).rejects.toThrow();
    await expect(seedDemo(privateRoot)).rejects.toThrow();
    expect(await readFile(join(privateRoot, "sentinel.txt"), "utf8")).toBe("NAO_PUBLICAR");
    const extra = join(root, "extra.txt"); await writeFile(extra, "NAO_PUBLICAR");
    try { await expect(readDemoSnapshot(root)).rejects.toThrow(); } finally { await unlink(extra); }
    const manifest = JSON.parse(before), target = join(root, manifest.files[0].path), original = await readFile(target);
    await writeFile(target, "{}"); try { await expect(readDemoSnapshot(root)).rejects.toThrow(); } finally { await writeFile(target, original); }
  });
  it("abre dashboard e detalhes sem login ou cookie, mantendo filtros de leitura", async () => {
    const page = await fetch(app.url); expect(page.status).toBe(200); expect(page.headers.has("set-cookie")).toBe(false);
    expect(await page.text()).toContain("Demonstração — dados fictícios");
    const listed = await (await fetch(app.url + "/api/invoices")).json(); expect(listed.invoices).toHaveLength(6);
    const detail = await fetch(app.url + `/api/invoices/${listed.invoices[0].id}`); expect(detail.status).toBe(200);
    expect(await detail.text()).not.toContain("NAO_PUBLICAR");
    const all = await post("/api/dashboard", {}); expect(all.status).toBe(200); expect((await all.json()).purchases).toHaveLength(48);
    const filtered = await post("/api/dashboard", { competence: "2026-02" }); expect((await filtered.json()).purchases).toHaveLength(8);
    expect((await post("/api/dashboard", { invoiceIds: ["a".repeat(64)] })).status).toBe(422);
  });
  it("nega importação, categorias, revisões, recuperação e qualquer escrita direta", async () => {
    for (const path of ["/api/import", "/api/categories", "/api/classifications", "/api/backups/create", "/api/backups/restore", "/api/backups/validate", "/api/auth/login", `/api/invoices/${"a".repeat(64)}/reviews`]) expect((await post(path, {})).status).toBe(403);
    for (const path of ["/api/backups", "/api/auth/status", "/api/invoices/../backups"]) expect((await fetch(app.url + path)).status).toBe(403);
    for (const method of ["PUT", "PATCH", "DELETE"]) expect((await fetch(app.url + "/api/categories", { method })).status).toBe(403);
    expect((await fetch(app.url + "/app.js")).status).toBe(404);
  });
  it("rejeita origem externa, corpo excessivo, JSON inválido e campos adicionais", async () => {
    expect((await post("/api/dashboard", {}, { Origin: "https://externo.invalid" })).status).toBe(403);
    expect((await post("/api/dashboard", { injected: true })).status).toBe(422);
    expect((await post("/api/dashboard", { injected: "x".repeat(17000) })).status).toBe(413);
    const invalid = await fetch(app.url + "/api/dashboard", { method: "POST", headers: { Origin: app.url, "Content-Type": "application/json" }, body: "{" }); expect(invalid.status).toBe(422);
  });
  it("mantém fronteira de Host e navegação em HTTPS sem compartilhar sessão", async () => {
    const remote = await startDemoServer({ root, origin: "https://demo.example.test", port: 0 });
    try {
      const address = remote.server.address(); if (!address || typeof address === "string") throw new Error();
      const call = (path: string, headers: Record<string, string>) => new Promise<number>((done, reject) => {
        const req = request({ host: "127.0.0.1", port: address.port, path, agent: false, headers }, response => { response.resume(); response.on("end", () => done(response.statusCode!)); }); req.on("error", reject); req.end();
      });
      expect(await call("/", { Host: "forjado.invalid", "X-Forwarded-Host": "demo.example.test" })).toBe(403);
      const headers = { Host: "demo.example.test", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
      expect(await call("/", headers)).toBe(200); expect(await call("/api/invoices", headers)).toBe(403);
      expect(await call("/login", headers)).toBe(303);
    } finally { remote.server.closeAllConnections(); await new Promise<void>(done => remote.server.close(() => done())); }
  });
  it("mantém a instância pessoal autenticada e indisponível ao servidor demo", async () => {
    const directoryAuth = join(directory, "owner-auth"); await setPassword(directoryAuth, "senha-sintetica-area-pessoal");
    const privateApp = await startLocalServer({ root: join(directory, "owner-library"), auth: { directory: directoryAuth }, port: 0 });
    try {
      expect((await fetch(privateApp.url + "/api/invoices")).status).toBe(401);
      expect((await fetch(app.url + "/api/invoices", { headers: { Cookie: "__Host-fatulio_session=forjado" } })).status).toBe(200);
      expect((await fetch(app.url + "/api/auth/login")).status).toBe(403);
    } finally { privateApp.server.closeAllConnections(); await new Promise<void>(done => privateApp.server.close(() => done())); }
  });
});
