import { test, expect } from "@playwright/test";
import { mkdir, mkdtemp, rm, readdir, readFile } from "node:fs/promises";
import { join, resolve, basename, dirname } from "node:path";
import { setPassword } from "../../src/auth/credentials.js";
import { startLocalServer } from "../../src/local/server.js";
import { buildHistoryPdf } from "../fixtures/synthetic/itau-history.js";
import { IDLE_MS } from "../../src/auth/session.js";

const password = "senha-sintetica-browser-01", parent = resolve("tmp");
test("entrada, importação, dashboard, backup, expiração, recuperação e saída no modo autenticado", async ({ page }) => {
  await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, "auth-browser-"));
  const directory = join(root, "auth"); await setPassword(directory, password);
  let now = 0;
  const app = await startLocalServer({ root: join(root, "library"), port: 0, auth: { directory, now: () => now } });
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const enter = async (value: string) => {
      await page.locator("#login-password").fill(value); await page.locator("#login-submit").click();
    };
    await page.goto(app.url); await expect(page).toHaveURL(app.url + "/login");
    await enter("senha-incorreta-sintetica");
    await expect(page.locator("#login-error")).toContainText("Senha incorreta");
    await expect(page.locator("#login-password")).toHaveValue("");
    await expect(page.locator("#login-submit")).toBeEnabled();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "tmp/auth-login-narrow.png", fullPage: true });
    await enter(password); await expect(page.locator("#logout")).toBeVisible();
    expect(await page.evaluate(() => document.cookie)).not.toContain("fatulio_session");
    await page.locator("#welcome-import").click();
    await page.locator("#pdf").setInputFiles({ name: "fatura-sintetica.pdf", mimeType: "application/pdf", buffer: await buildHistoryPdf("january") });
    await page.locator("#import-submit").click(); await expect(page.locator("#row-count")).toHaveText("3 registros");
    await page.locator("#dashboard-show").click();
    await expect(page.locator("#dashboard")).toBeVisible();
    await page.locator("#open-backups").click(); await page.locator("#create-backup").click();
    await expect(page.locator("#backup-result")).toContainText("Cópia criada e validada. 1 fatura(s)");
    const backupRoot = join(root, "library", ".recovery", "backups");
    const backupName = (await readdir(backupRoot)).find(name => name.endsWith(".json"))!;
    const backupText = await readFile(join(backupRoot, backupName), "utf8");
    const credentialText = await readFile(join(directory, "credential.json"), "utf8");
    expect(backupText).not.toContain(JSON.parse(credentialText).hash);
    expect(backupText).not.toContain(password);
    await page.locator("#close-backups").click();
    now = IDLE_MS;
    await page.locator("#refresh").click(); await expect(page).toHaveURL(app.url + "/login");
    await enter(password); await expect(page.locator("#logout")).toBeVisible();
    await setPassword(directory, "senha-sintetica-recuperada", true);
    await page.locator("#refresh").click(); await expect(page).toHaveURL(app.url + "/login");
    await enter("senha-sintetica-recuperada"); await expect(page.locator("#logout")).toBeVisible();
    const cookie = (await page.context().cookies()).find(item => item.name.startsWith("fatulio_session_"))!;
    expect(cookie.httpOnly).toBe(true); expect(cookie.sameSite).toBe("Strict");
    await page.locator("#logout").click(); await expect(page).toHaveURL(app.url + "/login");
    expect((await page.request.get(app.url + "/api/invoices")).status()).toBe(401);
    expect((await app.library.list()).invoices).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done()));
    if (dirname(root) !== parent || !basename(root).startsWith("auth-browser-")) throw new Error("Temporário fora do escopo");
    await rm(root, { recursive: true, force: true });
  }
});

test("falha de rede libera formulário e não conserva a senha", async ({ page }) => {
  await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, "auth-browser-"));
  await setPassword(join(root, "auth"), password);
  const app = await startLocalServer({ root: join(root, "library"), port: 0, auth: { directory: join(root, "auth") } });
  try {
    await page.goto(app.url); await page.route("**/api/auth/login", route => route.abort("failed"));
    await page.locator("#login-password").fill(password); await page.locator("#login-submit").click();
    await expect(page.locator("#login-error")).toBeVisible();
    await expect(page.locator("#login-password")).toHaveValue("");
    await expect(page.locator("#login-submit")).toBeEnabled();
    await expect(page.locator("#login-form")).toHaveAttribute("aria-busy", "false");
    await page.unroute("**/api/auth/login");
    await page.locator("#login-password").fill(password); await page.locator("#login-submit").click();
    await expect(page.locator("#logout")).toBeVisible();
    await page.clock.install();
    await page.route("**/api/auth/logout", () => {});
    await page.locator("#logout").click();
    await page.clock.fastForward(15_100);
    await expect(page.locator("#notice")).toContainText("A saída excedeu 15 segundos");
    await expect(page.locator("#logout")).toBeEnabled();
  } finally {
    app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done()));
    if (dirname(root) !== parent || !basename(root).startsWith("auth-browser-")) throw new Error("Temporário fora do escopo");
    await rm(root, { recursive: true, force: true });
  }
});
