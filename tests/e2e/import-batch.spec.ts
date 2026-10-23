import { readFile } from "node:fs/promises";
import { test, expect, syntheticPdf, syntheticPassword } from "./fixtures.js";

test("lote sequencial continua após senha errada e tenta novamente apenas o arquivo com erro", async ({ page, app }) => {
  const bytes = await readFile(syntheticPdf);
  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  let calls = 0, active = 0, maximumActive = 0;
  page.on("request", request => { if (request.url() === app.url + "/api/import") { active++; maximumActive = Math.max(maximumActive, active); } });
  page.on("requestfinished", request => { if (request.url() === app.url + "/api/import") active--; });
  await page.route("**/api/import", async route => { calls++; if (calls === 1) await gate; await route.continue(); });
  await page.goto(app.url);
  await page.locator("#welcome-import").click();
  await page.locator("#pdf").setInputFiles(["primeira.pdf", "segunda.pdf", "terceira.pdf"].map(name => ({ name, mimeType: "application/pdf", buffer: bytes })));
  await page.locator("#password").fill(syntheticPassword);
  await page.getByLabel("Senha de segunda.pdf", { exact: true }).fill("senha-sintetica-incorreta");
  await page.locator("#import-submit").click();
  await expect(page.locator("#import-progress")).toContainText("1 de 3: primeira.pdf");
  await expect(page.locator("#pdf")).toBeDisabled();
  await expect(page.locator("#close-import")).toBeDisabled();
  await expect(page.locator("#password")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.locator("#import-dialog")).toBeVisible();
  release();
  await expect(page.locator("#import-summary")).toContainText("1 importada(s), 1 já existente(s), 1 com erro");
  await expect(page.getByLabel("Senha de segunda.pdf", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Senha de segunda.pdf", { exact: true })).toHaveValue("");
  await expect(page.locator("#invoice-list .invoice-card")).toHaveCount(1);
  expect(calls).toBe(3); expect(maximumActive).toBe(1);
  await page.setViewportSize({ width: 480, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
  const box = await page.locator("#import-dialog").boundingBox(); expect(box!.width).toBeLessThanOrEqual(480);
  await page.screenshot({ path: "tmp/import-batch-narrow.png", fullPage: true });
  await page.getByLabel("Senha de segunda.pdf", { exact: true }).fill(syntheticPassword);
  await page.getByRole("button", { name: "Tentar novamente as falhas", exact: true }).click();
  await expect(page.locator("#import-summary")).toContainText("1 importada(s), 2 já existente(s), 0 com erro");
  expect(calls).toBe(4);
  await expect(page.locator("#import-submit")).toBeDisabled();
  await expect(page.locator("#import-queue [data-state=duplicate]")).toHaveCount(2);
  await expect(page.getByLabel("Senha de segunda.pdf", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Concluir", exact: true }).click();
  await expect(page.locator("#import-queue li")).toHaveCount(0);
  await page.locator("#open-import").click();
  await expect(page.locator("#password")).toHaveValue("");
  await expect(page.locator("#pdf")).toHaveValue("");
  await expect(page.locator("#import-summary")).toBeHidden();
  const listed = await app.library.list(); expect(listed.invoices).toHaveLength(1);
});

test("limites de seleção e arquivo inválido não impedem os PDFs válidos", async ({ page, app }) => {
  let calls = 0;
  page.on("request", request => { if (request.url() === app.url + "/api/import") calls++; });
  await page.goto(app.url);
  await page.locator("#welcome-import").click();
  await page.locator("#pdf").setInputFiles(Array.from({ length: 21 }, (_, index) => ({ name: `${index}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("fictício") })));
  await expect(page.locator("#import-error")).toContainText("no máximo 20 PDFs");
  await expect(page.locator("#pdf")).toHaveValue(""); expect(calls).toBe(0);
  await page.locator("#pdf").setInputFiles([
    { name: "vazio.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) },
    { name: "grande.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(20 * 1024 * 1024 + 1) },
    { name: "valida.pdf", mimeType: "application/pdf", buffer: await readFile(syntheticPdf) },
  ]);
  await expect(page.locator("#import-queue")).toContainText("Arquivo vazio");
  await expect(page.locator("#import-queue")).toContainText("ultrapassa 20 MiB");
  await page.locator("#password").fill(syntheticPassword);
  await page.locator("#import-submit").click();
  await expect(page.locator("#import-summary")).toContainText("1 importada(s), 0 já existente(s), 2 com erro");
  expect(calls).toBe(1);
  await expect(page.locator("#import-submit")).toBeDisabled();
});
