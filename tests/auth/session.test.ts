import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve, dirname, basename } from "node:path";
import { setPassword } from "../../src/auth/credentials.js";
import { LocalAuth, ABSOLUTE_MS, IDLE_MS, LOGIN_LIMIT, LOGIN_WINDOW_MS } from "../../src/auth/session.js";

const parent = resolve("tmp"), password = "senha-sintetica-sessao-01";
let root: string;
beforeAll(async () => { await mkdir(parent, { recursive: true }); root = await mkdtemp(join(parent, "auth-session-")); await setPassword(root, password); });
afterAll(async () => {
  if (dirname(root) !== parent || !basename(root).startsWith("auth-session-")) throw new Error("Temporário fora do escopo");
  await rm(root, { recursive: true, force: true });
});
describe("sessões do titular", () => {
  it("expira por inatividade e não aceita tokens inventados nem reinício", async () => {
    let now = 0; const auth = new LocalAuth(root, () => now); await auth.initialize();
    const token = await auth.login(password);
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    await auth.authorize(token);
    await expect(auth.authorize("forjado")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(new LocalAuth(root).authorize(token)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    now = IDLE_MS;
    await expect(auth.authorize(token)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("atividade não ultrapassa oito horas e logout revoga imediatamente", async () => {
    let now = 0; const auth = new LocalAuth(root, () => now);
    const token = await auth.login(password);
    for (now = IDLE_MS / 2; now < ABSOLUTE_MS; now += IDLE_MS / 2) await auth.authorize(token);
    await expect(auth.authorize(token)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const next = await auth.login(password); auth.logout(next);
    await expect(auth.authorize(next)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("limita tentativas inclusive concorrentes e libera após a janela", () => {
    let now = 0; const auth = new LocalAuth(root, () => now);
    auth.reserveAttempt();
    expect(() => auth.reserveAttempt()).toThrowError(expect.objectContaining({ code: "LOGIN_LIMIT" }));
    auth.releaseAttempt();
    for (let i = 1; i < LOGIN_LIMIT; i++) { auth.reserveAttempt(); auth.releaseAttempt(); }
    expect(() => auth.reserveAttempt()).toThrowError(expect.objectContaining({ code: "LOGIN_LIMIT" }));
    now = LOGIN_WINDOW_MS; auth.reserveAttempt(); auth.releaseAttempt();
  });
  it("recuperação revoga todas as sessões e senha antiga deixa de entrar", async () => {
    const auth = new LocalAuth(root); const token = await auth.login(password);
    const nextPassword = "senha-sintetica-recuperada-02";
    await setPassword(root, nextPassword, true);
    await expect(auth.authorize(token)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(auth.login(password)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const next = await auth.login(nextPassword); await auth.authorize(next);
    await setPassword(root, password, true);
  });
});
