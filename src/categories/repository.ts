import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { InvoiceLibrary } from "../local/library.js";
import { LocalError } from "../local/errors.js";
import {
  assignmentKey, assignmentSchema, categoryEventSchema, categoryIdSchema, createCategorySchema,
  initialCategories, storedCategoryEventSchema, updateCategorySchema, type Category, type CategoryEvent, type CategoryState,
} from "./schema.js";

function normalized(name: string): string { return name.normalize("NFKC").toLocaleLowerCase("pt-BR"); }
export function categoryIntegrity(event: CategoryEvent): string { return createHash("sha256").update(JSON.stringify(event)).digest("hex"); }
function availableName(categories: Category[], name: string, except?: string): boolean {
  return normalized(name) !== "sem categoria" && !categories.some(category => category.id !== except && normalized(category.name) === normalized(name));
}
function apply(state: CategoryState, event: CategoryEvent): void {
  if (event.sequence !== state.revision + 1) throw new LocalError("CORRUPT_RECORD");
  if (event.type === "CREATE") {
    if (event.category.archived || state.categories.some(category => category.id === event.category.id) || !availableName(state.categories, event.category.name)) throw new LocalError("CORRUPT_RECORD");
    state.categories.push(event.category);
  } else if (event.type === "UPDATE") {
    const category = state.categories.find(item => item.id === event.categoryId);
    if (!category || (event.changes.name !== undefined && !availableName(state.categories, event.changes.name, category.id))) throw new LocalError("CORRUPT_RECORD");
    Object.assign(category, event.changes);
  } else {
    const { invoiceId, sourceIds, categoryId } = event.assignment;
    if (categoryId !== null && !state.categories.some(category => category.id === categoryId && !category.archived)) throw new LocalError("CORRUPT_RECORD");
    for (const sourceId of sourceIds) state.assignments[assignmentKey(invoiceId, sourceId)] = categoryId;
  }
  state.revision = event.sequence;
}

/** Eventos imutáveis; uma instância por aplicação, no mesmo volume privado da biblioteca. */
export class CategoryRepository {
  private readonly directory: string;
  private readonly library: InvoiceLibrary;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(library: InvoiceLibrary) { this.library = library; this.directory = join(library.root, "categories"); }
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => undefined);
    return next;
  }
  async events(): Promise<CategoryEvent[]> {
    let info;
    try { info = await lstat(this.directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new LocalError("CORRUPT_RECORD");
    }
    try {
      if (!info.isDirectory() || info.isSymbolicLink()) throw new LocalError("CORRUPT_RECORD");
      const entries = await readdir(this.directory, { withFileTypes: true });
      const events: CategoryEvent[] = [];
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.name.endsWith(".json")) continue; // Temporários interrompidos nunca são publicados.
        if (!/^event-\d{12}\.json$/.test(entry.name) || !entry.isFile()) throw new LocalError("CORRUPT_RECORD");
        const path = join(this.directory, entry.name);
        if ((await lstat(path)).size > 64 * 1024) throw new LocalError("CORRUPT_RECORD");
        const text = await readFile(path, "utf8");
        if (Buffer.byteLength(text) > 64 * 1024) throw new LocalError("CORRUPT_RECORD");
        const stored = storedCategoryEventSchema.parse(JSON.parse(text));
        const event = stored.event;
        if (stored.integrity !== categoryIntegrity(event)) throw new LocalError("CORRUPT_RECORD");
        if (entry.name !== `event-${String(event.sequence).padStart(12, "0")}.json`) throw new LocalError("CORRUPT_RECORD");
        events.push(event);
      }
      return events;
    } catch (error) {
      throw new LocalError("CORRUPT_RECORD");
    }
  }
  async state(): Promise<CategoryState> {
    return replayCategories(await this.events());
  }
  private async append(state: CategoryState, data: unknown): Promise<CategoryState> {
    const event = categoryEventSchema.parse({ ...(data as object), version: 1, sequence: state.revision + 1, at: new Date().toISOString() });
    apply(state, event);
    const name = `event-${String(event.sequence).padStart(12, "0")}.json`;
    if (!/^event-\d{12}\.json$/.test(name)) throw new LocalError("STORAGE_ERROR");
    const temporary = join(this.directory, `.pending-${randomUUID()}.tmp`);
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const info = await lstat(this.directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new LocalError("STORAGE_ERROR");
      await writeFile(temporary, JSON.stringify({ event, integrity: categoryIntegrity(event) }), { flag: "wx", mode: 0o600 });
      await rename(temporary, join(this.directory, name));
      return state;
    } catch {
      await unlink(temporary).catch(() => undefined);
      throw new LocalError("STORAGE_ERROR");
    }
  }
  async create(input: unknown): Promise<CategoryState> {
    return this.serialize(async () => {
      const parsed = createCategorySchema.safeParse(input);
      if (!parsed.success) throw new LocalError("INVALID_INPUT");
      const state = await this.state();
      if (!availableName(state.categories, parsed.data.name)) throw new LocalError("INVALID_INPUT");
      return this.append(state, { type: "CREATE", category: { id: `cat-${randomUUID()}`, name: parsed.data.name, archived: false } });
    });
  }
  async update(id: string, input: unknown): Promise<CategoryState> {
    return this.serialize(async () => {
      const parsed = updateCategorySchema.safeParse(input);
      if (!categoryIdSchema.safeParse(id).success || !parsed.success) throw new LocalError("INVALID_INPUT");
      const state = await this.state();
      if (!state.categories.some(category => category.id === id) ||
        (parsed.data.name !== undefined && !availableName(state.categories, parsed.data.name, id))) throw new LocalError("INVALID_INPUT");
      return this.append(state, { type: "UPDATE", categoryId: id, changes: parsed.data });
    });
  }
  async classify(input: unknown): Promise<CategoryState> {
    return this.serialize(async () => {
      const parsed = assignmentSchema.safeParse(input);
      if (!parsed.success) throw new LocalError("INVALID_INPUT");
      const state = await this.state();
      const categoryId = parsed.data.categoryId;
      if (categoryId !== null && !state.categories.some(category => category.id === categoryId && !category.archived)) throw new LocalError("INVALID_INPUT");
      const invoice = await this.library.get(parsed.data.invoiceId);
      const purchases = new Set(invoice.report.financial!.transactions.flatMap((transaction, index) => {
        const sourceId = invoice.report.financial!.transactionMeta[index]?.sourceId;
        return transaction.type === "PURCHASE" && sourceId ? [sourceId] : [];
      }));
      if (!parsed.data.sourceIds.every(sourceId => purchases.has(sourceId))) throw new LocalError("INVALID_INPUT");
      return this.append(state, { type: "ASSIGN", assignment: parsed.data });
    });
  }
}
export function replayCategories(events: CategoryEvent[]): CategoryState {
  const state: CategoryState = { categories: initialCategories(), assignments: {}, revision: 0 };
  for (const event of events) apply(state, categoryEventSchema.parse(event));
  return state;
}
