"use strict";
const $ = id => document.getElementById(id);
export function createBackups({ api, node }) {
  let busy = false;
  function setBusy(value) {
    busy = value; $("backups-dialog").setAttribute("aria-busy", String(value));
    for (const id of ["close-backups", "create-backup", "refresh-backups", "backup-select", "validate-backup", "restore-backup"]) $(id).disabled = value;
    if (!value) for (const id of ["validate-backup", "restore-backup"]) $(id).disabled = !$("backup-select").value;
    $("backup-progress").hidden = !value;
  }
  function showError(message) { $("backup-error").textContent = message; $("backup-error").hidden = false; }
  async function load(selectedId) {
    const result = await api("/api/backups");
    const previous = selectedId ?? $("backup-select").value;
    $("backup-select").replaceChildren(new Option("Selecione uma cópia", ""));
    for (const backup of result.backups) $("backup-select").append(new Option(`${new Date(backup.modifiedAt).toLocaleString("pt-BR")} · ${Math.ceil(backup.bytes / 1024)} KiB · ${backup.id.slice(0, 8)}`, backup.id));
    if ([...$("backup-select").options].some(option => option.value === previous)) $("backup-select").value = previous;
    $("backup-list-note").textContent = result.backups.length ? `${result.backups.length} cópia(s). Data e tamanho são do arquivo; valide o conteúdo antes de restaurar.` : "Nenhuma cópia criada. Crie a primeira quando desejar.";
  }
  function summary(result) { return `${result.invoiceCount} fatura(s), ${result.reviewCount} conferência(s), ${result.categoryEventCount} evento(s) de categorias.`; }
  async function run(action, progress) {
    if (busy) return;
    $("backup-error").hidden = true; $("backup-result").replaceChildren();
    $("backup-progress").textContent = progress; setBusy(true);
    try { await action(); } catch (error) { showError(error.message); }
    finally { setBusy(false); }
  }
  $("open-backups").addEventListener("click", () => {
    $("backups-dialog").showModal();
    void run(() => load(), "Consultando cópias de segurança…");
  });
  $("close-backups").addEventListener("click", () => { if (!busy) $("backups-dialog").close(); });
  $("backups-dialog").addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  $("backup-select").addEventListener("change", () => { $("backup-result").replaceChildren(); $("backup-error").hidden = true; setBusy(false); });
  $("refresh-backups").addEventListener("click", () => { void run(() => load(), "Consultando cópias locais…"); });
  $("create-backup").addEventListener("click", () => { void run(async () => {
    const result = await api("/api/backups/create", {});
    $("backup-result").append(node("p", `Cópia criada e validada. ${summary(result)}`), node("p", `Arquivo: backup-${result.id}.json · armazenamento da aplicação.`, "quiet small"));
    try { await load(result.id); } catch { showError("A cópia foi criada, mas a lista não pôde ser atualizada. Use Atualizar lista antes de criar outra."); }
  }, "Criando e validando cópia de segurança…"); });
  $("validate-backup").addEventListener("click", () => { if ($("backup-select").value) void run(async () => {
    const result = await api("/api/backups/validate", { id: $("backup-select").value });
    $("backup-result").append(node("p", `Cópia válida. ${summary(result)}`), node("p", "Integridade e referências verificadas. A biblioteca atual permanece ativa.", "quiet small"));
  }, "Validando integridade e referências…"); });
  $("restore-backup").addEventListener("click", () => { if ($("backup-select").value) void run(async () => {
    const result = await api("/api/backups/restore", { id: $("backup-select").value });
    $("backup-result").append(node("p", `Restauração concluída em pasta separada. ${summary(result)}`),
      node("p", `Restauração: ${result.restoredId} · pasta separada no armazenamento da aplicação.`, "quiet small"),
      node("p", "A biblioteca atual não foi substituída. A cópia restaurada foi reaberta e validada; sua ativação não é automática.", "information small"));
  }, "Restaurando e conferindo em pasta separada…"); });
}
