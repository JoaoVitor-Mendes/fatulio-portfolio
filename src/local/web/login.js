const form = document.getElementById("login-form");
const password = document.getElementById("login-password");
const submit = document.getElementById("login-submit");
const error = document.getElementById("login-error");
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true; submit.textContent = "Entrando…"; error.hidden = true;
  form.setAttribute("aria-busy", "true");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const payload = JSON.stringify({ password: password.value }); password.value = "";
    const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, signal: controller.signal, cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Não foi possível entrar.");
    location.replace("/");
  } catch (failure) {
    error.textContent = controller.signal.aborted ? "A entrada excedeu 15 segundos. Tente novamente." : failure.message || "Não foi possível conectar ao Fatulio.";
    error.hidden = false; password.focus();
  } finally {
    clearTimeout(timer); password.value = ""; submit.disabled = false; submit.textContent = "Entrar";
    form.setAttribute("aria-busy", "false");
  }
});

const recoveryForm = document.getElementById("recovery-form");
const recoveryCode = document.getElementById("recovery-code");
const recoveryPassword = document.getElementById("recovery-password");
const recoveryConfirm = document.getElementById("recovery-confirm");
const recoverySubmit = document.getElementById("recovery-submit");
const recoveryError = document.getElementById("recovery-error");
const recoverySuccess = document.getElementById("recovery-success");
const recoveryToggle = document.getElementById("open-recovery");
recoveryToggle.addEventListener("click", () => {
  recoverySuccess.hidden = true; recoveryError.hidden = true;
  recoveryForm.hidden = !recoveryForm.hidden;
  recoveryToggle.setAttribute("aria-expanded", String(!recoveryForm.hidden));
  if (!recoveryForm.hidden) recoveryCode.focus();
  else recoveryForm.reset();
});
recoveryForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (recoverySubmit.disabled) return;
  recoveryError.hidden = true; recoverySuccess.hidden = true;
  if (recoveryPassword.value !== recoveryConfirm.value) {
    recoveryError.textContent = "As senhas não coincidem."; recoveryError.hidden = false; recoveryConfirm.focus(); return;
  }
  recoverySubmit.disabled = true; recoveryToggle.disabled = true;
  recoveryForm.setAttribute("aria-busy", "true");
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const payload = JSON.stringify({ code: recoveryCode.value, password: recoveryPassword.value });
    recoveryForm.reset();
    const response = await fetch("/api/auth/recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, signal: controller.signal, cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Não foi possível redefinir a senha.");
    recoveryForm.hidden = true; recoveryToggle.setAttribute("aria-expanded", "false");
    recoverySuccess.hidden = false; password.focus();
  } catch (failure) {
    recoveryError.textContent = controller.signal.aborted ? "A confirmação excedeu 15 segundos. Tente entrar com a nova senha antes de repetir a recuperação." : failure.message || "Não foi possível conectar ao Fatulio.";
    recoveryError.hidden = false;
  } finally {
    clearTimeout(timer); recoveryForm.reset(); recoverySubmit.disabled = false; recoveryToggle.disabled = false;
    recoveryForm.setAttribute("aria-busy", "false");
  }
});
