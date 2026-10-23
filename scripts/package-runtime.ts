import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const modules = new Set(["schemas", "pdf", "auth", "analytics", "backup", "categories", "config", "cli", "local", "money", "institutions"]);
const webAssets = new Set(["index.html", "app.js", "style.css", "dashboard.js", "importer.js", "backups.js", "login.html", "login.js", "auth.css", "demo.html", "demo.js"]);
const MAX_FILE = 4 * 1024 * 1024, MAX_TOTAL = 32 * 1024 * 1024;
const hash = (content: Uint8Array | string) => createHash("sha256").update(content).digest("hex");
function fail(): never { throw new Error("Não foi possível empacotar o runtime. Confira arquivos permitidos, vínculos e tar do sistema."); }
async function checkDirectory(path: string): Promise<void> {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail();
}
async function makeDirectory(path: string): Promise<void> {
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  await checkDirectory(path);
}
async function boundedSource(path: string): Promise<Buffer> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE) fail();
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(MAX_FILE + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_FILE) fail();
    return buffer.subarray(0, length);
  } finally { await handle.close(); }
}

export async function packageRuntime(projectRoot: string, outputRoot = join(projectRoot, "dist", "runtime")) {
  const root = resolve(projectRoot), output = resolve(outputRoot);
  if (output !== join(root, "dist", "runtime")) fail();
  await checkDirectory(root); await checkDirectory(join(root, "src"));
  const names = ["package.json", "pnpm-lock.yaml"];
  async function walk(directory: string, prefix: string): Promise<void> {
    await checkDirectory(directory);
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const name = `${prefix}/${item.name}`;
      if (item.isSymbolicLink()) fail();
      if (item.isDirectory()) {
        if (item.name.startsWith(".") || ["node_modules", "private-fixtures", "fixtures", "tests", "__tests__", "outputs"].includes(item.name)) continue;
        await walk(join(directory, item.name), name);
      } else if (item.isFile()) {
        const allowed = name.startsWith("src/local/web/") ? name.split("/").length === 4 && webAssets.has(item.name) :
          item.name.endsWith(".ts") && !/\.(test|spec)\.ts$/.test(item.name) || name === "src/cli/register.mjs";
        if (allowed) names.push(name);
      }
    }
  }
  for (const module of [...modules].sort()) await walk(join(root, "src", module), `src/${module}`);
  const required = ["src/cli/register.mjs", "src/local/bin.ts", "src/local/server.ts", "src/auth/bin.ts", ...[...webAssets].map(name => `src/local/web/${name}`)];
  if (required.some(name => !names.includes(name)) || names.length > 256) fail();
  names.sort();
  await makeDirectory(join(root, "dist")); await makeDirectory(output);
  const id = randomUUID(); const directory = join(output, id);
  await mkdir(directory, { mode: 0o700 });
  const payload = join(directory, "payload"); await mkdir(payload, { mode: 0o700 });
  const entries: { path: string; bytes: number; sha256: string }[] = [];
  let total = 0;
  for (const name of names) {
    const content = await boundedSource(join(root, name));
    total += content.length; if (total > MAX_TOTAL) fail();
    const target = join(payload, name);
    await mkdir(resolve(target, ".."), { recursive: true, mode: 0o700 });
    await writeFile(target, content, { flag: "wx", mode: 0o600 });
    entries.push({ path: name, bytes: content.length, sha256: hash(content) });
  }
  const manifest = { version: 1, kind: "fatulio-runtime", createdAt: new Date().toISOString(), files: entries };
  const manifestName = "runtime-manifest.json";
  await writeFile(join(payload, manifestName), JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
  const archive = join(directory, "fatulio-runtime.tgz");
  const result = spawnSync("tar", ["-czf", archive, "-C", payload, "--", ...names, manifestName], { encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) fail();
  const listing = spawnSync("tar", ["-tzf", archive], { encoding: "utf8", windowsHide: true });
  if (listing.error || listing.status !== 0) fail();
  const actual = listing.stdout.trim().split(/\r?\n/).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...names, manifestName].sort())) fail();
  const archiveHash = hash(await readFile(archive));
  await writeFile(join(directory, "fatulio-runtime.tgz.sha256"), `${archiveHash}  fatulio-runtime.tgz\n`, { flag: "wx", mode: 0o600 });
  await writeFile(join(directory, "READY.json"), JSON.stringify({ version: 1, archive: basename(archive), sha256: archiveHash, fileCount: names.length }), { flag: "wx", mode: 0o600 });
  return { directory, archive, manifest, fileCount: names.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const root = fileURLToPath(new URL("../", import.meta.url));
    const result = await packageRuntime(root);
    process.stdout.write(`Runtime criado: ${relative(root, result.archive).split(sep).join("/")} (${result.fileCount} arquivos e manifest).\n`);
  } catch {
    process.stderr.write("Falha ao criar runtime. Confira os arquivos permitidos e tar. Pacotes sem READY.json não estão concluídos.\n");
    process.exitCode = 1;
  }
}
