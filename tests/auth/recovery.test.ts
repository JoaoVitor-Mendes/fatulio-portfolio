import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { generateRecoveryCode, readCredential, recoverPassword, setPassword, verifyPassword } from "../../src/auth/credentials.js";
import { LocalAuth, LOGIN_WINDOW_MS } from "../../src/auth/session.js";
import { startLocalServer } from "../../src/local/server.js";

const password = "senha-sintetica-recuperacao-01", nextPassword = "senha-sintetica-recuperacao-02";
let root: string;
beforeEach(async () => { await mkdir(resolve("tmp"), { recursive: true }); root = await mkdtemp(join(resolve("tmp"), "recovery-auth-")); await setPassword(join(root, "auth"), password); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("gera código após reautenticação, persiste só hash, rotaciona e consome uma única vez", async () => {
  const directory = join(root, "auth"), before = await readCredential(directory);
  await expect(generateRecoveryCode(directory, nextPassword)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  const code = await generateRecoveryCode(directory, password);
  expect(code).toMatch(/^(?:[A-F0-9]{8}-){5}[A-F0-9]{8}$/);
  expect(await readFile(join(directory, "credential.json"), "utf8")).not.toContain(code.replaceAll("-", "").toLowerCase());
  expect((await readCredential(directory)).revision).toBe(before.revision);
  const replacement = await generateRecoveryCode(directory, password);
  await expect(recoverPassword(directory, code, nextPassword)).rejects.toMatchObject({ code: "RECOVERY_INVALID" });
  const auth = new LocalAuth(directory); const token = await auth.login(password);
  await recoverPassword(directory, replacement.toLowerCase(), nextPassword);
  const after = await readCredential(directory);
  expect(after.recoveryHash).toBeUndefined(); expect(after.revision).not.toBe(before.revision);
  expect(await verifyPassword(after, nextPassword)).toBe(true); expect(await verifyPassword(after, password)).toBe(false);
  await expect(auth.authorize(token)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(recoverPassword(directory, replacement, password)).rejects.toMatchObject({ code: "RECOVERY_INVALID" });
});

it("recusa entrada inválida e recuperação sem código configurado, preservando credenciais", async () => {
  const directory = join(root, "auth"), before = await readCredential(directory);
  await expect(recoverPassword(directory, "0".repeat(48), nextPassword)).rejects.toMatchObject({ code: "RECOVERY_INVALID" });
  const code = await generateRecoveryCode(directory, password);
  const generated = await readCredential(directory);
  await expect(recoverPassword(directory, code, "curta")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(recoverPassword(directory, "inválido", nextPassword)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(await readCredential(directory)).toEqual(generated);
  await setPassword(directory, password, true);
  expect((await readCredential(directory)).recoveryHash).toBeUndefined();
  expect(await verifyPassword(before, password)).toBe(true);
});

it("serializa o consumo concorrente e permite apenas uma troca de senha", async () => {
  const directory = join(root, "auth"), code = await generateRecoveryCode(directory, password);
  const results = await Promise.allSettled([recoverPassword(directory, code, nextPassword), recoverPassword(directory, code, password)]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect((await readCredential(directory)).recoveryHash).toBeUndefined();
});

it("protege geração por sessão e senha, valida origem e revoga sessões após recuperação pública", async () => {
  const directory = join(root, "auth");
  const app = await startLocalServer({ root: join(root, "library"), port: 0, auth: { directory } });
  const post = (path: string, value: unknown, cookie = "", origin = app.url) => fetch(app.url + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie }, body: JSON.stringify(value) });
  try {
    expect((await post("/api/auth/recovery-code", { password })).status).toBe(401);
    const login = await post("/api/auth/login", { password }); const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect((await post("/api/auth/recovery-code", { password: nextPassword }, cookie)).status).toBe(401);
    const generated = await post("/api/auth/recovery-code", { password }, cookie); expect(generated.status).toBe(200);
    expect(generated.headers.get("cache-control")).toBe("no-store");
    const { code } = await generated.json() as { code: string };
    expect((await post("/api/auth/recover", { code, password: nextPassword }, "", "https://externo.test")).status).toBe(403);
    expect((await post("/api/auth/recover", { code, password: nextPassword, extra: true })).status).toBe(422);
    const recovered = await post("/api/auth/recover", { code, password: nextPassword }); expect(recovered.status).toBe(200);
    expect(recovered.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await fetch(app.url + "/api/invoices", { headers: { Cookie: cookie } })).status).toBe(401);
    expect((await post("/api/auth/recover", { code, password })).status).toBe(422);
    expect((await post("/api/auth/login", { password: nextPassword })).status).toBe(200);
  } finally { app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done())); }
});

it("limita tentativas de recuperação separadamente do login e libera após a janela", async () => {
  let now = 0;
  const directory = join(root, "auth"), code = await generateRecoveryCode(directory, password);
  const app = await startLocalServer({ root: join(root, "library"), port: 0, auth: { directory, now: () => now } });
  const post = (path: string, value: unknown) => fetch(app.url + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: app.url }, body: JSON.stringify(value) });
  try {
    for (let i = 0; i < 5; i++) expect((await post("/api/auth/recover", { code: "0".repeat(48), password: nextPassword })).status).toBe(422);
    expect((await post("/api/auth/recover", { code, password: nextPassword })).status).toBe(429);
    expect((await post("/api/auth/login", { password })).status).toBe(200);
    now = LOGIN_WINDOW_MS;
    expect((await post("/api/auth/recover", { code, password: nextPassword })).status).toBe(200);
  } finally { app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done())); }
});
