import { createHash } from "node:crypto";
import { buildHistoryPdf } from "../fixtures/synthetic/itau-history.js";
import { test, expect } from "./fixtures.js";

test("múltiplos PDFs reais sintéticos: seleção de conjunto, aviso de vencimento, categorias e reimportação", async ({ page, app }) => {
  const january = await buildHistoryPdf("january"), february = await buildHistoryPdf("february"), copy = await buildHistoryPdf("january-copy");
  const januaryId = createHash("sha256").update(january).digest("hex");
  const copyId = createHash("sha256").update(copy).digest("hex");
  await page.goto(app.url);
  await page.locator("#welcome-import").click();
  await page.locator("#pdf").setInputFiles([
    { name: "janeiro-ficticio.pdf", mimeType: "application/pdf", buffer: january },
    { name: "fevereiro-ficticio.pdf", mimeType: "application/pdf", buffer: february },
    { name: "outra-versao-janeiro-ficticio.pdf", mimeType: "application/pdf", buffer: copy },
  ]);
  await page.locator("#import-submit").click();
  await expect(page.locator("#import-summary")).toContainText("3 importada(s), 0 já existente(s), 0 com erro");
  await page.locator("#import-finish").click();
  await expect(page.locator("#invoice-list .invoice-card")).toHaveCount(3);
  await expect(page.locator("#invoice-list .possible-repeat")).toHaveCount(2);
  await page.locator("#dashboard-show").click();
  await expect(page.locator("#dash-record-count")).toHaveText("8 compra(s)");
  await expect(page.locator("#dash-metrics")).toContainText("R$ 110,00");
  await expect(page.locator("#dash-warning")).toContainText("mesmo vencimento");
  await page.locator("#dash-invoice-picker summary").click();
  await page.getByRole("checkbox", { name: `Incluir fatura ${copyId.slice(0, 6)}`, exact: true }).uncheck();
  await expect(page.locator("#dash-record-count")).toHaveText("5 compra(s)");
  await expect(page.locator("#dash-metrics")).toContainText("R$ 80,00");
  await expect(page.locator("#dash-warning")).not.toContainText("mesmo vencimento");
  await expect(page.locator("#dash-invoice")).toHaveValue("CUSTOM");
  await expect(page.locator("#dash-invoice-selection-count")).toHaveText("2 fatura(s) no conjunto");
  await expect(page.locator("#dash-month-chart .month-label")).toHaveText(["01/2026", "02/2026"]);
  await page.screenshot({ path: "tmp/history-selection-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 480, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: "tmp/history-selection-narrow.png", fullPage: true });

  await page.locator("#dash-select-no-invoices").click();
  await expect(page.locator("#dash-record-count")).toHaveText("0 compra(s)");
  await expect(page.locator("#dash-invoice-selection-count")).toHaveText("0 fatura(s) no conjunto");
  await page.locator("#dash-refresh").click();
  await expect(page.locator("#dash-record-count")).toHaveText("0 compra(s)");
  await expect(page.locator("#dash-invoice-choices input:checked")).toHaveCount(0);
  await page.getByRole("button", { name: "Remover filtro de fatura", exact: true }).click();
  await expect(page.locator("#dash-record-count")).toHaveText("8 compra(s)");
  await expect(page.locator("#dash-invoice-choices input:checked")).toHaveCount(3);

  await page.locator("#dash-invoice").selectOption(januaryId);
  await expect(page.locator("#dash-record-count")).toHaveText("3 compra(s)");
  await page.locator("#dash-records").getByRole("button", { name: "Ver compra COMPRA FICTICIA IGUAL", exact: true }).first().click();
  await expect(page.locator("#review-dialog")).toBeVisible(); await page.keyboard.press("Escape");
  await page.locator("#records .row-category").first().selectOption("cat-food");
  await expect(page.locator("#notice")).toContainText("Categoria salva");
  await page.locator("#dashboard-show").click();
  await page.locator("#dash-invoice").selectOption("");
  await page.locator("#dash-category").selectOption("cat-food");
  await expect(page.locator("#dash-record-count")).toHaveText("1 compra(s)");
  await expect(page.locator("#dash-metrics")).toContainText("R$ 10,00");
  await page.locator("#dash-clear").click();
  await expect(page.locator("#dash-record-count")).toHaveText("8 compra(s)");
  await page.locator("#open-import").click();
  await page.locator("#pdf").setInputFiles({ name: "janeiro-reimportado.pdf", mimeType: "application/pdf", buffer: january });
  await page.locator("#import-submit").click();
  await expect(page.locator("#notice")).toContainText("já estava no histórico");
  await expect(page.locator("#records .row-category").first()).toHaveValue("cat-food");
  expect((await app.library.list()).invoices).toHaveLength(3);
});

test("limite personalizado mantém contador fiel em erro e permite corrigir a seleção", async ({ page, app }) => {
  const invoices = Array.from({ length: 102 }, (_, index) => ({ id: `${String(index).padStart(6, "0")}${"a".repeat(58)}`, dueDate: "2026-01-15", purchases: 0, pending: 0, status: "COMPLETE" }));
  let requests = 0;
  await page.route("**/api/invoices", route => route.fulfill({ json: { invoices, unavailableCount: 0 } }));
  await page.route("**/api/dashboard", route => {
    requests++;
    const filters = route.request().postDataJSON();
    return route.fulfill({ json: { filters,
      scope: { invoiceCount: filters.invoiceIds?.length ?? 102, unavailableCount: 0, partial: false, metadataReviewRequired: false, overlappingDueDates: [], missingCompetenceCount: 0, pendingCount: 0 },
      totals: { purchaseCents: 0, purchaseCount: 0, uncategorizedCents: 0, uncategorizedCount: 0 }, categories: [], months: [], purchases: [],
    } });
  });
  await page.goto(app.url); await page.locator("#dashboard-show").click();
  await expect(page.locator("#dash-invoice-selection-count")).toHaveText("Todas as 102 faturas");
  await page.locator("#dash-invoice-picker summary").click();
  await page.locator("#dash-invoice-choices input").nth(0).uncheck();
  await expect(page.locator("#dash-error")).toContainText("no máximo 100 faturas");
  await expect(page.locator("#dash-invoice-selection-count")).toHaveText("101 fatura(s) no conjunto");
  expect(requests).toBe(1);
  await page.locator("#dash-invoice-choices input").nth(1).uncheck();
  await expect(page.locator("#dash-error")).toBeHidden();
  await expect(page.locator("#dash-invoice-selection-count")).toHaveText("100 fatura(s) no conjunto");
  await expect(page.locator("#dashboard")).toHaveAttribute("aria-busy", "false");
  expect(requests).toBe(2);
});
