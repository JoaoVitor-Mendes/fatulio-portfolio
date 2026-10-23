import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { packageRuntime } from "../../scripts/package-runtime.js";

const parent = resolve("tmp"); let root: string;
beforeEach(async () => {
  await mkdir(parent, { recursive: true }); root = await mkdtemp(join(parent, "runtime-package-test-"));
  await cp(resolve("src"), join(root, "src"), { recursive: true });
  await cp(resolve("package.json"), join(root, "package.json"));
  await cp(resolve("pnpm-lock.yaml"), join(root, "pnpm-lock.yaml"));
});
afterEach(async () => {
  if (dirname(root) !== parent || !basename(root).startsWith("runtime-package-test-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});
describe("pacote de runtime", () => {
  it("inclui recursos necessários e hashes, exclui sentinelas privadas e testes", async () => {
    for (const name of [".env", "private-fixtures/credential.json", "faturas itau/fatura.pdf", "outputs/report.json", "src/auth/notas.json", "src/local/web/preview.html"]) {
      const target = join(root, name); await mkdir(dirname(target), { recursive: true }); await writeFile(target, "SENTINELA-FICTICIA");
    }
    const result = await packageRuntime(root);
    const names = result.manifest.files.map(entry => entry.path);
    expect(names).toEqual(expect.arrayContaining(["package.json", "pnpm-lock.yaml", "src/cli/register.mjs", "src/local/server.ts", "src/local/web/login.html", "src/local/web/backups.js"]));
    expect(names.every(name => !/\.(pdf|json|yaml)$/.test(name) || ["package.json", "pnpm-lock.yaml"].includes(name))).toBe(true);
    expect(names.some(name => /\.(test|spec)\.ts$/.test(name))).toBe(false);
    expect(names.some(name => /node_modules|private-fixtures|outputs|preview/.test(name))).toBe(false);
    for (const entry of result.manifest.files) {
      const content = await readFile(join(result.directory, "payload", entry.path));
      expect(entry.bytes).toBe(content.length); expect(entry.sha256).toBe(createHash("sha256").update(content).digest("hex"));
      expect(content.toString()).not.toContain("SENTINELA-FICTICIA");
    }
    const archiveHash = createHash("sha256").update(await readFile(result.archive)).digest("hex");
    expect(JSON.parse(await readFile(join(result.directory, "READY.json"), "utf8"))).toMatchObject({ sha256: archiveHash, fileCount: names.length });
    const extracted = join(root, "extracted"); await mkdir(extracted);
    expect(spawnSync("tar", ["-xzf", result.archive, "-C", extracted], { windowsHide: true }).status).toBe(0);
    expect(JSON.parse(await readFile(join(extracted, "runtime-manifest.json"), "utf8"))).toEqual(result.manifest);
    for (const entry of result.manifest.files) expect(await readFile(join(extracted, entry.path))).toEqual(await readFile(join(root, entry.path)));
    const second = await packageRuntime(root); expect(second.directory).not.toBe(result.directory);
  });
  it("recusa links simbólicos nas fontes e não escreve fora de dist/runtime", async () => {
    await symlink(join(root, "src", "pdf"), join(root, "src", "auth", "vinculo"), "junction");
    await expect(packageRuntime(root)).rejects.toThrow();
    await expect(packageRuntime(root, join(parent, "outro-destino"))).rejects.toThrow();
  });
  it("recusa vínculo no diretório de saída", async () => {
    const target = join(root, "alvo"); await mkdir(target);
    await symlink(target, join(root, "dist"), "junction");
    await expect(packageRuntime(root)).rejects.toThrow();
    expect(await readdir(target)).toEqual([]);
  });
  it("recusa arquivo excessivo sem publicar marcador de conclusão", async () => {
    await writeFile(join(root, "src", "auth", "grande.ts"), Buffer.alloc(4 * 1024 * 1024 + 1));
    await expect(packageRuntime(root)).rejects.toThrow();
    const output = join(root, "dist", "runtime");
    for (const directory of await readdir(output)) {
      expect(await readdir(join(output, directory))).not.toContain("READY.json");
    }
  });
});
