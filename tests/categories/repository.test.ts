import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { extractPdfText } from "../../src/pdf/index.js";
import { buildItauAuditReport, parseItauInvoiceWithAudit, type ItauAuditReport } from "../../src/institutions/itau/index.js";
import { buildParseReport, type ParseReport } from "../../src/cli/parse-report.js";
import { InvoiceLibrary } from "../../src/local/library.js";
import { CategoryRepository } from "../../src/categories/repository.js";
import { assignmentKey } from "../../src/categories/schema.js";

const parent = resolve("tmp");
let root: string, bytes: Buffer, report: ParseReport, audit: ItauAuditReport, library: InvoiceLibrary, repository: CategoryRepository;
beforeAll(async () => {
  bytes = await readFile("tests/fixtures/synthetic/itau-like/itau-like-invoice.pdf");
  const extracted = await extractPdfText(bytes, { password: "senha-ficticia-itau-like-02" });
  const parsed = parseItauInvoiceWithAudit(extracted);
  report = buildParseReport(extracted, parsed.outcome, { includeText: false }); audit = buildItauAuditReport(parsed.audit);
});
beforeEach(async () => {
  await mkdir(parent, { recursive: true }); root = await mkdtemp(join(parent, "category-test-"));
  library = new InvoiceLibrary(root); repository = new CategoryRepository(library);
});
afterEach(async () => {
  if (dirname(root) !== parent || !basename(root).startsWith("category-test-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});
async function invoice() {
  const { invoice } = await library.save(bytes, report, audit);
  const sources = invoice.report.financial!.transactions.flatMap((t, i) => t.type === "PURCHASE" ? [invoice.report.financial!.transactionMeta[i]!.sourceId!] : []);
  return { id: invoice.id, sources };
}

describe("categorias persistentes", () => {
  it("inicializa categorias sem gravar e sem exigir migração da biblioteca", async () => {
    expect((await repository.state()).categories).toHaveLength(9);
    expect((await repository.state()).assignments).toEqual({});
    expect(await readdir(root)).toEqual([]);
  });
  it("cria e renomeia preservando identificador e histórico após reinício", async () => {
    let state = await repository.create({ name: "Viagens" });
    const id = state.categories.find(c => c.name === "Viagens")!.id;
    state = await repository.update(id, { name: "Férias" });
    const reopened = new CategoryRepository(library);
    expect((await reopened.state()).categories.find(c => c.id === id)?.name).toBe("Férias");
    expect((await reopened.events()).map(event => event.type)).toEqual(["CREATE", "UPDATE"]);
  });
  it("recusa nomes duplicados, reservados e campos desconhecidos", async () => {
    for (const name of [" Alimentação ", "sem categoria", "", "bad\u0000name"]) {
      await expect(repository.create({ name })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    await expect(repository.create({ name: "Categoria", amountCents: 1 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
  it("classifica lote, reclassifica e reabre sem reescrever import/audit", async () => {
    const { id, sources } = await invoice();
    const original = await readFile(join(root, id, "bundle.json"), "utf8");
    await repository.classify({ invoiceId: id, sourceIds: sources.slice(0, 2), categoryId: "cat-food" });
    await repository.classify({ invoiceId: id, sourceIds: [sources[0]], categoryId: "cat-shopping" });
    const state = await new CategoryRepository(new InvoiceLibrary(root)).state();
    expect(state.assignments[assignmentKey(id, sources[0]!)]).toBe("cat-shopping");
    expect(state.assignments[assignmentKey(id, sources[1]!)]).toBe("cat-food");
    expect((await repository.events()).filter(event => event.type === "ASSIGN")).toHaveLength(2);
    expect(await readFile(join(root, id, "bundle.json"), "utf8")).toBe(original);
    expect((await library.list()).invoices).toHaveLength(1);
  });
  it("categoria arquivada preserva vínculos e recusa novas classificações", async () => {
    const { id, sources } = await invoice();
    await repository.classify({ invoiceId: id, sourceIds: [sources[0]], categoryId: "cat-food" });
    await repository.update("cat-food", { archived: true });
    await expect(repository.classify({ invoiceId: id, sourceIds: [sources[1]], categoryId: "cat-food" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect((await repository.state()).assignments[assignmentKey(id, sources[0]!)]).toBe("cat-food");
    await repository.classify({ invoiceId: id, sourceIds: [sources[0]], categoryId: null });
    expect((await repository.state()).assignments[assignmentKey(id, sources[0]!)]).toBeNull();
  });
  it("não classifica pagamento, fonte inexistente, duplicada ou de outra fatura", async () => {
    const { id, sources } = await invoice();
    const index = report.financial!.transactions.findIndex(transaction => transaction.type === "PAYMENT");
    const payment = report.financial!.transactionMeta[index]!.sourceId!;
    for (const sourceIds of [[payment], ["p99-LEFT-l1"], [sources[0], sources[0]]]) {
      await expect(repository.classify({ invoiceId: id, sourceIds, categoryId: "cat-food" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    await expect(repository.classify({ invoiceId: "a".repeat(64), sourceIds: [sources[0]], categoryId: "cat-food" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await repository.state()).revision).toBe(0);
  });
  it("serializa operações concorrentes do mesmo processo sem perder eventos", async () => {
    await Promise.all([repository.create({ name: "A" }), repository.create({ name: "B" })]);
    expect((await repository.state()).revision).toBe(2);
    expect((await repository.events()).map(event => event.sequence)).toEqual([1, 2]);
  });
  it("detecta evento adulterado e não esconde corrupção como ausência de categorias", async () => {
    await repository.create({ name: "Teste" });
    const path = join(root, "categories/event-000000000001.json");
    const stored = JSON.parse(await readFile(path, "utf8")); stored.event.category.name = "Alterado";
    await writeFile(path, JSON.stringify(stored));
    await expect(repository.state()).rejects.toMatchObject({ code: "CORRUPT_RECORD" });
    await expect(repository.create({ name: "Nova" })).rejects.toMatchObject({ code: "CORRUPT_RECORD" });
  });
  it("temporário não publicado é ignorado; sequência incompleta é recusada", async () => {
    await repository.create({ name: "Teste" });
    await writeFile(join(root, "categories/.pending-test.tmp"), "parcial");
    expect((await repository.state()).revision).toBe(1);
    await writeFile(join(root, "categories/event-000000000002.json"), "{");
    await expect(repository.state()).rejects.toMatchObject({ code: "CORRUPT_RECORD" });
  });
});
