import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { startLocalServer } from "../../src/local/server.js";
import { InvoiceLibrary } from "../../src/local/library.js";
import { BackupService } from "../../src/backup/service.js";
import { buildHistoryPdf } from "../fixtures/synthetic/itau-history.js";

const parent = resolve("tmp"); let root: string, cookie: string, app: Awaited<ReturnType<typeof startLocalServer>>;
beforeEach(async () => {
  await fs.mkdir(parent, { recursive: true }); root = await fs.mkdtemp(join(parent, "backup-http-"));
  app = await startLocalServer({ root: join(root, "library"), recoveryRoot: root, port: 0 });
  const page = await fetch(app.url); cookie = page.headers.get("set-cookie")!.split(";")[0]!; await page.text();
});
afterEach(async () => {
  vi.restoreAllMocks(); app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done()));
  if (dirname(root) !== parent || !basename(root).startsWith("backup-http-")) throw new Error("Temporário fora do escopo");
  await fs.rm(root, { recursive: true, force: true });
});
function call(path: string, data?: unknown, extra: Record<string, string> = {}) {
  return fetch(app.url + path, data === undefined ? { headers: { Cookie: cookie, ...extra } } : { method: "POST", headers: { Cookie: cookie, Origin: app.url, "Content-Type": "application/json", ...extra }, body: JSON.stringify(data) });
}
async function seed() {
  const response = await call("/api/import", { pdf: (await buildHistoryPdf("january")).toString("base64") });
  expect(response.status).toBe(201); return (await response.json()).id as string;
}
it("rotas criam/validam/restauram só resumo e mantêm a biblioteca ativa", async () => {
  const invoiceId = await seed(), before = await app.library.get(invoiceId);
  const response = await call("/api/backups/create", {}); expect(response.status).toBe(201);
  const copy = await response.json(); expect(copy.invoiceCount).toBe(1); expect(copy).not.toHaveProperty("invoices");
  const listed = await (await call("/api/backups")).json(); expect(listed.backups).toMatchObject([{ id: copy.id }]);
  expect((await call("/api/backups/validate", { id: copy.id })).status).toBe(200);
  const restored = await call("/api/backups/restore", { id: copy.id }); expect(restored.status).toBe(201);
  const result = await restored.json(); expect(result.restoredId).toMatch(/^[a-f0-9-]{36}$/);
  expect(await app.library.get(invoiceId)).toEqual(before);
  expect((await new InvoiceLibrary(join(root, "restores", result.restoredId)).list()).invoices).toHaveLength(1);
  const asset = await fetch(app.url + "/backups.js"); expect(asset.status).toBe(200); await asset.text();
});
it("exige sessão/origem e recusa destinos ou identificadores fornecidos pelo cliente", async () => {
  const anonymous = await fetch(app.url + "/api/backups"); expect(anonymous.status).toBe(403); await anonymous.text();
  for (const action of ["create", "validate", "restore"]) {
    const external = await call(`/api/backups/${action}`, {}, { Origin: "https://externo.invalid" });
    expect(external.status).toBe(403); await external.text();
  }
  expect((await call("/api/backups/create", { path: "../../privado" })).status).toBe(422);
  expect((await call("/api/backups/restore", { id: "../../privado" })).status).toBe(422);
  expect((await call("/api/backups/restore", { id: "83244afc-38ef-4a8e-a748-d8828c89f38c", path: root })).status).toBe(422);
  const missing = await call("/api/backups/validate", { id: "83244afc-38ef-4a8e-a748-d8828c89f38c" });
  expect(missing.status).toBe(422); expect(await missing.text()).not.toContain(root);
  expect(await fs.readdir(root)).toEqual([]);
});
it("captura exclusiva recusa gravações e outra cópia; libera controles após sucesso e erro", async () => {
  let started!: () => void, release!: () => void;
  const begun = new Promise<void>(done => { started = done; }), gate = new Promise<void>(done => { release = done; });
  const original = BackupService.prototype.create;
  const spy = vi.spyOn(BackupService.prototype, "create").mockImplementationOnce(async function (this: BackupService) { started(); await gate; return original.call(this); });
  const pending = call("/api/backups/create", {}); await begun;
  expect((await call("/api/categories", { name: "Temporária" })).status).toBe(409);
  expect((await call("/api/import", { pdf: "Zm9v" })).status).toBe(409);
  expect((await call("/api/backups/create", {})).status).toBe(409);
  const reading = await call("/api/invoices"); expect(reading.status).toBe(200); await reading.text();
  release(); expect((await pending).status).toBe(201);
  spy.mockRejectedValueOnce(new Error("falha fictícia"));
  const failed = await call("/api/backups/create", {}); expect(failed.status).toBe(500); await failed.text();
  expect((await call("/api/categories", { name: "Depois" })).status).toBe(201);
});
it("gravação em andamento impede snapshot e a próxima cópia inclui a conferência concluída", async () => {
  const id = await seed(), invoice = await app.library.get(id), sourceId = invoice.audit.lines[0]!.sourceId;
  let started!: () => void, release!: () => void;
  const begun = new Promise<void>(done => { started = done; }), gate = new Promise<void>(done => { release = done; });
  const original = InvoiceLibrary.prototype.annotate;
  vi.spyOn(InvoiceLibrary.prototype, "annotate").mockImplementationOnce(async function (this: InvoiceLibrary, ...args) { started(); await gate; return original.call(this, ...args); });
  const pending = call(`/api/invoices/${id}/reviews`, { sourceId, note: "Sintética", checked: true }); await begun;
  expect((await call("/api/backups/create", {})).status).toBe(409);
  release(); expect((await pending).status).toBe(201);
  const copy = await call("/api/backups/create", {}); expect(copy.status).toBe(201); expect((await copy.json()).reviewCount).toBe(1);
});
