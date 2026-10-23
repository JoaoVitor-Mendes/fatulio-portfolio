"use strict";
import { createDashboard } from "./dashboard.js";
const $ = id => document.getElementById(id);
let selectionVersion = 0;
function node(tag, text, className) { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; }
function money(cents) {
  const value = BigInt(cents), positive = value < 0n ? -value : value;
  return `${value < 0n ? "− " : ""}R$ ${(positive / 100n).toLocaleString("pt-BR")},${String(positive % 100n).padStart(2, "0")}`;
}
async function api(path, data, { signal } = {}) {
  const controller = signal ? null : new AbortController(), timeout = controller ? setTimeout(() => controller.abort(), 15000) : null;
  try {
    const response = await fetch(path, { method: data === undefined ? "GET" : "POST", ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }), credentials: "omit", cache: "no-store", signal: signal ?? controller.signal });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Não foi possível consultar a demonstração.");
    return result;
  } finally { if (timeout !== null) clearTimeout(timeout); }
}
async function openPurchase(purchase) {
  const version = ++selectionVersion;
  $("demo-detail").replaceChildren(node("p", purchase.description || "Compra fictícia"), node("p", money(purchase.amountCents)), node("p", `Categoria: ${purchase.categoryName}`), node("p", `Competência por vencimento: ${purchase.competence}`));
  $("demo-purchase").showModal();
  try {
    const invoice = await api(`/api/invoices/${purchase.invoiceId}`);
    const source = invoice.audit.lines.find(line => line.sourceId === purchase.sourceId);
    if (source && version === selectionVersion && $("demo-purchase").open) $("demo-detail").append(node("p", "Origem inteiramente fictícia:"), node("pre", source.text, "source-text"));
  } catch { if (version === selectionVersion && $("demo-purchase").open) $("demo-detail").append(node("p", "A origem fictícia não está disponível.")); }
}
$("demo-close").addEventListener("click", () => $("demo-purchase").close());
const dashboard = createDashboard({ api, node, money, openPurchase });
void dashboard.refresh(true);
