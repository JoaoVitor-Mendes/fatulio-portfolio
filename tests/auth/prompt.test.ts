import { describe, it, expect } from "vitest";
import { PassThrough } from "node:stream";
import type { ReadStream, WriteStream } from "node:tty";
import { hiddenPassword, hiddenPasswords } from "../../src/auth/prompt.js";

function terminal() {
  const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode(mode: boolean) { this.isRaw = mode; return this; } });
  const output = Object.assign(new PassThrough(), { isTTY: true });
  let printed = ""; output.on("data", chunk => { printed += chunk.toString(); });
  return { input, output, printed: () => printed, prompt: () => hiddenPassword("Senha: ", input as unknown as ReadStream, output as unknown as WriteStream) };
}
describe("entrada oculta de senha", () => {
  it("não imprime a senha, aceita edição e restaura o modo do terminal", async () => {
    const t = terminal(); const pending = t.prompt();
    t.input.write("senha-sintetica-01X"); t.input.write("\b"); t.input.write("\r");
    expect(await pending).toBe("senha-sintetica-01");
    expect(t.printed()).toBe("Senha: \n"); expect(t.input.isRaw).toBe(false); expect(t.input.isPaused()).toBe(true);
  });
  it("Ctrl+C cancela sem eco e restaura o terminal", async () => {
    const t = terminal(); const pending = t.prompt(); t.input.write("segredo\u0003");
    await expect(pending).rejects.toMatchObject({ code: "AUTH_CONFIG" });
    expect(t.printed()).toBe("Senha: \n"); expect(t.input.isRaw).toBe(false);
  });
  it("recusa entrada por pipe", async () => {
    await expect(hiddenPassword("Senha: ", new PassThrough() as unknown as ReadStream, new PassThrough() as unknown as WriteStream)).rejects.toMatchObject({ code: "AUTH_CONFIG" });
  });
  it("limita a entrada sem truncar silenciosamente e encerra no EOF", async () => {
    const t = terminal(); const tooLong = t.prompt(); t.input.write("x".repeat(257));
    await expect(tooLong).rejects.toMatchObject({ code: "AUTH_CONFIG" });
    expect(t.input.isRaw).toBe(false); expect(t.input.isPaused()).toBe(true);
    const ended = terminal(); const pending = ended.prompt(); ended.input.end();
    await expect(pending).rejects.toMatchObject({ code: "AUTH_CONFIG" }); expect(ended.input.isRaw).toBe(false);
  });
  it("aceita Unicode e a segunda confirmação sem eco ou listeners duplicados", async () => {
    const t = terminal(); const first = t.prompt(); t.input.write("senha-sintética-😀"); t.input.write("\r");
    expect(await first).toBe("senha-sintética-😀");
    const second = t.prompt(); t.input.write("senha-sintética-😀X"); t.input.write("\b"); t.input.write("\r");
    expect(await second).toBe("senha-sintética-😀");
    expect(t.printed()).toBe("Senha: \nSenha: \n"); expect(t.input.listenerCount("keypress")).toBe(0);
  });
  it("mantém raw mode entre senha e confirmação, sem janela de eco", async () => {
    const t = terminal();
    const pending = hiddenPasswords(["Nova senha: ", "Confirme: "], t.input as unknown as ReadStream, t.output as unknown as WriteStream);
    t.input.write("senha-sintetica-01"); t.input.write("\r");
    expect(t.input.isRaw).toBe(true); expect(t.printed()).toBe("Nova senha: \nConfirme: ");
    t.input.write("senha-sintetica-01"); t.input.write("\r");
    expect(await pending).toEqual(["senha-sintetica-01", "senha-sintetica-01"]);
    expect(t.printed()).toBe("Nova senha: \nConfirme: \n"); expect(t.input.isRaw).toBe(false);
  });
});
