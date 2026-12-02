"use strict";
import { createDashboard } from "./dashboard.js";
import { createImporter } from "./importer.js";
import { createBackups } from "./backups.js";
const $ = id => document.getElementById(id);
let current = null;
let source = null;
let loadVersion = 0;
let savingReview = false;
let categoryState = { categories: [], assignments: {}, revision: -1 };
const selectedPurchases = new Set();
let listedInvoices = [];
const typeLabels = { PURCHASE: "Compra", PAYMENT: "Pagamento anterior", REFUND: "Estorno", FEE: "Encargo / tarifa", ADJUSTMENT: "Ajuste", UNKNOWN: "Não identificado", FUTURE: "Projeção", PENDING: "Pendência", ORIGIN: "Informação" };
function node(tag, text, className) { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; }
function money(cents) {
  if (cents === undefined || cents === null) return "—";
  const value = BigInt(cents); const positive = value < 0n ? -value : value;
  return `${value < 0n ? "− " : ""}R$ ${(positive / 100n).toLocaleString("pt-BR")},${String(positive % 100n).padStart(2, "0")}`;
}
function date(value) { return value ? value.split("-").reverse().join("/") : "Não informada"; }
function notice(text, error = false) { $("notice").textContent = text; $("notice").className = error ? "error" : ""; $("notice").hidden = false; }
async function api(path, data, { signal } = {}) {
  const readController = data === undefined && signal === undefined ? new AbortController() : null;
  const timeout = readController ? setTimeout(() => readController.abort(), 15_000) : null;
  try {
    const requestSignal = signal ?? readController?.signal;
    const response = await fetch(path, data === undefined ? { cache: "no-store", signal: requestSignal } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), cache: "no-store", signal: requestSignal });
    if (response.status === 401) { location.replace("/login"); throw new Error("Sessão encerrada. Entre novamente."); }
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.message || "Não foi possível concluir a operação."), { code: result.code });
    return result;
  } catch (error) {
    if (readController?.signal.aborted) throw new Error("A consulta local excedeu 15 segundos. Atualize a página e tente novamente.");
    throw error;
  } finally { if (timeout !== null) clearTimeout(timeout); }
}
const dashboard = createDashboard({ api, node, money, openPurchase });
createBackups({ api, node });
function categoryName(id) { return id === null ? "Sem categoria" : categoryState.categories.find(category => category.id === id)?.name || "Categoria indisponível"; }
function categoryFor(sourceId) { return categoryState.assignments[`${current.id}|${sourceId}`] ?? null; }
function acceptCategories(next) { if (next.revision >= categoryState.revision) categoryState = next; }
function categoryOptions(select, selectedId, includeArchived = false) {
  select.replaceChildren(new Option("Sem categoria", "UNCATEGORIZED"));
  for (const category of categoryState.categories) {
    if (category.archived && !includeArchived && category.id !== selectedId) continue;
    const option = new Option(`${category.name}${category.archived ? " (arquivada)" : ""}`, category.id);
    option.disabled = category.archived && !includeArchived;
    select.append(option);
  }
  select.value = selectedId ?? "UNCATEGORIZED";
}
function refreshCategoryControls() {
  const previous = $("category-filter").value;
  categoryOptions($("category-filter"), previous, true);
  $("category-filter").prepend(new Option("Todas as categorias", ""));
  $("category-filter").value = previous;
  categoryOptions($("bulk-category"), $("bulk-category").value || null);
}
function updateSelection() {
  $("selection-count").textContent = selectedPurchases.size ? `${selectedPurchases.size} compra(s) selecionada(s), incluindo ocultas por filtro` : "Nenhuma compra selecionada";
  $("apply-category").disabled = selectedPurchases.size === 0;
}
async function classify(sourceIds, categoryId) {
  const invoiceId = current.id;
  acceptCategories(await api("/api/classifications", { invoiceId, sourceIds, categoryId }));
  if (current.id === invoiceId) selectedPurchases.clear();
  dashboard.invalidate(); refreshCategoryControls(); renderRecords();
  notice("Categoria salva. A origem e os valores da fatura foram preservados.");
}
async function openPurchase(purchase) {
  $("kind-filter").value = "PURCHASE"; $("category-filter").value = ""; $("search").value = ""; $("review-filter").checked = false;
  await select(purchase.invoiceId);
  const metadata = current.report.financial.transactionMeta.find(meta => meta.sourceId === purchase.sourceId);
  const origin = current.audit.lines.find(line => line.sourceId === purchase.sourceId);
  if (origin) showSource({ source: origin, sources: metadata?.supplementalSourceIds || [] });
}
$("dashboard-show").addEventListener("click", async () => {
  ++loadVersion;
  $("welcome").hidden = true; $("invoice-content").hidden = true; $("dashboard").hidden = false; $("financial-badge").hidden = true;
  $("view-title").textContent = "Seu resumo de compras";
  $("view-subtitle").textContent = "Categorias manuais e competência por mês do vencimento. Valores de compras importadas, sem compensar outros movimentos.";
  await dashboard.refresh(true); await list().catch(error => notice(error.message, true));
});
async function list() {
  const result = await api("/api/invoices");
  listedInvoices = result.invoices;
  renderInvoiceList();
  if (result.unavailableCount) notice(`${result.unavailableCount} registro(s) inválido(s) ou incompleto(s) no disco. Preserve os arquivos para recuperação.`, true);
}
function renderInvoiceList() {
  const dates = new Map();
  for (const invoice of listedInvoices) if (invoice.dueDate) dates.set(invoice.dueDate, (dates.get(invoice.dueDate) ?? 0) + 1);
  const direction = $("invoice-order").value === "oldest" ? 1 : -1;
  const ordered = listedInvoices.toSorted((a, b) => {
    if (!a.dueDate || !b.dueDate) return a.dueDate ? -1 : b.dueDate ? 1 : a.id.localeCompare(b.id);
    return direction * a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id);
  });
  $("invoice-list").replaceChildren();
  if (!ordered.length) $("invoice-list").append(node("p", "Seu histórico ainda está vazio.", "quiet small"));
  for (const invoice of ordered) {
    const card = node("button", undefined, `invoice-card${current?.id === invoice.id && $("dashboard").hidden ? " active" : ""}`);
    card.append(node("strong", `Vencimento ${date(invoice.dueDate)}`), node("p", `${invoice.purchases} compras · ${invoice.pending} pendências`), node("span", invoice.status === "COMPLETE" ? "Cobertura completa" : "Conferência necessária", `badge ${invoice.status === "COMPLETE" ? "complete" : "incomplete"}`));
    if (dates.get(invoice.dueDate) > 1) card.append(node("span", "Mesmo vencimento · confira", "badge incomplete possible-repeat"));
    card.addEventListener("click", () => select(invoice.id).catch(error => notice(error.message, true)));
    $("invoice-list").append(card);
  }
}
$("invoice-order").addEventListener("change", renderInvoiceList);
async function select(id) {
  const version = ++loadVersion;
  const [invoice, catalog] = await Promise.all([api(`/api/invoices/${id}`), api("/api/categories")]);
  if (version !== loadVersion) return;
  current = invoice;
  acceptCategories(catalog); selectedPurchases.clear(); refreshCategoryControls();
  $("dashboard").hidden = true;
  $("welcome").hidden = true; $("invoice-content").hidden = false;
  const f = invoice.report.financial;
  $("view-title").textContent = `Fatura com vencimento ${date(f.summary.dueDate?.iso)}`;
  $("view-subtitle").textContent = `Itaú · importada em ${new Date(invoice.importedAt).toLocaleDateString("pt-BR")} · ${invoice.audit.totals.physicalLines} linhas com origem`;
  $("financial-badge").hidden = false;
  $("financial-badge").className = `badge ${f.completeness === "COMPLETE" ? "complete" : "incomplete"}`;
  $("financial-badge").textContent = f.completeness === "COMPLETE" ? "Cobertura financeira completa" : "Interpretação incompleta";
  $("metrics").replaceChildren();
  for (const [label, value, caption] of [
    ["Total impresso da fatura", money(f.summary.totalInvoice?.cents), "Valor informado no documento"],
    ["Compras neste ciclo", String(f.transactions.filter(t => t.type === "PURCHASE").length), "Parcelas pelo valor deste ciclo"],
    ["Linhas pendentes", String(f.pending.length), "Mantidas pelo parser"],
    ["Conciliação", f.reconciliation.status === "VERIFIED" ? "Verificada" : f.reconciliation.status === "DIFFERENCE" ? "Diferença" : "Não verificável", "Estado da interpretação original"],
  ]) {
    const metric = node("div", undefined, "metric");
    metric.append(node("div", label, "metric-label"), node("div", value, "metric-value"), node("div", caption, "metric-caption")); $("metrics").append(metric);
  }
  $("metadata-note").hidden = !f.metadataReviewRequired;
  $("metadata-note").textContent = "Há metadados para conferir: ano inferido ou campo complementar preservado integralmente. A origem continua disponível; esses dados não estão confirmados.";
  $("warnings-title").textContent = `Avisos da interpretação (${f.warnings.length})`;
  $("warning-list").replaceChildren(...f.warnings.map(warning => node("li", warning)));
  renderRecords(); await list();
}
function reviews() { return new Map((current?.reviews || []).map(review => [review.sourceId, review])); }
function records() {
  if (!current) return [];
  const f = current.report.financial;
  const lines = new Map(current.audit.lines.map(line => [line.sourceId, line]));
  const transactions = f.transactions.map((t, index) => ({ ...t, sourceId: f.transactionMeta[index]?.sourceId, sources: f.transactionMeta[index]?.supplementalSourceIds || [], detail: f.transactionMeta[index]?.dateInference ? "Ano inferido · conferir origem" : "", needsReview: t.requiresReview, source: lines.get(f.transactionMeta[index]?.sourceId) }));
  const futures = f.futureInstallments.items.map(t => ({ ...t, date: null, type: "FUTURE", sources: [], detail: "Projeção: não é despesa deste ciclo", needsReview: false, source: lines.get(t.sourceId) }));
  const pending = current.audit.lines.filter(line => line.classification === "PENDING").map(line => ({ sourceId: line.sourceId, source: line, description: line.text, date: null, type: "PENDING", detail: line.reasonCode, needsReview: true, sources: [] }));
  const origins = current.audit.lines.map(line => ({ sourceId: line.sourceId, source: line, description: line.text, date: null, type: "ORIGIN", detail: line.reasonCode, needsReview: line.classification === "PENDING", sources: [] }));
  const kind = $("kind-filter").value;
  if (kind === "ORIGIN") return origins;
  if (kind === "ALL") return [...transactions, ...futures, ...pending];
  if (kind === "FUTURE") return futures;
  if (kind === "PENDING") return pending;
  return transactions.filter(t => kind === "OTHER" ? t.type !== "PURCHASE" : t.type === "PURCHASE");
}
function renderRecords() {
  if (!current) return;
  $("amount-heading").textContent = $("kind-filter").value === "FUTURE" ? "Valor projetado" : $("kind-filter").value === "PURCHASE" ? "Valor do ciclo" : "Valor informado";
  const latest = reviews(); const query = $("search").value.trim().toLocaleLowerCase("pt-BR");
  const rows = records().filter(record => (!$("category-filter").value || (record.type === "PURCHASE" && (categoryFor(record.sourceId) ?? "UNCATEGORIZED") === $("category-filter").value)) &&
    (!query || (record.description || "").toLocaleLowerCase("pt-BR").includes(query)) &&
    (!$("review-filter").checked || record.needsReview || !latest.get(record.sourceId)?.checked));
  $("records").replaceChildren(); $("row-count").textContent = `${rows.length} ${rows.length === 1 ? "registro" : "registros"}`;
  $("empty-records").hidden = rows.length > 0;
  $("invoice-content").classList.toggle("purchase-kind", $("kind-filter").value === "PURCHASE");
  const visiblePurchases = rows.filter(record => record.type === "PURCHASE" && record.sourceId);
  $("select-purchases").disabled = visiblePurchases.length === 0;
  $("select-purchases").checked = visiblePurchases.length > 0 && visiblePurchases.every(record => selectedPurchases.has(record.sourceId));
  $("select-purchases").indeterminate = !$("select-purchases").checked && visiblePurchases.some(record => selectedPurchases.has(record.sourceId));
  $("select-purchases").onchange = () => {
    for (const record of visiblePurchases) if ($("select-purchases").checked) selectedPurchases.add(record.sourceId); else selectedPurchases.delete(record.sourceId);
    renderRecords();
  };
  updateSelection();
  for (const record of rows) {
    const tr = node("tr"); const description = node("td", record.description || "Descrição não informada", "description");
    if (record.detail) description.append(node("small", record.detail));
    const checked = latest.get(record.sourceId)?.checked;
    const selection = node("td"); const categoryCell = node("td");
    if (record.type === "PURCHASE" && record.sourceId) {
      const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.checked = selectedPurchases.has(record.sourceId);
      checkbox.setAttribute("aria-label", `Selecionar compra ${record.description || "sem descrição"}`);
      checkbox.addEventListener("change", () => { if (checkbox.checked) selectedPurchases.add(record.sourceId); else selectedPurchases.delete(record.sourceId); renderRecords(); });
      selection.append(checkbox);
      const category = node("select"); category.className = "row-category"; category.setAttribute("aria-label", `Categoria de ${record.description || "compra"}`);
      categoryOptions(category, categoryFor(record.sourceId));
      category.addEventListener("change", async () => {
        category.disabled = true;
        try { await classify([record.sourceId], category.value === "UNCATEGORIZED" ? null : category.value); }
        catch (error) { notice(error.message, true); renderRecords(); }
      });
      categoryCell.append(category);
    } else categoryCell.textContent = "—";
    tr.append(selection, node("td", record.date ? date(record.date) : "—"), description, categoryCell, node("td", typeLabels[record.type] || record.type, "record-type"),
      node("td", record.installment?.number ? `${record.installment.number}/${record.installment.total}` : "—"), node("td", money(record.amountCents), "number"),
      node("td", checked ? (record.needsReview ? "Conferida · pendência mantida" : "Conferida") : "Não conferida"));
    const cell = node("td");
    if (record.source) {
      const button = node("button", `Pág. ${record.source.page} ↗`, "source-button"); button.setAttribute("aria-label", `Conferir origem de ${record.description || "registro"}`);
      button.addEventListener("click", () => showSource(record)); cell.append(button);
    } else cell.textContent = "Indisponível";
    tr.append(cell); $("records").append(tr);
  }
}
function showSource(record) {
  source = record.source;
  const column = { LEFT: "esquerda", RIGHT: "direita", FULL: "inteira" }[source.column] || source.column;
  $("source-location").textContent = `Página ${source.page} · coluna ${column} · linha ${source.lineNumber}`;
  $("source-text").textContent = source.text;
  $("source-rule").textContent = `Seção: ${source.section} · classificação: ${source.classification} · regra: ${source.reasonCode}`;
  $("source-extra").replaceChildren();
  for (const id of record.sources || []) { const line = current.audit.lines.find(item => item.sourceId === id); if (line) $("source-extra").append(node("p", `Linha complementar (${line.sourceId}): ${line.text}`)); }
  const history = current.reviews.filter(review => review.sourceId === source.sourceId);
  const last = history.at(-1);
  $("review-note").value = last?.note || ""; $("review-checked").checked = last?.checked || false;
  $("review-error").hidden = true;
  $("review-history-title").textContent = `Histórico de conferências (${history.length})`;
  $("review-history").replaceChildren(...history.toReversed().map(review => node("li", `${new Date(review.createdAt).toLocaleString("pt-BR")} · ${review.checked ? "Conferida" : "Reaberta"}\n${review.note || "Sem anotação"}`)));
  $("review-dialog").showModal();
  const invoiceId = current.id, sourceId = source.sourceId;
  $("category-history").replaceChildren(node("li", "Carregando histórico…"));
  void api(`/api/invoices/${invoiceId}/category-history`).then(events => {
    if (current.id !== invoiceId || source.sourceId !== sourceId || !$("review-dialog").open) return;
    const history = events.filter(event => event.assignment.sourceIds.includes(sourceId));
    $("category-history").replaceChildren(...history.toReversed().map(event => node("li", `${new Date(event.at).toLocaleString("pt-BR")} · ${categoryName(event.assignment.categoryId)} (nome atual)`)));
    if (!history.length) $("category-history").append(node("li", "Nenhuma classificação manual registrada."));
  }).catch(() => { if (current.id === invoiceId && source.sourceId === sourceId) $("category-history").replaceChildren(node("li", "Não foi possível carregar o histórico de categorias.")); });
}
createImporter({ api, node, select, list, notice, onImported: async () => {
  dashboard.invalidate(); if (!$("dashboard").hidden) await dashboard.refresh(true);
} });
$("close-review").addEventListener("click", () => $("review-dialog").close());
$("review-dialog").addEventListener("cancel", event => { if (savingReview) event.preventDefault(); });
$("refresh").addEventListener("click", () => list().catch(error => notice(error.message, true)));
for (const id of ["kind-filter", "search", "review-filter", "category-filter"]) $(id).addEventListener("input", renderRecords);
$("clear-filters").addEventListener("click", () => {
  $("kind-filter").value = "PURCHASE"; $("search").value = ""; $("review-filter").checked = false;
  $("category-filter").value = "";
  renderRecords(); $("search").focus();
});
$("clear-selection").addEventListener("click", () => { selectedPurchases.clear(); renderRecords(); });
$("apply-category").addEventListener("click", async () => {
  $("apply-category").disabled = true;
  try { await classify([...selectedPurchases], $("bulk-category").value === "UNCATEGORIZED" ? null : $("bulk-category").value); }
  catch (error) { notice(error.message, true); updateSelection(); }
});
function renderCatalog() {
  $("category-list").replaceChildren();
  for (const category of categoryState.categories) {
    const form = node("form", undefined, "category-manager-row");
    const input = node("input"); input.value = category.name; input.maxLength = 60; input.required = true; input.setAttribute("aria-label", `Nome da categoria ${category.name}`);
    const save = node("button", "Salvar", "secondary"); save.type = "submit";
    const archive = node("button", category.archived ? "Reativar" : "Arquivar", "text-button"); archive.type = "button"; archive.setAttribute("aria-label", `${category.archived ? "Reativar" : "Arquivar"} ${category.name}`);
    async function update(changes) {
      save.disabled = true; archive.disabled = true; $("category-error").hidden = true;
      try {
        acceptCategories(await api(`/api/categories/${category.id}`, changes)); dashboard.invalidate();
        refreshCategoryControls(); renderRecords(); renderCatalog();
      } catch (error) { $("category-error").textContent = error.message; $("category-error").hidden = false; save.disabled = false; archive.disabled = false; }
    }
    form.addEventListener("submit", event => { event.preventDefault(); void update({ name: input.value }); });
    archive.addEventListener("click", () => { void update({ archived: !category.archived }); });
    form.append(input, save, archive); $("category-list").append(form);
  }
}
$("manage-categories").addEventListener("click", async () => {
  try { acceptCategories(await api("/api/categories")); renderCatalog(); $("category-error").hidden = true; $("categories-dialog").showModal(); }
  catch (error) { notice(error.message, true); }
});
$("close-categories").addEventListener("click", () => $("categories-dialog").close());
$("create-category-form").addEventListener("submit", async event => {
  event.preventDefault(); const submit = event.submitter; if (submit) submit.disabled = true; $("category-error").hidden = true;
  try {
    acceptCategories(await api("/api/categories", { name: $("new-category-name").value }));
    $("new-category-name").value = ""; dashboard.invalidate(); refreshCategoryControls(); renderRecords(); renderCatalog();
  } catch (error) { $("category-error").textContent = error.message; $("category-error").hidden = false; }
  finally { if (submit) submit.disabled = false; }
});
$("review-form").addEventListener("submit", async event => {
  event.preventDefault(); if (!current || !source) return;
  savingReview = true; $("save-review").disabled = true; $("close-review").disabled = true; $("review-error").hidden = true;
  try {
    const review = await api(`/api/invoices/${current.id}/reviews`, { sourceId: source.sourceId, note: $("review-note").value, checked: $("review-checked").checked });
    current.reviews.push(review); renderRecords(); $("review-dialog").close(); notice("Conferência salva. A interpretação financeira original foi preservada.");
  } catch (error) { $("review-error").textContent = error.message; $("review-error").hidden = false; }
  finally { savingReview = false; $("save-review").disabled = false; $("close-review").disabled = false; }
});
$("logout").addEventListener("click", async () => {
  $("logout").disabled = true;
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15_000);
  try { await api("/api/auth/logout", {}, { signal: controller.signal }); location.replace("/login"); }
  catch (error) { notice(controller.signal.aborted ? "A saída excedeu 15 segundos. A sessão pode ter sido encerrada; tente sair novamente." : error.message, true); }
  finally { clearTimeout(timer); $("logout").disabled = false; }
});
api("/api/auth/status").then(status => { $("logout").hidden = !status.enabled; $("open-account-security").hidden = !status.enabled; }).catch(error => notice(error.message, true));
const accountDialog = $("account-security");
function clearAccountSecrets() {
  $("account-password").value = ""; $("account-code").value = ""; $("account-code-result").hidden = true;
}
$("open-account-security").addEventListener("click", () => {
  clearAccountSecrets(); $("account-security-error").hidden = true; accountDialog.showModal();
});
$("close-account-security").addEventListener("click", () => accountDialog.close());
accountDialog.addEventListener("close", clearAccountSecrets);
$("generate-recovery-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("generate-recovery-submit"); if (button.disabled) return;
  button.disabled = true; $("account-security-error").hidden = true;
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15_000);
  const currentPassword = $("account-password").value; clearAccountSecrets();
  try {
    const result = await api("/api/auth/recovery-code", { password: currentPassword }, { signal: controller.signal });
    if (accountDialog.open) { $("account-code").value = result.code; $("account-code-result").hidden = false; $("account-code").focus(); }
  } catch (error) {
    $("account-security-error").textContent = controller.signal.aborted ? "Não foi possível confirmar a geração. Gere outro código e guarde o novo resultado." : error.message;
    $("account-security-error").hidden = false;
  } finally { clearTimeout(timer); button.disabled = false; }
});
// Voltar pelo histórico após sair não deve reapresentar dados financeiros.
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
list().catch(error => notice(error.message, true));
