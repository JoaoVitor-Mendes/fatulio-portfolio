import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { buildHistoryPdf } from "../fixtures/synthetic/itau-history.js";
import { InvoiceLibrary, digest } from "../../src/local/library.js";
import { importInvoice } from "../../src/local/import.js";
import { CategoryRepository, categoryIntegrity } from "../../src/categories/repository.js";
import { BackupService } from "../../src/backup/service.js";
import { MAX_BACKUP_BYTES, MAX_EVENTS, validateBackup, type BackupPackage } from "../../src/backup/schema.js";

const parent = resolve("tmp"); let root: string, library: InvoiceLibrary, categories: CategoryRepository, service: BackupService;
beforeEach(async () => {
  await fs.mkdir(parent, { recursive: true }); root = await fs.mkdtemp(join(parent, "backup-test-"));
  library = new InvoiceLibrary(join(root, "library")); categories = new CategoryRepository(library); service = new BackupService(library, categories, root);
});
afterEach(async () => {
  vi.restoreAllMocks();
  if (dirname(root) !== parent || !basename(root).startsWith("backup-test-")) throw new Error("Temporário fora do escopo");
  await fs.rm(root, { recursive: true, force: true });
});
async function seed() {
  const january = (await importInvoice(library, await buildHistoryPdf("january"))).invoice;
  await importInvoice(library, await buildHistoryPdf("february"));
  const sourceId = january.report.financial!.transactionMeta[0]!.sourceId!;
  await categories.classify({ invoiceId: january.id, sourceIds: [sourceId], categoryId: "cat-food" });
  await categories.update("cat-food", { name: "Refeições fictícias", archived: true });
  await library.annotate(january.id, { sourceId, note: "Conferência fictícia", checked: true });
  return january;
}
function resign(value: BackupPackage) {
  value.manifest = { algorithm: "SHA-256", invoiceCount: value.invoices.length, reviewCount: value.invoices.reduce((sum, invoice) => sum + invoice.reviews.length, 0),
    categoryEventCount: value.categories.length, invoices: value.invoices.map(snapshot => ({ id: snapshot.bundle.id, hash: digest(snapshot) })), categoriesHash: digest(value.categories) };
  const { integrity: _, ...payload } = value; value.integrity = digest(payload); return value;
}
describe("backup local ADR-006", () => {
  it("cria, valida e restaura faturas/categorias/conferências sem alterar a biblioteca ativa", async () => {
    const january = await seed();
    const path = join(library.root, january.id, "bundle.json"), before = await fs.readFile(path, "utf8");
    const copy = await service.create();
    expect(copy).toMatchObject({ invoiceCount: 2, reviewCount: 1, categoryEventCount: 2 });
    expect(await service.list()).toMatchObject([{ id: copy.id }]);
    expect(await service.validate(copy.id)).toMatchObject({ id: copy.id, invoiceCount: 2 });
    const restored = await service.restore(copy.id);
    const recovered = new InvoiceLibrary(join(root, "restores", restored.restoredId));
    expect((await recovered.list()).invoices).toHaveLength(2);
    expect(await recovered.get(january.id)).toEqual(await library.get(january.id));
    expect(await new CategoryRepository(recovered).events()).toEqual(await categories.events());
    expect(await new CategoryRepository(recovered).state()).toEqual(await categories.state());
    expect(await fs.readFile(path, "utf8")).toBe(before);
    const text = await fs.readFile(join(root, "backups", `backup-${copy.id}.json`), "utf8");
    expect(text).not.toContain("%PDF"); expect(text).not.toContain("password");
    expect((await service.restore(copy.id)).restoredId).not.toBe(restored.restoredId);
  });
  it("biblioteca vazia é válida; temporários nunca são listados como cópias", async () => {
    expect(await service.list()).toEqual([]);
    const copy = await service.create(); expect(copy.invoiceCount).toBe(0);
    await fs.writeFile(join(root, "backups", ".pending-ficticio.tmp"), "interrompido");
    expect(await service.list()).toHaveLength(1);
    expect((await service.restore(copy.id)).invoiceCount).toBe(0);
  });
  it("recusa adulteração, versões/campos/caminhos desconhecidos e duplicatas antes de escrever", async () => {
    await seed(); const copy = await service.create();
    const path = join(root, "backups", `backup-${copy.id}.json`);
    const original = JSON.parse(await fs.readFile(path, "utf8")) as BackupPackage;
    const changed = structuredClone(original); changed.invoices[0]!.bundle.importedAt = "2020-01-01T00:00:00.000Z";
    for (const invalid of [changed, { ...original, version: 2 }, { ...original, path: "../../library" }, resign({ ...structuredClone(original), invoices: [...original.invoices, original.invoices[0]!] })]) {
      await fs.writeFile(path, JSON.stringify(invalid));
      await expect(service.restore(copy.id)).rejects.toMatchObject({ code: "INVALID_BACKUP" });
    }
    await expect(fs.readdir(join(root, "restores"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(service.restore("../../library")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
  it("recusa origem inexistente, evento fora de ordem e revisão inválida mesmo com novos hashes", async () => {
    await seed(); const copy = await service.create();
    const original = JSON.parse(await fs.readFile(join(root, "backups", `backup-${copy.id}.json`), "utf8")) as BackupPackage;
    const review = structuredClone(original); review.invoices.find(invoice => invoice.reviews.length)!.reviews[0]!.sourceId = "p99-LEFT-l99";
    expect(() => validateBackup(resign(review))).toThrow(expect.objectContaining({ code: "INVALID_BACKUP" }));
    const event = structuredClone(original); event.categories[0]!.event.sequence = 3; event.categories[0]!.integrity = categoryIntegrity(event.categories[0]!.event);
    expect(() => validateBackup(resign(event))).toThrow();
    const assignment = structuredClone(original); const first = assignment.categories[0]!.event;
    if (first.type !== "ASSIGN") throw new Error("Evento sintético inesperado");
    first.assignment.sourceIds = ["p99-LEFT-l99"]; assignment.categories[0]!.integrity = categoryIntegrity(first);
    expect(() => validateBackup(resign(assignment))).toThrow();
  });
  it("recusa arquivo acima de 64 MiB sem carregar seu conteúdo", async () => {
    const copy = await service.create(); await fs.truncate(join(root, "backups", `backup-${copy.id}.json`), MAX_BACKUP_BYTES + 1);
    await expect(service.validate(copy.id)).rejects.toMatchObject({ code: "INVALID_BACKUP" });
  });
  it("falha de publicação não deixa cópia final nem altera registros", async () => {
    const january = await seed(); const before = await library.get(january.id);
    vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("falha fictícia"));
    await expect(service.create()).rejects.toMatchObject({ code: "STORAGE_ERROR" });
    expect(await service.list()).toEqual([]);
    expect(await library.get(january.id)).toEqual(before);
  });
  it("falha depois da primeira escrita da restauração limpa só staging próprio", async () => {
    const january = await seed(); const copy = await service.create(), before = await library.get(january.id);
    const realWrite = fs.writeFile; let writes = 0;
    vi.spyOn(fs, "writeFile").mockImplementation(async (...args) => { if (++writes === 2) throw new Error("interrupção fictícia"); return realWrite(...args); });
    await expect(service.restore(copy.id)).rejects.toMatchObject({ code: "STORAGE_ERROR" });
    expect(writes).toBe(2); expect(await fs.readdir(join(root, "restores"))).toEqual([]);
    expect(await library.get(january.id)).toEqual(before);
    expect(await service.validate(copy.id)).toMatchObject({ invoiceCount: 2 });
  });
  it("biblioteca com registro corrompido não gera backup parcialmente completo", async () => {
    const january = await seed(); await fs.writeFile(join(library.root, january.id, "bundle.json"), "{}");
    await expect(service.create()).rejects.toMatchObject({ code: "CORRUPT_RECORD" });
    expect(await service.list()).toEqual([]);
  });
  it("não segue junction/symlink na raiz de recuperação", async () => {
    await fs.mkdir(join(root, "elsewhere")); await fs.symlink(join(root, "elsewhere"), join(root, "redirect"), "junction");
    const redirected = new BackupService(library, categories, join(root, "redirect"));
    await expect(redirected.create()).rejects.toMatchObject({ code: "STORAGE_ERROR" });
    expect(await fs.readdir(join(root, "elsewhere"))).toEqual([]);
  });
  it("reabertura detecta revisão alterada mesmo que a gravação retorne sucesso", async () => {
    const january = await seed(); const copy = await service.create(), before = await library.get(january.id);
    const realWrite = fs.writeFile;
    vi.spyOn(fs, "writeFile").mockImplementation(async (...args) => {
      if (String(args[0]).includes("review-")) {
        const review = JSON.parse(String(args[1])); review.note = "Conteúdo fictício divergente";
        return realWrite(args[0], JSON.stringify(review), args[2]);
      }
      return realWrite(...args);
    });
    await expect(service.restore(copy.id)).rejects.toMatchObject({ code: "INVALID_BACKUP" });
    expect(await fs.readdir(join(root, "restores"))).toEqual([]);
    expect(await library.get(january.id)).toEqual(before);
  });
  it("recusa UUID de revisão incompatível e limites agregados antes de publicar", async () => {
    await seed(); const copy = await service.create();
    const value = JSON.parse(await fs.readFile(join(root, "backups", `backup-${copy.id}.json`), "utf8")) as BackupPackage;
    value.invoices.find(invoice => invoice.reviews.length)!.reviews[0]!.id = "ABCDEFAB-1234-4234-8234-ABCDEFABCDEF";
    expect(() => validateBackup(resign(value))).toThrow(expect.objectContaining({ code: "INVALID_BACKUP" }));
    const listed = await library.list();
    const spy = vi.spyOn(library, "list").mockResolvedValueOnce({ invoices: Array.from({ length: 501 }, () => listed.invoices[0]!), unavailableCount: 0 });
    await expect(service.create()).rejects.toMatchObject({ code: "BACKUP_LIMIT" }); spy.mockRestore();
    const event = (await categories.events())[0]!;
    vi.spyOn(categories, "events").mockResolvedValueOnce(Array.from({ length: MAX_EVENTS + 1 }, () => event));
    await expect(service.create()).rejects.toMatchObject({ code: "BACKUP_LIMIT" });
    expect(await service.list()).toHaveLength(1);
  });
});
