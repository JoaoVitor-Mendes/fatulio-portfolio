import { test, expect, syntheticPdf, syntheticPassword } from "./fixtures.js";

test("todos os meses já exibidos não apresenta cursor de carregamento permanente", async ({ page, app }) => {
  await page.goto(app.url);
  await page.locator("#dashboard-show").click();
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#dash-all-months")).toBeDisabled();
  await expect(page.locator("#dash-all-months")).not.toHaveCSS("cursor", "wait");
  await expect(page.locator("#dash-all-months")).toHaveText("Todos os meses exibidos");
});

test("Ver todos os meses com consulta sem resposta termina em erro e permite tentar novamente", async ({ page, app }) => {
  await page.goto(app.url);
  await page.locator("#welcome-import").click();
  await page.locator("#pdf").setInputFiles(syntheticPdf);
  await page.locator("#password").fill(syntheticPassword);
  await page.locator("#import-submit").click();
  await expect(page.locator("#row-count")).toHaveText("13 registros");
  await page.locator("#dashboard-show").click();
  await expect(page.locator("#dash-record-count")).toHaveText("13 compra(s)");
  await page.locator("#dash-month").selectOption("2025-03");
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#dash-all-months")).toBeEnabled();
  await page.clock.install();
  let started!: () => void, release!: () => void;
  const requestStarted = new Promise<void>(done => { started = done; });
  const gate = new Promise<void>(done => { release = done; });
  await page.route("**/api/dashboard", async route => { started(); await gate; await route.abort().catch(() => undefined); });
  await page.locator("#dash-all-months").click();
  await requestStarted;
  await expect(page.locator("#dash-refresh")).toBeDisabled();
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "true");
  await page.clock.fastForward(15_100);
  await expect(page.locator("#dash-error")).toContainText("mais de 15 segundos");
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#dash-refresh")).toBeEnabled();
  await expect(page.locator("#dash-refresh")).toHaveText("Atualizar painel");
  await expect(page.locator("#dash-metrics")).toBeEmpty();
  await expect(page.locator("#dash-period-caption")).toHaveText("Evolução indisponível");
  release();
  await page.unroute("**/api/dashboard");
  await page.locator("#dash-refresh").click();
  await expect(page.locator("#dash-record-count")).toHaveText("13 compra(s)");
  await expect(page.locator("#dash-error")).toBeHidden();
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
});

test("carregamento das opções também expira e se recupera", async ({ page, app }) => {
  await page.goto(app.url);
  await expect(page.locator("#invoice-list")).toContainText("histórico ainda está vazio");
  await page.clock.install();
  let started!: () => void, release!: () => void;
  const requestStarted = new Promise<void>(done => { started = done; });
  const gate = new Promise<void>(done => { release = done; });
  await page.route("**/api/categories", async route => { started(); await gate; await route.abort().catch(() => undefined); });
  await page.locator("#dashboard-show").click(); await requestStarted;
  await page.clock.fastForward(15_100);
  await expect(page.locator("#dash-error")).toContainText("mais de 15 segundos");
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#dash-refresh")).toBeEnabled();
  release(); await page.unroute("**/api/categories");
  await page.locator("#dash-refresh").click();
  await expect(page.locator("#dash-record-count")).toHaveText("0 compra(s)");
});

test("nova seleção cancela a consulta anterior e sua resposta não sobrescreve o painel", async ({ page, app }) => {
  await page.goto(app.url);
  await page.locator("#dashboard-show").click();
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
  let started!: () => void, release!: () => void;
  const requestStarted = new Promise<void>(done => { started = done; });
  const gate = new Promise<void>(done => { release = done; });
  let count = 0;
  await page.route("**/api/dashboard", async route => {
    count++;
    if (count === 1) { started(); await gate; await route.abort().catch(() => undefined); }
    else await route.continue();
  });
  const cancelled = page.waitForEvent("requestfailed", request => request.url() === app.url + "/api/dashboard");
  await page.locator("#dash-refresh").click(); await requestStarted;
  await page.locator("#dash-category").selectOption("UNCATEGORIZED");
  await expect(page.locator("#dash-record-count")).toHaveText("0 compra(s)");
  await cancelled;
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#dash-error")).toBeHidden();
  release();
  await expect(page.locator("#dash-category")).toHaveValue("UNCATEGORIZED");
  expect(count).toBe(2);
});

test("histórico da categoria encerra carregamento se a consulta de leitura não responder", async ({ page, app }) => {
  await page.goto(app.url);
  await page.locator("#welcome-import").click();
  await page.locator("#pdf").setInputFiles(syntheticPdf);
  await page.locator("#password").fill(syntheticPassword);
  await page.locator("#import-submit").click();
  await expect(page.locator("#row-count")).toHaveText("13 registros");
  await page.clock.install();
  let started!: () => void, release!: () => void;
  const requestStarted = new Promise<void>(done => { started = done; });
  const gate = new Promise<void>(done => { release = done; });
  await page.route("**/category-history", async route => { started(); await gate; await route.abort().catch(() => undefined); });
  await page.getByRole("button", { name: "Conferir origem de LOJA EXEMPLO 01", exact: true }).click();
  await requestStarted;
  await page.getByText("Histórico da categoria manual", { exact: true }).click();
  await expect(page.locator("#category-history")).toContainText("Carregando histórico");
  await page.clock.fastForward(15_100);
  await expect(page.locator("#category-history")).toContainText("Não foi possível carregar");
  release(); await page.unroute("**/category-history");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Conferir origem de LOJA EXEMPLO 01", exact: true }).click();
  await expect(page.locator("#category-history")).toContainText("Nenhuma classificação manual");
});
