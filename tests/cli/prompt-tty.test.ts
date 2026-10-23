import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createTtyPrompter } from "../../src/cli/prompt.js";

function fake() {
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    raw: false,
    setRawMode(v: boolean) { this.raw = v; },
    resume() {},
    pause() {},
    setEncoding() {},
  });
  const written: string[] = [];
  const stderr = { isTTY: true, write: (s: string) => { written.push(s); return true; } };
  const prompter = createTtyPrompter(stdin as never, stderr as never);
  const type = (s: string) => { for (const ch of s) stdin.emit("data", ch); };
  return { stdin, prompter, type, written };
}

describe("prompter TTY: confirmacao seguida de senha", () => {
  it("Enter da confirmacao nao vaza para a senha (teclas separadas)", async () => {
    const { prompter, type, written } = fake();
    const c = prompter.confirm("Sobrescrever?");
    type("s");
    type("\r");
    expect(await c).toBe(true);
    const p = prompter.askPassword();
    type("abc");
    type("\r");
    expect(await p).toBe("abc");
    expect(written.join("")).not.toContain("abc");
  });
  it("tudo em um chunk e com 'n'", async () => {
    const { prompter, stdin } = fake();
    const c = prompter.confirm("x");
    stdin.emit("data", "n\r");
    expect(await c).toBe(false);
  });
  it("Enter vazio na confirmacao = nao; Ctrl+C cancela senha", async () => {
    const { prompter, type } = fake();
    const c = prompter.confirm("x");
    type("\r");
    expect(await c).toBe(false);
    const p = prompter.askPassword();
    type("\u0003");
    expect(await p).toBeUndefined();
  });
  it("senha vazia devolve string vazia (main trata como nao informada)", async () => {
    const { prompter, type, stdin } = fake();
    const p = prompter.askPassword();
    type("\r");
    expect(await p).toBe("");
    expect(stdin.raw).toBe(false);
    expect(stdin.listenerCount("data")).toBe(0);
  });
  it("sem TTY nao e interativo", () => {
    const prompter = createTtyPrompter({ isTTY: false } as never, { isTTY: true } as never);
    expect(prompter.interactive).toBe(false);
  });
});
