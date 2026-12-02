import { test, expect } from "@playwright/test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setPassword } from "../../src/auth/credentials.js";
import { startLocalServer } from "../../src/local/server.js";

test("titular gera código, recupera pelo navegador e entra com a nova senha em tela mobile", async ({ page }) => {
  await mkdir(resolve("tmp"), { recursive: true });
  const root = await mkdtemp(join(resolve("tmp"), "recovery-browser-"));
  const password = "senha-sintetica-browser-atual", next = "senha-sintetica-browser-nova";
  await setPassword(join(root, "auth"), password);
  const app = await startLocalServer({ root: join(root, "library"), port: 0, auth: { directory: join(root, "auth") } });
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(app.url);
    await page.locator("#login-password").fill(password); await page.locator("#login-submit").click();
    await page.locator("#open-account-security").click();
    await page.locator("#account-password").fill(password); await page.locator("#generate-recovery-submit").click();
    await expect(page.locator("#account-code-result")).toBeVisible();
    const code = await page.locator("#account-code").inputValue();
    expect(code).toMatch(/^(?:[A-F0-9]{8}-){5}[A-F0-9]{8}$/);
    await page.locator("#close-account-security").click(); await expect(page.locator("#account-code")).toHaveValue("");
    await page.locator("#logout").click(); await page.locator("#open-recovery").click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "tmp/recovery-form-mobile.png", fullPage: true });
    await page.route("**/api/auth/recover", route => route.abort("failed"));
    await page.locator("#recovery-code").fill(code); await page.locator("#recovery-password").fill(next);
    await page.locator("#recovery-confirm").fill(next); await page.locator("#recovery-submit").click();
    await expect(page.locator("#recovery-error")).toBeVisible();
    await expect(page.locator("#recovery-submit")).toBeEnabled(); await expect(page.locator("#recovery-code")).toHaveValue("");
    await page.unroute("**/api/auth/recover");
    await page.locator("#recovery-code").fill(code); await page.locator("#recovery-password").fill(next);
    await page.locator("#recovery-confirm").fill(password); await page.locator("#recovery-submit").click();
    await expect(page.locator("#recovery-error")).toContainText("não coincidem");
    await page.locator("#recovery-confirm").fill(next); await page.locator("#recovery-submit").click();
    await expect(page.locator("#recovery-success")).toBeVisible();
    await expect(page.locator("#recovery-code")).toHaveValue(""); await expect(page.locator("#recovery-password")).toHaveValue("");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "tmp/recovery-mobile.png", fullPage: true });
    await page.locator("#open-recovery").click(); await page.locator("#recovery-code").fill(code);
    await page.locator("#recovery-password").fill(password); await page.locator("#recovery-confirm").fill(password);
    await page.locator("#recovery-submit").click(); await expect(page.locator("#recovery-error")).toContainText("já utilizado");
    await page.locator("#login-password").fill(next); await page.locator("#login-submit").click();
    await expect(page.locator("#logout")).toBeVisible(); expect(errors).toEqual([]);
  } finally { app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done())); await rm(root, { recursive: true, force: true }); }
});
