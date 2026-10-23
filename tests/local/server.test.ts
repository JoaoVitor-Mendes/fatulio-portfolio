import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { request as httpRequest } from "node:http";
import { startLocalServer, MAX_REQUEST_BYTES } from "../../src/local/server.js";

const temporaryRoot = resolve("tmp");
let root: string;
let running: Awaited<ReturnType<typeof startLocalServer>>;
let cookie: string;
let pdf: string;
const password = "senha-ficticia-itau-like-02";
beforeAll(async () => { pdf = (await readFile("tests/fixtures/synthetic/itau-like/itau-like-invoice.pdf")).toString("base64"); });
beforeEach(async () => {
  await mkdir(temporaryRoot, { recursive: true }); root = await mkdtemp(join(temporaryRoot, "local-http-test-"));
  running = await startLocalServer({ root, port: 0 });
  const response = await fetch(running.url);
  cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  await response.text();
});
async function stop() { running.server.closeAllConnections(); await new Promise<void>(resolve => running.server.close(() => resolve())); }
afterEach(async () => {
  await stop();
  if (dirname(root) !== temporaryRoot || !basename(root).startsWith("local-http-test-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});
function call(path: string, data?: unknown, overrides: Record<string, string> = {}) {
  return fetch(running.url + path, data === undefined ? { headers: { Cookie: cookie, ...overrides } } : {
    method: "POST", headers: { Cookie: cookie, Origin: running.url, "Content-Type": "application/json", ...overrides }, body: JSON.stringify(data),
  });
}
async function imported() {
  const response = await call("/api/import", { pdf, password });
  expect(response.status).toBe(201);
  return (await response.json()).id as string;
}

describe("serviço local", () => {
  it("categorias, lote e painel usam a origem imutável e persistem após reinício", async () => {
    const id = await imported();
    const bundlePath = join(root, id, "bundle.json");
    const original = await readFile(bundlePath, "utf8");
    const detail = await (await call(`/api/invoices/${id}`)).json();
    const index = detail.report.financial.transactions.findIndex((item: { description: string }) => item.description === "LOJA EXEMPLO 01");
    const sourceId = detail.report.financial.transactionMeta[index].sourceId;
    const created = await call("/api/categories", { name: "Categoria sintética" });
    expect(created.status).toBe(201);
    const catalog = await created.json();
    const categoryId = catalog.categories.at(-1).id;
    const assignment = { invoiceId: id, sourceIds: [sourceId], categoryId };
    expect((await call("/api/classifications", assignment)).status).toBe(200);
    const summary = await (await call("/api/dashboard", {})).json();
    expect(summary.totals).toMatchObject({ purchaseCents: 241498, purchaseCount: 13, uncategorizedCents: 229153 });
    expect(summary.scope).toMatchObject({ partial: true, pendingCount: 2 });
    const filtered = await (await call("/api/dashboard", { categoryId, competence: "2025-03", invoiceIds: [id] })).json();
    expect(filtered.totals).toMatchObject({ purchaseCents: 12345, purchaseCount: 1 });
    expect(filtered.purchases[0].sourceId).toBe(sourceId);
    expect((await call(`/api/categories/${categoryId}`, { archived: true })).status).toBe(200);
    expect((await call("/api/classifications", assignment)).status).toBe(422);
    await stop(); running = await startLocalServer({ root, port: 0 });
    const page = await fetch(running.url); cookie = page.headers.get("set-cookie")!.split(";")[0]!; await page.text();
    const archived = await (await call("/api/dashboard", { categoryId })).json();
    expect(archived.categories).toMatchObject([{ archived: true, amountCents: 12345 }]);
    expect(await (await call(`/api/invoices/${id}/category-history`)).json()).toMatchObject([{ type: "ASSIGN", assignment }]);
    expect(await readFile(bundlePath, "utf8")).toBe(original);
  });
  it("novas APIs recusam sessão/origem inválida e payloads fora do contrato", async () => {
    for (const path of ["/api/categories", "/api/classifications", "/api/dashboard"]) {
      const anonymous = await fetch(running.url + path, { method: "POST", headers: { Origin: running.url, "Content-Type": "application/json" }, body: "{}" });
      expect(anonymous.status).toBe(403); await anonymous.text();
      const external = await call(path, {}, { Origin: "https://externo.invalid" });
      expect(external.status).toBe(403); await external.text();
    }
    expect((await call("/api/categories", { name: "Teste", amountCents: 1 })).status).toBe(422);
    expect((await call("/api/classifications", { invoiceId: "../secret", sourceIds: [], categoryId: null })).status).toBe(422);
    expect((await call("/api/dashboard", { competence: "2025-13" })).status).toBe(422);
    expect((await call("/api/dashboard", { purchaseCents: 1 })).status).toBe(422);
    const empty = await (await call("/api/dashboard", {})).json();
    expect(empty.totals).toMatchObject({ purchaseCents: 0, purchaseCount: 0 });
    expect(await readdir(root)).toEqual([]);
    const asset = await fetch(running.url + "/dashboard.js");
    expect(asset.status).toBe(200); expect(asset.headers.get("content-type")).toContain("text/javascript"); await asset.text();
  });
  it("serve interface somente por loopback, com sessão HttpOnly e recursos sem cache", async () => {
    expect(running.server.address()).toMatchObject({ address: "127.0.0.1" });
    const page = await fetch(running.url);
    expect(page.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(await page.text()).toContain("Importar fatura");
    const script = await fetch(running.url + "/app.js");
    expect(script.headers.get("content-type")).toContain("text/javascript");
    expect(script.status).toBe(200); await script.text();
  });
  it("recusa APIs sem sessão e origem externa mesmo com cookie válido", async () => {
    const anonymous = await fetch(running.url + "/api/invoices");
    expect(anonymous.status).toBe(403); await anonymous.text();
    const external = await call("/api/import", { pdf, password }, { Origin: "https://externo.invalid" });
    expect(external.status).toBe(403);
    expect(await external.text()).not.toContain(password);
    expect(await readdir(root)).toEqual([]);
  });
  it("recusa Host diferente e requisição cross-site", async () => {
    const hostStatus = await new Promise<number>((resolve, reject) => {
      const request = httpRequest(running.url + "/api/invoices", { headers: { Cookie: cookie, Host: "externo.invalid" } }, response => {
        response.resume(); response.on("end", () => resolve(response.statusCode!));
      });
      request.on("error", reject); request.end();
    });
    expect(hostStatus).toBe(403);
    const crossSite = await call("/api/invoices", undefined, { "Sec-Fetch-Site": "cross-site" });
    expect(crossSite.status).toBe(403); await crossSite.text();
  });
  it("POST sem Origin ou JSON não executa importação", async () => {
    const noOrigin = await fetch(running.url + "/api/import", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ pdf, password }) });
    expect(noOrigin.status).toBe(403); await noOrigin.text();
    const broken = await fetch(running.url + "/api/import", { method: "POST", headers: { Cookie: cookie, Origin: running.url, "Content-Type": "application/json" }, body: "{quebrado" });
    expect(broken.status).toBe(422); expect((await broken.json()).code).toBe("INVALID_INPUT");
    expect(await readdir(root)).toEqual([]);
  });
  it("limita o corpo antes de aceitar um upload declarado excessivo", async () => {
    const result = await new Promise<{ status: number; code: string }>((resolve, reject) => {
      const req = httpRequest(running.url + "/api/import", { method: "POST", headers: {
        Cookie: cookie, Origin: running.url, "Content-Type": "application/json", "Content-Length": String(MAX_REQUEST_BYTES + 1),
      } }, response => {
        let text = ""; response.on("data", chunk => { text += chunk; });
        response.on("end", () => resolve({ status: response.statusCode!, code: JSON.parse(text).code }));
      });
      req.on("error", reject); req.end();
    });
    expect(result).toEqual({ status: 413, code: "TOO_LARGE" });
    expect(await readdir(root)).toEqual([]);
  });
  it("importa PDF protegido, reimporta sem substituir e reabre após reiniciar", async () => {
    const id = await imported();
    const repeated = await call("/api/import", { pdf, password });
    expect(repeated.status).toBe(200); expect(await repeated.json()).toEqual({ id, duplicate: true });
    await stop(); running = await startLocalServer({ root, port: 0 });
    const page = await fetch(running.url); cookie = page.headers.get("set-cookie")!.split(";")[0]!; await page.text();
    const listed = await call("/api/invoices");
    expect((await listed.json()).invoices).toMatchObject([{ id, purchases: 13, pending: 2, status: "INCOMPLETE" }]);
    const response = await call(`/api/invoices/${id}`); const invoice = await response.json();
    expect(invoice.audit.totals.physicalLines).toBe(65);
    expect(invoice.report.includesText).toBe(false);
    expect(await readdir(join(root, id))).toEqual(["bundle.json"]);
  });
  it("revisão grava evento separado, sem resolver a incompletude financeira", async () => {
    const id = await imported();
    const detail = await (await call(`/api/invoices/${id}`)).json();
    const sourceId = detail.audit.lines.find((line: { classification: string }) => line.classification === "PENDING").sourceId;
    const response = await call(`/api/invoices/${id}/reviews`, { sourceId, note: "<img src=x onerror=alert(1)>", checked: true });
    expect(response.status).toBe(201); await response.text();
    const reopened = await (await call(`/api/invoices/${id}`)).json();
    expect(reopened.report).toEqual(detail.report);
    expect(reopened.audit).toEqual(detail.audit);
    expect(reopened.reviews).toMatchObject([{ sourceId, checked: true }]);
    expect(reopened.report.financial.completeness).toBe("INCOMPLETE");
  });
  it("senha errada e base64 inválido retornam erro sanitizado sem salvar", async () => {
    const wrong = await call("/api/import", { pdf, password: "segredo-incorreto" });
    expect(wrong.status).toBe(422); const error = await wrong.text();
    expect(error).toContain("PASSWORD_INCORRECT"); expect(error).not.toContain("segredo-incorreto");
    const malformed = await call("/api/import", { pdf: "segredo inválido", password });
    expect((await malformed.json()).code).toBe("INVALID_INPUT");
    const invalidPadding = await call("/api/import", { pdf: "Zm9v====", password });
    expect((await invalidPadding.json()).code).toBe("INVALID_INPUT");
    expect(await readdir(root)).toEqual([]);
  });
  it("não expõe caminhos privados nem aceita alteração de valores por revisão", async () => {
    const privatePath = await call("/private-fixtures/library/bundle.json");
    expect(privatePath.status).toBe(404); expect(await privatePath.text()).not.toContain(root);
    const traversal = await call("/api/invoices/%2e%2e%2fsegredo");
    expect(traversal.status).toBe(404); await traversal.text();
    const id = await imported();
    const invalid = await call(`/api/invoices/${id}/reviews`, { sourceId: "p1-RIGHT-l1", note: "", checked: true, amountCents: 1 });
    expect(invalid.status).toBe(422); await invalid.text();
  });
});
