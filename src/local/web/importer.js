"use strict";
const $ = id => document.getElementById(id);
const MAX_FILES = 20;
const MAX_BYTES = 20 * 1024 * 1024;

export function createImporter({ api, node, select, list, notice, onImported }) {
  let uploading = false;
  let items = [];
  const eligible = item => item.state === "pending" || item.state === "error";
  function error(message) { $("import-error").textContent = message; $("import-error").hidden = false; }
  function paint(item, message) {
    item.status.textContent = message;
    item.row.dataset.state = item.state;
  }
  function busy(value) {
    $("import-form").setAttribute("aria-busy", String(value));
    for (const id of ["close-import", "pdf", "password", "import-finish"]) $(id).disabled = value;
    for (const item of items) item.password.disabled = value || !eligible(item);
    $("import-submit").disabled = value || (items.length > 0 && !items.some(eligible));
    $("import-submit").textContent = value ? "Processando faturas…" : items.some(item => item.state === "success" || item.state === "duplicate") ? "Tentar novamente as falhas" : "Importar e conferir";
    $("import-progress").hidden = !value;
    $("step-file").removeAttribute("aria-current"); $("step-process").removeAttribute("aria-current");
    (value ? $("step-process") : $("step-file")).setAttribute("aria-current", "step");
  }
  function clear() {
    $("password").value = ""; $("password").removeAttribute("aria-invalid");
    for (const item of items) { item.password.value = ""; item.file = null; }
    items = []; $("import-queue").replaceChildren(); $("import-queue").hidden = true;
    $("import-summary").hidden = true; $("import-finish").hidden = true;
  }
  function setup() {
    clear(); $("import-error").hidden = true;
    const files = [...$("pdf").files];
    if (files.length > MAX_FILES) {
      error(`Selecione no máximo ${MAX_FILES} PDFs por vez. Nenhum arquivo foi enviado.`);
      $("pdf").value = ""; busy(false); return;
    }
    $("import-queue").hidden = files.length < 2;
    for (const [index, file] of files.entries()) {
      const row = node("li", undefined, "import-queue-row");
      const status = node("span", "Aguardando", "quiet small");
      const label = node("label", `Senha de ${file.name}`);
      const password = node("input"); password.type = "password"; password.autocomplete = "off"; password.maxLength = 256;
      password.placeholder = "Usar senha comum, se preenchida";
      password.id = `file-password-${index}`; label.append(password);
      row.append(node("strong", file.name), status, label); $("import-queue").append(row);
      const item = { file, state: "pending", row, status, password };
      if (!file.size || file.size > MAX_BYTES) {
        item.state = "invalid"; paint(item, !file.size ? "Arquivo vazio: selecione outro PDF." : "Este PDF ultrapassa 20 MiB. Selecione um arquivo menor.");
      }
      items.push(item);
    }
    busy(false);
    if (items.length === 1 && items[0].state === "invalid") error(items[0].status.textContent);
  }
  function open() {
    if (uploading) return;
    clear(); $("import-form").reset(); $("import-error").hidden = true; busy(false); $("import-dialog").showModal();
  }
  $("open-import").addEventListener("click", open); $("welcome-import").addEventListener("click", open);
  $("pdf").addEventListener("change", setup);
  $("close-import").addEventListener("click", () => { if (!uploading) $("import-dialog").close(); });
  $("import-finish").addEventListener("click", () => { if (!uploading) $("import-dialog").close(); });
  $("import-dialog").addEventListener("close", () => { clear(); $("pdf").value = ""; });
  $("import-dialog").addEventListener("cancel", event => { if (uploading) event.preventDefault(); });
  $("import-form").addEventListener("submit", async event => {
    event.preventDefault(); if (uploading || !items.some(eligible)) return;
    uploading = true; $("import-error").hidden = true; $("import-summary").hidden = true;
    let commonPassword = $("password").value; $("password").value = ""; $("password").removeAttribute("aria-invalid");
    const attempts = items.filter(eligible);
    busy(true);
    let firstPasswordError = null;
    let singleResult = null;
    try {
      for (const [index, item] of attempts.entries()) {
        $("import-progress").textContent = `Processando ${index + 1} de ${attempts.length}: ${item.file.name}. Aguarde a conclusão.`;
        let pendingPassword = item.password.value || commonPassword; item.password.value = ""; item.password.removeAttribute("aria-invalid");
        item.state = "processing"; paint(item, "Processando fatura…");
        try {
          const bytes = new Uint8Array(await item.file.arrayBuffer());
          let binary = "";
          for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
          const payload = { pdf: btoa(binary) }; if (pendingPassword) payload.password = pendingPassword;
          pendingPassword = "";
          let result;
          try { result = await api("/api/import", payload); } finally { delete payload.password; payload.pdf = ""; }
          item.state = result.duplicate ? "duplicate" : "success";
          paint(item, result.duplicate ? "Já estava no histórico · original preservado" : "Importada · confira os avisos da fatura");
          item.file = null;
          if (items.length === 1) singleResult = result;
        } catch (failure) {
          item.state = "error";
          const passwordError = failure.code === "PASSWORD_REQUIRED" || failure.code === "PASSWORD_INCORRECT";
          const message = passwordError ? "Não foi possível abrir o PDF. Confira a senha e tente novamente; o arquivo selecionado foi mantido." : failure.message;
          paint(item, message);
          if (items.length === 1) error(message);
          if (passwordError) {
            const field = items.length === 1 ? $("password") : item.password;
            field.setAttribute("aria-invalid", "true"); firstPasswordError ??= field;
          }
        } finally { pendingPassword = ""; item.password.value = ""; }
      }
      await onImported();
      if (singleResult) {
        $("import-dialog").close(); await select(singleResult.id);
        notice(singleResult.duplicate ? "Esta fatura já estava no histórico. O registro original foi preservado." : "Fatura importada. Confira os estados e os avisos antes de concluir sua revisão.");
      } else {
        await list();
        const succeeded = items.filter(item => item.state === "success").length;
        const duplicates = items.filter(item => item.state === "duplicate").length;
        const failed = items.filter(item => item.state === "error" || item.state === "invalid").length;
        $("import-summary").textContent = `${succeeded} importada(s), ${duplicates} já existente(s), ${failed} com erro. As faturas concluídas foram preservadas.`;
        $("import-summary").hidden = false; $("import-finish").hidden = false;
      }
    } catch (failure) { error(failure.message); }
    finally {
      commonPassword = ""; $("password").value = ""; uploading = false; busy(false);
      for (const item of items) item.password.value = "";
      if ($("import-dialog").open && firstPasswordError) firstPasswordError.focus();
    }
  });
}
