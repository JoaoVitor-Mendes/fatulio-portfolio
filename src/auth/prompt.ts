import { emitKeypressEvents, type Key } from "node:readline";
import type { ReadStream, WriteStream } from "node:tty";
import { LocalError } from "../local/errors.js";

export async function hiddenPassword(label: string, input: ReadStream = process.stdin, output: WriteStream = process.stdout): Promise<string> {
  return (await hiddenPasswords([label], input, output))[0]!;
}

export async function hiddenPasswords(labels: readonly string[], input: ReadStream = process.stdin, output: WriteStream = process.stdout): Promise<string[]> {
  if (!input.isTTY || !output.isTTY) throw new LocalError("AUTH_CONFIG");
  if (!labels.length) throw new LocalError("AUTH_CONFIG");
  const wasRaw = input.isRaw, wasFlowing = input.readableFlowing === true;
  emitKeypressEvents(input);
  return new Promise<string[]>((resolve, reject) => {
    let value = "", finished = false;
    const values: string[] = [];
    const finish = (failed: boolean) => {
      if (finished) return;
      finished = true;
      input.removeListener("keypress", keypress); input.removeListener("end", cancel); input.removeListener("error", cancel);
      if (!wasFlowing) input.pause();
      // No Windows, permita que pause() interrompa a leitura antes de restaurar o modo de linha.
      setImmediate(() => {
        input.setRawMode(wasRaw); output.write("\n");
        if (failed) { values.fill(""); reject(new LocalError("AUTH_CONFIG")); } else resolve([...values, value]);
        value = "";
      });
    };
    const cancel = () => finish(true);
    const keypress = (text: string | undefined, key: Key) => {
      if (key.ctrl && ["c", "d"].includes(key.name ?? "")) { finish(true); return; }
      if (key.name === "return" || key.name === "enter") {
        if (values.length + 1 === labels.length) finish(false);
        else { values.push(value); value = ""; output.write(`\n${labels[values.length]}`); }
        return;
      }
      if (key.name === "backspace") { value = Array.from(value).slice(0, -1).join(""); return; }
      if (key.ctrl || key.meta || !text || /[\u0000-\u001f\u007f]/.test(text)) return;
      if (value.length + text.length > 256) { finish(true); return; }
      value += text;
    };
    input.on("keypress", keypress); input.once("end", cancel); input.once("error", cancel);
    input.setRawMode(true); output.write(labels[0]!); input.resume();
  });
}
