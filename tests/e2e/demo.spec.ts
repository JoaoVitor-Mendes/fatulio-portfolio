import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { seedDemo } from "../../src/local/demo-seed.js";
import { startDemoServer } from "../../src/local/demo.js";
for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
  test(`demonstração pública em ${viewport.width}px sem controles privados`, async ({ page }) => {
    const parent = resolve("tmp"); await mkdir(parent, { recursive: true }); const directory = await mkdtemp(join(parent, "demo-e2e-"));
    await seedDemo(join(directory, "public")); const app = await startDemoServer({ root: join(directory, "public"), port: 0 });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    try {
      await page.setViewportSize(viewport); await page.goto(app.url);
      await expect(page.locator("#demo-banner")).toContainText("dados fictícios");
      await expect(page.getByRole("link", { name: "Área pessoal →" })).toHaveAttribute("href", "https://example.invalid/area-pessoal/");
      await expect(page.locator("#dash-record-count")).toContainText("48");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.locator('input[type="file"]')).toHaveCount(0);
      await expect(page.locator("#open-import, #open-backups, #apply-category, #review-form")).toHaveCount(0);
      await page.locator("#dash-month").selectOption("2026-02");
      await expect(page.locator("#dash-record-count")).toContainText("8");
      await page.locator("#dash-all-months").click();
      await expect(page.locator("#dash-record-count")).toContainText("48");
      await page.locator("#dash-top-purchases button").first().click();
      await expect(page.locator("#demo-purchase")).toBeVisible();
      await expect(page.locator("#demo-detail")).toContainText("FICTICIA");
      await page.locator("#demo-close").click();
      await page.screenshot({ path: `tmp/demo-${viewport.width}.png`, fullPage: true });
      expect(errors).toEqual([]);
    } finally {
      app.server.closeAllConnections(); await new Promise<void>(done => app.server.close(() => done()));
      if (dirname(directory) !== parent || !basename(directory).startsWith("demo-e2e-")) throw new Error();
      await rm(directory, { recursive: true, force: true });
    }
  });
}
