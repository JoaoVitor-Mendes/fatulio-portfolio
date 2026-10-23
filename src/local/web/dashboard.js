"use strict";
const $ = id => document.getElementById(id);
export function createDashboard({ api, node, money, openPurchase }) {
  let version = 0;
  let loaded = false;
  let activeRequest = null;
  let availableInvoices = [];
  const selectedInvoices = new Set();
  const customSelection = "CUSTOM";
  function selectionIds() {
    const value = $("dash-invoice").value;
    return value === customSelection ? [...selectedInvoices] : value ? [value] : undefined;
  }
  function updateInvoiceChecks() {
    const ids = selectionIds();
    for (const checkbox of $("dash-invoice-choices").querySelectorAll("input")) checkbox.checked = ids === undefined || ids.includes(checkbox.value);
    $("dash-invoice-selection-count").textContent = ids === undefined ? `Todas as ${availableInvoices.length} faturas` : `${ids.length} fatura(s) no conjunto`;
  }
  function buildInvoiceChoices() {
    const choices = $("dash-invoice-choices"); choices.replaceChildren();
    const counts = new Map();
    for (const invoice of availableInvoices) if (invoice.dueDate) counts.set(invoice.dueDate, (counts.get(invoice.dueDate) ?? 0) + 1);
    for (const invoice of availableInvoices) {
      const label = node("label", undefined, "invoice-choice");
      const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.value = invoice.id;
      const caption = `Vencimento ${invoice.dueDate?.split("-").reverse().join("/") ?? "não informado"} · ${invoice.id.slice(0, 6)}`;
      checkbox.setAttribute("aria-label", `Incluir fatura ${invoice.id.slice(0, 6)}`);
      label.append(checkbox, node("span", `${caption}${counts.get(invoice.dueDate) > 1 ? " · possível repetição de vencimento" : ""}`));
      checkbox.addEventListener("change", () => {
        if ($("dash-invoice").value !== customSelection) {
          const ids = selectionIds() ?? availableInvoices.map(item => item.id);
          selectedInvoices.clear(); for (const id of ids) selectedInvoices.add(id);
        }
        if (checkbox.checked) selectedInvoices.add(invoice.id); else selectedInvoices.delete(invoice.id);
        $("dash-invoice").value = customSelection;
        void refresh();
      });
      choices.append(label);
    }
    if (!availableInvoices.length) choices.append(node("p", "Nenhuma fatura disponível.", "quiet small"));
    updateInvoiceChecks();
  }
  function options(select, values, emptyLabel) {
    const previous = select.value;
    select.replaceChildren(new Option(emptyLabel, ""), ...values.map(([value, label]) => new Option(label, value)));
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
  }
  function monthLabel(value) { return value === "UNKNOWN" ? "Competência não identificada" : `${value.slice(5, 7)}/${value.slice(0, 4)}`; }
  async function loadOptions(requestVersion, signal) {
    const [listed, catalog] = await Promise.all([api("/api/invoices", undefined, { signal }), api("/api/categories", undefined, { signal })]);
    if (requestVersion !== version) return;
    availableInvoices = listed.invoices.toSorted((a, b) => (b.dueDate ?? "").localeCompare(a.dueDate ?? "") || a.id.localeCompare(b.id));
    for (const id of selectedInvoices) if (!availableInvoices.some(invoice => invoice.id === id)) selectedInvoices.delete(id);
    options($("dash-invoice"), [[customSelection, "Seleção personalizada"], ...availableInvoices.map(invoice => [invoice.id, `Vencimento ${invoice.dueDate?.split("-").reverse().join("/") ?? "não informado"} · ${invoice.id.slice(0, 6)}`])], "Todas as faturas");
    const months = [...new Set(listed.invoices.map(invoice => invoice.dueDate?.slice(0, 7) ?? "UNKNOWN"))].sort();
    options($("dash-month"), months.map(month => [month, monthLabel(month)]), "Todas as competências");
    options($("dash-category"), [["UNCATEGORIZED", "Sem categoria"], ...catalog.categories.map(category => [category.id, `${category.name}${category.archived ? " (arquivada)" : ""}`])], "Todas as categorias");
    loaded = true;
    buildInvoiceChoices();
  }
  function bar(label, value, maximum, caption, click) {
    const button = node("button", undefined, "chart-row"); button.type = "button";
    const heading = node("span", undefined, "chart-row-heading");
    heading.append(node("strong", label), node("span", caption, "number"));
    const progress = node("progress"); progress.max = maximum || 1; progress.value = value; progress.setAttribute("aria-hidden", "true");
    button.append(heading, progress); button.addEventListener("click", click); return button;
  }
  function paintRankings(result) {
    const months = result.months.filter(month => month.competence !== "UNKNOWN")
      .toSorted((a, b) => b.amountCents - a.amountCents || a.competence.localeCompare(b.competence));
    const purchases = result.purchases.toSorted((a, b) => b.amountCents - a.amountCents ||
      a.invoiceId.localeCompare(b.invoiceId) || a.sourceId.localeCompare(b.sourceId));
    const largestMonth = months[0], largestPurchase = purchases[0];
    const highlights = $("dash-highlights"); highlights.replaceChildren();
    const highlight = (label, value, caption) => {
      const card = node("div", undefined, "spending-highlight");
      card.append(node("div", label, "metric-label"), node("strong", value, "highlight-value"), node("p", caption, "quiet small"));
      highlights.append(card);
    };
    const monthTies = largestMonth ? months.filter(month => month.amountCents === largestMonth.amountCents).length : 0;
    const purchaseTies = largestPurchase ? purchases.filter(purchase => purchase.amountCents === largestPurchase.amountCents).length : 0;
    highlight("Maior total mensal na seleção", largestMonth ? money(largestMonth.amountCents) : "Sem mês identificado",
      largestMonth ? `${monthLabel(largestMonth.competence)} · compras importadas${monthTies > 1 ? ` · ${monthTies} meses empatados` : ""}` : "Importe uma fatura com vencimento identificado para comparar meses.");
    highlight("Maior compra na seleção", largestPurchase ? money(largestPurchase.amountCents) : "Sem compras",
      largestPurchase ? `${largestPurchase.description || "Descrição não informada"}${purchaseTies > 1 ? ` · ${purchaseTies} compras empatadas` : ""}` : "As compras importadas aparecerão aqui.");
    const monthList = $("dash-month-ranking"); monthList.replaceChildren(); monthList.scrollTop = 0;
    for (const [index, month] of months.entries()) monthList.append(bar(`${index + 1}. ${monthLabel(month.competence)}`, month.amountCents,
      largestMonth.amountCents, money(month.amountCents), () => { $("dash-month").value = month.competence; void refresh(); }));
    if (!months.length) monthList.append(node("p", "Nenhum mês identificado com compras nesta seleção.", "quiet small"));
    const top = $("dash-top-purchases"); top.replaceChildren(); top.scrollTop = 0;
    $("dash-top-caption").textContent = `Exibindo ${Math.min(10, purchases.length)} de ${purchases.length} compras · maior valor primeiro · abra para conferir`;
    for (const purchase of purchases.slice(0, 10)) {
      const item = node("li");
      const button = node("button", undefined, "ranked-purchase"); button.type = "button";
      const details = node("span", undefined, "ranked-purchase-details");
      details.append(node("strong", purchase.description || "Descrição não informada"), node("span", `${purchase.categoryName} · ${monthLabel(purchase.competence)}`, "quiet small"));
      button.append(details, node("strong", money(purchase.amountCents), "number"));
      button.setAttribute("aria-label", `Conferir compra de maior valor: ${purchase.description || "sem descrição"}, ${money(purchase.amountCents)}`);
      button.addEventListener("click", () => { void openPurchase(purchase).catch(error => showError(error.message)); });
      item.append(button); top.append(item);
    }
    if (!purchases.length) {
      const empty = node("li", "Nenhuma compra nesta seleção.", "quiet small ranking-empty"); top.append(empty);
    }
  }
  function paint(result) {
    paintMonthly(result);
    paintRankings(result);
    $("dash-metrics").replaceChildren();
    for (const [label, value, caption] of [
      ["Compras brutas", money(result.totals.purchaseCents), "Somente compras da seleção"],
      ["Compras", String(result.totals.purchaseCount), `${result.scope.invoiceCount} fatura(s) na seleção`],
      ["Sem categoria", money(result.totals.uncategorizedCents), `${result.totals.uncategorizedCount} compra(s) para organizar`],
      ["Linhas pendentes", String(result.scope.pendingCount), "Conferência não altera o parser"],
    ]) {
      const metric = node("div", undefined, "metric"); metric.append(node("div", label, "metric-label"), node("div", value, "metric-value"), node("div", caption, "metric-caption"));
      $("dash-metrics").append(metric);
    }
    const warnings = [];
    if (result.scope.partial) warnings.push("Resumo parcial: há faturas incompletas ou registros indisponíveis. Os valores refletem somente as compras importadas na seleção.");
    if (result.scope.metadataReviewRequired) warnings.push("Há metadados a conferir. A competência deste painel usa o mês do vencimento, sem confirmar o ano inferido das compras.");
    if (result.scope.overlappingDueDates.length) warnings.push("Há mais de uma fatura com o mesmo vencimento. Confira a seleção; nenhum documento foi mesclado automaticamente.");
    if (result.scope.missingCompetenceCount) warnings.push(`${result.scope.missingCompetenceCount} fatura(s) sem competência identificada.`);
    if (result.scope.unavailableCount) warnings.push(`${result.scope.unavailableCount} registro(s) indisponível(is) na biblioteca.`);
    $("dash-warning").textContent = warnings.join(" "); $("dash-warning").hidden = warnings.length === 0;
    $("dash-categories").replaceChildren();
    for (const category of result.categories) {
      const percent = (category.shareBasisPoints / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
      $("dash-categories").append(bar(`${category.name}${category.archived ? " (arquivada)" : ""}`, category.shareBasisPoints, 10000,
        `${money(category.amountCents)} · ${percent}%`, () => { $("dash-category").value = category.id ?? "UNCATEGORIZED"; void refresh(); }));
    }
    $("dash-months").replaceChildren();
    $("dash-months").scrollTop = 0;
    const largest = Math.max(1, ...result.months.map(month => month.amountCents));
    for (const month of result.months.toSorted((a, b) => a.competence.localeCompare(b.competence))) $("dash-months").append(bar(monthLabel(month.competence), month.amountCents, largest, money(month.amountCents), () => {
      $("dash-month").value = month.competence; void refresh();
    }));
    if (!result.purchases.length) {
      $("dash-categories").append(node("p", "Nenhuma compra nesta seleção.", "quiet small"));
      $("dash-months").append(node("p", "Nenhuma competência com compras nesta seleção.", "quiet small"));
    }
    $("dash-record-count").textContent = `${result.purchases.length} compra(s)`;
    $("dash-records").replaceChildren();
    for (const purchase of result.purchases) {
      const row = node("tr");
      row.append(node("td", monthLabel(purchase.competence)), node("td", purchase.description || "Descrição não informada", "description"),
        node("td", purchase.categoryName), node("td", money(purchase.amountCents), "number"));
      const cell = node("td"); const open = node("button", "Ver origem ↗", "source-button");
      open.setAttribute("aria-label", `Ver compra ${purchase.description || "sem descrição"}`);
      open.addEventListener("click", () => { void openPurchase(purchase).catch(error => showError(error.message)); }); cell.append(open); row.append(cell);
      $("dash-records").append(row);
    }
  }
  function paintMonthly(result) {
    const months = result.months.filter(month => month.competence !== "UNKNOWN").toSorted((a, b) => a.competence.localeCompare(b.competence));
    const maximum = Math.max(1, ...months.map(month => month.amountCents));
    const chart = $("dash-month-chart"); chart.replaceChildren();
    $("dash-period-caption").textContent = months.length ? `${monthLabel(months[0].competence)} a ${monthLabel(months.at(-1).competence)} · ${result.scope.invoiceCount} fatura(s) · ${result.scope.partial ? "valores parciais importados" : "compras importadas"}` : "Nenhum mês com compras identificado na seleção.";
    for (const month of months) {
      const button = node("button", undefined, "month-column"); button.type = "button";
      button.setAttribute("aria-label", `Filtrar ${monthLabel(month.competence)}: ${money(month.amountCents)}, ${month.count} compra(s)`);
      button.setAttribute("aria-pressed", String($("dash-month").value === month.competence));
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 64 160"); svg.setAttribute("aria-hidden", "true");
      const height = Math.max(month.amountCents > 0 ? 2 : 0, Math.round(month.amountCents / maximum * 148));
      for (const [y, h, className] of [[0, 160, "month-track"], [160 - height, height, "month-fill"]]) {
        const rect = document.createElementNS(svg.namespaceURI, "rect");
        for (const [key, value] of Object.entries({ x: 10, y, width: 44, height: h, rx: 5, class: className })) rect.setAttribute(key, String(value));
        svg.append(rect);
      }
      const tooltip = node("span", money(month.amountCents), "month-tooltip");
      button.append(tooltip, svg, node("span", monthLabel(month.competence), "month-label"));
      button.addEventListener("click", () => { $("dash-month").value = month.competence; void refresh(); });
      chart.append(button);
    }
    if (!months.length) chart.append(node("p", "Importe faturas com vencimento identificado para acompanhar os meses.", "quiet small"));
    const chips = $("dash-active-filters"); chips.replaceChildren();
    for (const [id, label] of [["dash-invoice", "Fatura"], ["dash-month", "Competência"], ["dash-category", "Categoria"]]) {
      const select = $(id); if (!select.value) continue;
      const caption = id === "dash-invoice" && select.value === customSelection ? `${selectedInvoices.size} fatura(s) selecionada(s)` : select.selectedOptions[0].textContent;
      const button = node("button", `${label}: ${caption} ×`, "filter-chip"); button.type = "button";
      button.setAttribute("aria-label", `Remover filtro de ${label.toLocaleLowerCase("pt-BR")}`);
      button.addEventListener("click", () => { select.value = ""; void refresh(); }); chips.append(button);
    }
    if (!chips.children.length) chips.append(node("span", "Todo o histórico disponível · refine a seleção pelos filtros", "quiet small"));
    updateInvoiceChecks();
  }
  function showError(message) { $("dash-error").textContent = message; $("dash-error").hidden = false; }
  async function refresh(reload = false) {
    activeRequest?.abort();
    const controller = new AbortController(); activeRequest = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    const requestVersion = ++version;
    $("dashboard").setAttribute("aria-busy", "true"); $("dash-error").hidden = true;
    $("dash-refresh").disabled = true; $("dash-refresh").textContent = "Atualizando painel…";
    for (const id of ["dash-metrics", "dash-highlights", "dash-month-chart", "dash-active-filters", "dash-month-ranking", "dash-top-purchases", "dash-categories", "dash-months", "dash-records"]) $(id).replaceChildren();
    $("dash-period-caption").textContent = "Carregando seleção…";
    $("dash-all-months").disabled = true;
    $("dash-all-months").textContent = "Carregando meses…";
    $("dash-top-caption").textContent = "Carregando compras…";
    $("dash-warning").hidden = true;
    $("dash-record-count").textContent = "Carregando…";
    try {
      if (!loaded || reload) await loadOptions(requestVersion, controller.signal);
      if (requestVersion !== version) return;
      updateInvoiceChecks();
      const filters = {};
      const ids = selectionIds();
      if (ids !== undefined) {
        if (ids.length > 100) throw new Error("Selecione no máximo 100 faturas por consulta personalizada.");
        filters.invoiceIds = ids;
      }
      if ($("dash-month").value) filters.competence = $("dash-month").value;
      if ($("dash-category").value) filters.categoryId = $("dash-category").value;
      const result = await api("/api/dashboard", filters, { signal: controller.signal });
      if (requestVersion === version) paint(result);
    } catch (error) {
      if (requestVersion === version) {
        $("dash-record-count").textContent = "Resumo indisponível"; $("dash-top-caption").textContent = "Compras indisponíveis"; $("dash-period-caption").textContent = "Evolução indisponível";
        showError(timedOut ? "A consulta demorou mais de 15 segundos. Clique em Atualizar painel para tentar novamente." : error.message);
      }
    } finally {
      clearTimeout(timeout);
      // Se uma das consultas paralelas falhar, interromper também a outra.
      controller.abort();
      if (requestVersion === version) {
        activeRequest = null; $("dashboard").setAttribute("aria-busy", "false");
        $("dash-refresh").disabled = false; $("dash-refresh").textContent = "Atualizar painel";
        $("dash-all-months").disabled = !$("dash-month").value;
        $("dash-all-months").textContent = $("dash-month").value ? "Ver todos os meses" : "Todos os meses exibidos";
      }
    }
  }
  for (const id of ["dash-invoice", "dash-month", "dash-category"]) $(id).addEventListener("change", () => {
    if (id === "dash-invoice" && $(id).value === customSelection) $("dash-invoice-picker").open = true;
    void refresh();
  });
  $("dash-select-no-invoices").addEventListener("click", () => {
    selectedInvoices.clear(); $("dash-invoice").value = customSelection; void refresh();
  });
  $("dash-select-all-invoices").addEventListener("click", () => {
    $("dash-invoice").value = ""; void refresh();
  });
  $("dash-refresh").addEventListener("click", () => { void refresh(true); });
  $("dash-all-months").addEventListener("click", () => { $("dash-month").value = ""; void refresh(); });
  $("dash-clear").addEventListener("click", () => {
    for (const id of ["dash-invoice", "dash-month", "dash-category"]) $(id).value = "";
    void refresh(true);
  });
  return { refresh, invalidate: () => { loaded = false; } };
}
