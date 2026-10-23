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
