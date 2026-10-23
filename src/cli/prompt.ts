/** Entrada interativa sem eco. A parte pura (`feedKeys`) é separada do I/O de TTY. */

export interface LineState {
  buffer: string;
  status: "reading" | "submitted" | "cancelled";
}

/** Processa teclas recebidas em modo raw. Não faz eco; Enter envia; Ctrl-C/Ctrl-D (vazio)/Esc cancelam. */
export function feedKeys(state: LineState, chunk: string): LineState {
  let { buffer, status } = state;
  for (const ch of chunk) {
    if (status !== "reading") break;
    if (ch === "\r" || ch === "\n") status = "submitted";
    else if (ch === "\u0003" || ch === "\u001b") status = "cancelled";
    else if (ch === "\u0004") status = buffer === "" ? "cancelled" : "submitted";
    else if (ch === "\u007f" || ch === "\b") buffer = Array.from(buffer).slice(0, -1).join("");
    else if (ch >= " ") buffer += ch;
  }
  return { buffer, status };
}

export interface Prompter {
  /** true se há terminal interativo (stdin e stderr TTY com raw mode). */
  readonly interactive: boolean;
  /** Pede a senha sem eco. undefined = cancelado. */
  askPassword(): Promise<string | undefined>;
  /** Pergunta sim/não. Qualquer coisa diferente de "s"/"y" é não. */
  confirm(question: string): Promise<boolean>;
}

function readRaw(
  stdin: NodeJS.ReadStream,
  stderr: NodeJS.WriteStream,
  label: string,
  echo: boolean,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    let state: LineState = { buffer: "", status: "reading" };
    stderr.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const finish = () => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write("\n");
      resolve(state.status === "submitted" ? state.buffer : undefined);
    };
    const onData = (chunk: string | Buffer) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      state = feedKeys(state, text);
      if (echo && state.status === "reading") stderr.write(text.replace(/[^ -~]/g, ""));
      if (state.status !== "reading") finish();
    };
    stdin.on("data", onData);
  });
}

export function createTtyPrompter(
  stdin: NodeJS.ReadStream = process.stdin,
  stderr: NodeJS.WriteStream = process.stderr,
): Prompter {
  const interactive = Boolean(stdin.isTTY && stderr.isTTY && typeof stdin.setRawMode === "function");
  return {
    interactive,
    askPassword: () => readRaw(stdin, stderr, "Senha do PDF (não será exibida): ", false),
    async confirm(question) {
      const answer = await readRaw(stdin, stderr, `${question} [s/N] `, true);
      return answer !== undefined && /^[sSyY]$/.test(answer.trim());
    },
  };
}
