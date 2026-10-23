import { test, expect, syntheticPdf, syntheticPassword } from "./fixtures.js";

test("rankings mostram meses e dez compras por valor, preservam empates, filtros e origem", async ({ page, app }) => {
  await page.goto(app.url);
  await page.locator("#welcome-import").click();
  await page.locator("#pdf").setInputFiles(syntheticPdf);
  await page.locator("#password").fill(syntheticPassword);
  await page.locator("#import-submit").click();
  await expect(page.locator("#row-count")).toHaveText("13 registros");
  const response = await page.request.post(app.url + "/api/dashboard", { headers: { Origin: app.url }, data: {} });
  const base = await response.json();
  const original = base.purchases.find((purchase: { description: string }) => purchase.description === "LOJA EXEMPLO 01");
  const amounts = [12345, 150000, 150000, 30000, 999, 800, 700, 600, 500, 400, 300, 200];
  const purchases = amounts.map((amountCents, index) => ({ ...original, amountCents,
    invoiceId: index === 0 ? original.invoiceId : "b".repeat(64),
    sourceId: index === 0 ? original.sourceId : `p1-LEFT-l${index}`,
    description: index === 0 ? original.description : `Compra sintética ${index} <b>literal</b>`,
    competence: index === 0 || index === 3 ? "2025-03" : index === 1 || index === 2 ? "2025-01" : index === 4 ? "UNKNOWN" : "2025-02",
  }));
  // Resposta controlada testa só renderização; os cálculos do domínio já têm testes próprios.
  // Referências: janeiro 300000, março 42345, fevereiro 3500, sem mês 999; total 346844.
  await page.route("**/api/invoices", async route => {
    const real = await route.fetch(); const listed = await real.json();
    await route.fulfill({ json: { ...listed, invoices: [...listed.invoices,
      { ...listed.invoices[0], id: "b".repeat(64), dueDate: "2025-01-10" },
      { ...listed.invoices[0], id: "c".repeat(64), dueDate: "2025-02-10" },
      { ...listed.invoices[0], id: "d".repeat(64), dueDate: null }] } });
  });
  await page.route("**/api/dashboard", route => {
    const filters = route.request().postDataJSON();
    const rows = purchases.filter(purchase => !filters.competence || purchase.competence === filters.competence);
    const months = [...new Set(rows.map(purchase => purchase.competence))].sort().map(competence => ({ competence,
      amountCents: rows.filter(purchase => purchase.competence === competence).reduce((sum, purchase) => sum + purchase.amountCents, 0), count: rows.filter(purchase => purchase.competence === competence).length }));
    const total = rows.reduce((sum, purchase) => sum + purchase.amountCents, 0);
    return route.fulfill({ json: { ...base, filters, purchases: rows, months,
      scope: { ...base.scope, missingCompetenceCount: 1 }, categories: [{ id: null, name: "Sem categoria", archived: false, count: rows.length, amountCents: total, shareBasisPoints: 10000 }],
      totals: { purchaseCents: total, purchaseCount: rows.length, uncategorizedCents: total, uncategorizedCount: rows.length } } });
  });
  await page.locator("#dashboard-show").click();
  await expect(page.locator("#dash-record-count")).toHaveText("12 compra(s)");
  const cards = page.locator("#invoice-list .invoice-card strong");
  await expect(cards).toHaveText(["Vencimento 10/03/2025", "Vencimento 10/02/2025", "Vencimento 10/01/2025", "Vencimento Não informada"]);
  await page.locator("#invoice-order").selectOption("oldest");
  await expect(cards).toHaveText(["Vencimento 10/01/2025", "Vencimento 10/02/2025", "Vencimento 10/03/2025", "Vencimento Não informada"]);
  await page.locator("#invoice-order").selectOption("newest");
  const columns = page.locator("#dash-month-chart button");
  await expect(columns.locator(".month-label")).toHaveText(["01/2025", "02/2025", "03/2025"]);
  await columns.nth(1).focus();
  await expect(columns.nth(1).locator(".month-tooltip")).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(page.locator("#dash-month")).toHaveValue("2025-02");
  await expect(page.locator("#dash-record-count")).toHaveText("7 compra(s)");
  await expect(page.getByRole("button", { name: "Remover filtro de competência", exact: true })).toBeVisible();
  await page.locator("#dash-all-months").click();
  await expect(page.locator("#dash-record-count")).toHaveText("12 compra(s)");
  await page.locator("#dash-category").selectOption("UNCATEGORIZED");
  await expect(page.getByRole("button", { name: "Remover filtro de categoria", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remover filtro de categoria", exact: true }).click();
  await expect(page.locator("#dash-category")).toHaveValue("");
  await expect(columns).toHaveCount(3);
  const months = page.locator("#dash-month-ranking button");
  await expect(months).toHaveCount(3);
  await expect(months.nth(0)).toContainText("01/2025");
  await expect(months.nth(0)).toContainText("R$ 3.000,00");
  await expect(months.nth(1)).toContainText("03/2025");
  await expect(months.nth(1)).toContainText("R$ 423,45");
  await expect(months.nth(2)).toContainText("02/2025");
  await expect(page.locator("#dash-highlights")).toContainText("R$ 3.000,00");
  await expect(page.locator("#dash-highlights")).toContainText("2 compras empatadas");
  const top = page.locator("#dash-top-purchases button");
  await expect(top).toHaveCount(10);
  await expect(top.nth(0)).toContainText("Compra sintética 1");
  await expect(top.nth(1)).toContainText("Compra sintética 2");
  await expect(top.nth(2)).toContainText("R$ 300,00");
  await expect(page.locator("#dash-top-purchases button > .number")).toHaveText([
    "R$ 1.500,00", "R$ 1.500,00", "R$ 300,00", "R$ 123,45", "R$ 9,99", "R$ 8,00", "R$ 7,00", "R$ 6,00", "R$ 5,00", "R$ 4,00",
  ]);
  await expect(page.locator("#dash-top-caption")).toContainText("10 de 12");
  await expect(page.locator("#dash-top-purchases b")).toHaveCount(0);
  await expect(page.locator("#dash-warning")).toContainText("Resumo parcial");
  await expect(page.locator("#dash-top-purchases")).toContainText("Competência não identificada");
  await page.screenshot({ path: "tmp/spending-rankings-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 480, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: "tmp/spending-rankings-narrow.png", fullPage: true });
  await months.nth(0).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#dash-month")).toHaveValue("2025-01");
  await expect(page.locator("#dash-record-count")).toHaveText("2 compra(s)");
  await expect(top).toHaveCount(2);
  await page.locator("#dash-clear").click();
  await expect(page.locator("#dash-record-count")).toHaveText("12 compra(s)");
  await page.locator("#dash-month").selectOption("UNKNOWN");
  await expect(page.locator("#dash-record-count")).toHaveText("1 compra(s)");
  await expect(page.locator("#dash-month-ranking")).toContainText("Nenhum mês identificado");
  await expect(page.locator("#dash-highlights")).toContainText("Sem mês identificado");
  await expect(top).toHaveCount(1);
  await expect(top).toContainText("R$ 9,99");
  await page.locator("#dash-clear").click();
  await expect(page.locator("#dash-record-count")).toHaveText("12 compra(s)");
  await page.getByRole("button", { name: "Conferir compra de maior valor: LOJA EXEMPLO 01, R$ 123,45", exact: true }).click();
  await expect(page.locator("#review-dialog")).toBeVisible();
  await expect(page.locator("#source-text")).toContainText("LOJA EXEMPLO 01");
});

test("ranking sem mês conhecido, vazio e erro não mantêm destaques antigos", async ({ page, app }) => {
  await page.goto(app.url);
  await page.locator("#dashboard-show").click();
  await expect(page.locator("#dash-record-count")).toHaveText("0 compra(s)");
  await expect(page.locator("#dash-highlights")).toContainText("Sem compras");
  await expect(page.locator("#dash-month-ranking")).toContainText("Nenhum mês identificado");
  await expect(page.locator("#dash-top-purchases")).toContainText("Nenhuma compra");
  await page.route("**/api/dashboard", route => route.fulfill({ status: 422, json: { message: "Erro sintético" } }));
  await page.locator("#dash-refresh").click();
  await expect(page.locator("#dash-error")).toHaveText("Erro sintético");
  for (const id of ["dash-highlights", "dash-month-ranking", "dash-top-purchases"]) await expect(page.locator(`#${id}`)).toBeEmpty();
  await expect(page.locator("#dash-month-chart")).toBeEmpty();
  await expect(page.locator("#dash-active-filters")).toBeEmpty();
});

test("doze competências ficam cronológicas e permitem rolagem e filtro em janela estreita", async ({ page, app }) => {
  const months = Array.from({ length: 12 }, (_, index) => `2025-${String(index + 1).padStart(2, "0")}`);
  const invoices = months.toReversed().map((month, index) => ({ id: index.toString(16).padStart(64, "0"), dueDate: `${month}-15`, purchases: 1, pending: 0, status: "COMPLETE" }));
  await page.route("**/api/invoices", route => route.fulfill({ json: { invoices, unavailableCount: 0 } }));
  await page.route("**/api/dashboard", route => {
    const filters = route.request().postDataJSON();
    const selected = months.filter(month => !filters.competence || filters.competence === month);
    return route.fulfill({ json: {
      filters, scope: { invoiceCount: selected.length, partial: false, pendingCount: 0, unavailableCount: 0, metadataReviewRequired: false, overlappingDueDates: [], missingCompetenceCount: 0 },
      totals: { purchaseCents: selected.length * 1000, purchaseCount: selected.length, uncategorizedCents: selected.length * 1000, uncategorizedCount: selected.length },
      months: selected.toReversed().map(competence => ({ competence, amountCents: 1000, count: 1 })),
      categories: [{ id: null, name: "Sem categoria", archived: false, amountCents: selected.length * 1000, count: selected.length, shareBasisPoints: 10000 }],
      purchases: selected.map(competence => ({ invoiceId: invoices.find(invoice => invoice.dueDate.startsWith(competence))!.id, sourceId: "p1-LEFT-l1", description: "Compra sintética", categoryName: "Sem categoria", categoryId: null, competence, amountCents: 1000 })),
    } });
  });
  await page.setViewportSize({ width: 1700, height: 1000 });
  await page.goto(app.url);
  await page.locator("#dashboard-show").click();
  await expect(page.locator("#dash-month-chart .month-label")).toHaveText(months.map(month => `${month.slice(5)}/2025`));
  await expect(page.locator("#dash-months .chart-row-heading strong")).toHaveText(months.map(month => `${month.slice(5)}/2025`));
  await expect(page.locator("#dash-metrics")).toContainText("R$ 120,00");
  await page.screenshot({ path: "tmp/monthly-interactive-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 480, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
  expect(await page.locator("#dash-month-chart").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  const december = page.locator("#dash-month-chart button").last();
  await december.scrollIntoViewIfNeeded(); await december.hover();
  await expect(december.locator(".month-tooltip")).toHaveCSS("opacity", "1");
  await page.screenshot({ path: "tmp/monthly-interactive-narrow.png", fullPage: true });
  await december.click();
  await expect(page.locator("#dash-month")).toHaveValue("2025-12");
  await expect(page.locator("#dash-record-count")).toHaveText("1 compra(s)");
  await page.getByRole("button", { name: "Remover filtro de competência", exact: true }).click();
  await expect(page.locator("#dash-record-count")).toHaveText("12 compra(s)");
});
