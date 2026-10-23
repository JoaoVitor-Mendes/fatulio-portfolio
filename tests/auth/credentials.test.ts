import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir, symlink } from "node:fs/promises";
import { join, resolve, dirname, basename } from "node:path";
import { readCredential, setPassword, verifyPassword } from "../../src/auth/credentials.js";
import { localConfig } from "../../src/config/local.js";

const parent = resolve("tmp"), password = "senha-sintetica-titular-01";
let root: string;
beforeEach(async () => { await mkdir(parent, { recursive: true }); root = await mkdtemp(join(parent, "auth-credential-")); });
afterEach(async () => {
  if (dirname(root) !== parent || !basename(root).startsWith("auth-credential-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});
describe("credenciais locais", () => {
  it("guarda verificador e salt, aceita somente a senha correta e troca revisão na recuperação", async () => {
    await setPassword(root, password);
    const before = await readCredential(root);
    const raw = await readFile(join(root, "credential.json"), "utf8");
    expect(raw).not.toContain(password);
    expect(await verifyPassword(before, password)).toBe(true);
    expect(await verifyPassword(before, "outra-senha-sintetica")).toBe(false);
    expect(await verifyPassword(before, "curta")).toBe(false);
    await expect(setPassword(root, "nova-senha-sintetica")).rejects.toMatchObject({ code: "AUTH_CONFIG" });
    expect(await readCredential(root)).toEqual(before);
    await setPassword(root, "nova-senha-sintetica", true);
    const next = await readCredential(root);
    expect(next.revision).not.toBe(before.revision); expect(next.salt).not.toBe(before.salt);
    expect(await verifyPassword(next, password)).toBe(false);
    expect(await verifyPassword(next, "nova-senha-sintetica")).toBe(true);
    expect(await readdir(root)).toEqual(["credential.json"]);
  });
  it("recusa credencial ausente, corrompida, grande ou com campos extras", async () => {
    await expect(readCredential(root)).rejects.toMatchObject({ code: "AUTH_CONFIG" });
    for (const value of ["{}", "x".repeat(4097), JSON.stringify({ version: 1, password })]) {
      await writeFile(join(root, "credential.json"), value);
      await expect(readCredential(root)).rejects.toMatchObject({ code: "AUTH_CONFIG" });
      await expect(setPassword(root, password, true)).rejects.toMatchObject({ code: "AUTH_CONFIG" });
    }
  });
  it("recusa senha fora do limite, reset inicial e diretório vinculado", async () => {
    await expect(setPassword(root, "curta")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(setPassword(root, "a".repeat(257))).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(setPassword(root, password, true)).rejects.toMatchObject({ code: "AUTH_CONFIG" });
    const linked = join(root, "vinculo");
    const target = join(root, "destino"); await mkdir(target);
    await symlink(target, linked, "junction");
    await expect(setPassword(linked, password)).rejects.toMatchObject({ code: "AUTH_CONFIG" });
  });
  it("configuração é explícita e argumentos desconhecidos não causam fallback", () => {
    expect(localConfig([])).not.toHaveProperty("auth");
    expect(localConfig(["--auth"])).toHaveProperty("auth.directory");
    expect(() => localConfig(["--aut"])).toThrow();
    expect(() => localConfig(["--auth", "segredo"])).toThrow();
  });
});
