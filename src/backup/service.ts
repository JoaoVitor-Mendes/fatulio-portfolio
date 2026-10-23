import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { InvoiceLibrary, boundedRead, bundleSchema, digest } from "../local/library.js";
import { CategoryRepository, categoryIntegrity } from "../categories/repository.js";
import { LocalError } from "../local/errors.js";
import { backupIdSchema, backupPayloadSchema, backupSummary, MAX_BACKUP_BYTES, MAX_EVENTS, MAX_INVOICES, validateBackup, type InvoiceSnapshot } from "./schema.js";

async function directory(path: string): Promise<void> {
  await fs.mkdir(path, { recursive: true, mode: 0o700 });
  const info = await fs.lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new LocalError("STORAGE_ERROR");
}
async function fresh(path: string): Promise<void> {
  try { await fs.lstat(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  throw new LocalError("STORAGE_ERROR");
}
export class BackupService {
  readonly root: string;
  private readonly backups: string;
  private readonly restores: string;
  private readonly library: InvoiceLibrary;
  private readonly categories: CategoryRepository;
  constructor(library: InvoiceLibrary, categories: CategoryRepository, root: string) {
    this.library = library; this.categories = categories;
    this.root = resolve(root); this.backups = join(this.root, "backups"); this.restores = join(this.root, "restores");
    if ([this.backups, this.restores].includes(resolve(library.root))) throw new LocalError("STORAGE_ERROR");
  }
  private async checkRoot(create = false) {
    if (create) await directory(this.root);
    else { const info = await fs.lstat(this.root); if (!info.isDirectory() || info.isSymbolicLink()) throw new LocalError("STORAGE_ERROR"); }
  }
  private async read(id: string) {
    if (!backupIdSchema.safeParse(id).success) throw new LocalError("INVALID_INPUT");
    try {
      await this.checkRoot();
      const info = await fs.lstat(this.backups);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new LocalError("INVALID_BACKUP");
      const text = await boundedRead(join(this.backups, `backup-${id}.json`), MAX_BACKUP_BYTES);
      return validateBackup(JSON.parse(text));
    } catch (error) {
      if (error instanceof LocalError && error.code === "INVALID_INPUT") throw error;
      throw new LocalError("INVALID_BACKUP");
    }
  }
  async list() {
    try {
      await this.checkRoot();
      const info = await fs.lstat(this.backups);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new LocalError("STORAGE_ERROR");
      const entries = await fs.readdir(this.backups, { withFileTypes: true });
      if (entries.length > 5000) throw new LocalError("BACKUP_LIMIT");
      const copies = [];
      for (const entry of entries) {
        const match = /^backup-([a-f0-9-]{36})\.json$/.exec(entry.name);
        if (!match || !backupIdSchema.safeParse(match[1]).success || !entry.isFile()) continue;
        const info = await fs.lstat(join(this.backups, entry.name));
        if (!info.isFile() || info.isSymbolicLink()) continue;
        copies.push({ id: match[1]!, modifiedAt: info.mtime.toISOString(), bytes: info.size });
      }
      return copies.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.id.localeCompare(b.id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      if (error instanceof LocalError) throw error;
      throw new LocalError("STORAGE_ERROR");
    }
  }
  async create() {
    const listed = await this.library.list();
    if (listed.unavailableCount) throw new LocalError("CORRUPT_RECORD");
    if (listed.invoices.length > MAX_INVOICES) throw new LocalError("BACKUP_LIMIT");
    const snapshots: InvoiceSnapshot[] = [];
    let approximateBytes = 0, reviews = 0;
    for (const item of listed.invoices) {
      const invoice = await this.library.get(item.id);
      const bundle = bundleSchema.parse(JSON.parse(await boundedRead(join(this.library.root, item.id, "bundle.json"))));
      const snapshot = { bundle, reviews: invoice.reviews };
      approximateBytes += Buffer.byteLength(JSON.stringify(snapshot)); reviews += snapshot.reviews.length;
      if (approximateBytes > MAX_BACKUP_BYTES || reviews > MAX_EVENTS) throw new LocalError("BACKUP_LIMIT");
      snapshots.push(snapshot);
    }
    // Limitar a fonte antes de carregar todos os eventos em memória.
    try {
      const folder = join(this.library.root, "categories");
      const info = await fs.lstat(folder);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new LocalError("CORRUPT_RECORD");
      const entries = (await fs.readdir(folder, { withFileTypes: true })).filter(entry => entry.name.endsWith(".json"));
      if (entries.length > MAX_EVENTS) throw new LocalError("BACKUP_LIMIT");
      let bytes = approximateBytes;
      for (const entry of entries) { bytes += (await fs.lstat(join(folder, entry.name))).size; if (bytes > MAX_BACKUP_BYTES) throw new LocalError("BACKUP_LIMIT"); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const events = await this.categories.events();
    if (events.length > MAX_EVENTS) throw new LocalError("BACKUP_LIMIT");
    const categories = events.map(event => ({ event, integrity: categoryIntegrity(event) }));
    const payload = backupPayloadSchema.parse({ version: 1, kind: "fatulio-local-backup", createdAt: new Date().toISOString(), invoices: snapshots, categories,
      manifest: { algorithm: "SHA-256", invoiceCount: snapshots.length, reviewCount: reviews, categoryEventCount: categories.length,
        invoices: snapshots.map(snapshot => ({ id: snapshot.bundle.id, hash: digest(snapshot) })), categoriesHash: digest(categories) } });
    const value = validateBackup({ ...payload, integrity: digest(payload) });
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > MAX_BACKUP_BYTES) throw new LocalError("BACKUP_LIMIT");
    const id = randomUUID(), target = join(this.backups, `backup-${id}.json`), temporary = join(this.backups, `.pending-${id}.tmp`);
    try {
      await this.checkRoot(true); await directory(this.backups); await fresh(target);
      const file = await fs.open(temporary, "wx", 0o600);
      try { await file.writeFile(text); await file.sync(); } finally { await file.close(); }
      validateBackup(JSON.parse(await boundedRead(temporary, MAX_BACKUP_BYTES)));
      await fs.rename(temporary, target);
      return { id, bytes: Buffer.byteLength(text), ...backupSummary(value) };
    } catch (error) {
      await fs.unlink(temporary).catch(() => undefined);
      if (error instanceof LocalError) throw error;
      throw new LocalError("STORAGE_ERROR");
    }
  }
  async validate(id: string) { return { id, ...backupSummary(await this.read(id)) }; }
  async restore(id: string) {
    const value = await this.read(id); // Nenhuma escrita antes de validar todo o pacote.
    let staging: string | undefined;
    const restoredId = randomUUID(), target = join(this.restores, restoredId);
    try {
      await this.checkRoot(true); await directory(this.restores); await fresh(target);
      staging = await fs.mkdtemp(join(this.restores, ".pending-"));
      for (const snapshot of value.invoices) {
        const folder = join(staging, snapshot.bundle.id); await directory(folder);
        await fs.writeFile(join(folder, "bundle.json"), JSON.stringify(snapshot.bundle), { flag: "wx", mode: 0o600 });
        for (const review of snapshot.reviews) await fs.writeFile(join(folder, `review-${review.id}.json`), JSON.stringify(review), { flag: "wx", mode: 0o600 });
      }
      if (value.categories.length) {
        const folder = join(staging, "categories"); await directory(folder);
        for (const stored of value.categories) await fs.writeFile(join(folder, `event-${String(stored.event.sequence).padStart(12, "0")}.json`), JSON.stringify(stored), { flag: "wx", mode: 0o600 });
      }
      const restored = new InvoiceLibrary(staging);
      const listed = await restored.list();
      if (listed.unavailableCount || listed.invoices.length !== value.invoices.length) throw new LocalError("INVALID_BACKUP");
      for (const snapshot of value.invoices) {
        const invoice = await restored.get(snapshot.bundle.id);
        const bundle = bundleSchema.parse(JSON.parse(await boundedRead(join(staging, snapshot.bundle.id, "bundle.json"))));
        const reviews = snapshot.reviews.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        if (digest({ bundle, reviews: invoice.reviews }) !== digest({ bundle: snapshot.bundle, reviews })) throw new LocalError("INVALID_BACKUP");
      }
      const categoryRepository = new CategoryRepository(restored);
      await categoryRepository.state();
      if (digest(await categoryRepository.events()) !== digest(value.categories.map(stored => stored.event))) throw new LocalError("INVALID_BACKUP");
      await fs.rename(staging, target); staging = undefined;
      return { id, restoredId, ...backupSummary(value) };
    } catch (error) {
      if (staging && dirname(resolve(staging)) === this.restores && basename(staging).startsWith(".pending-")) await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
      if (error instanceof LocalError) throw error;
      throw new LocalError("STORAGE_ERROR");
    }
  }
}
