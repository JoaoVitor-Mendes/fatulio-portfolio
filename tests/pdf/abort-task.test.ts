import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ destroy: undefined as undefined | ReturnType<typeof vi.fn>, created: 0 }));

// getDocument falso cuja promise nunca resolve: simula extração/parsing em andamento.
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  getDocument: () => {
    h.created++;
    h.destroy = vi.fn(async () => undefined);
    return { promise: new Promise(() => undefined), destroy: h.destroy };
  },
}));

import { extractPdfText } from "../../src/pdf/index.js";

const anyBytes = () => new Uint8Array([37, 80, 68, 70]);

describe("cancelamento da tarefa pdfjs", () => {
  it("timeout com tarefa pendente chama destroy (determinístico)", async () => {
    const e = await extractPdfText(anyBytes(), { limits: { timeoutMs: 10 } }).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "timeout" });
    expect(h.created).toBe(1);
    expect(h.destroy).toHaveBeenCalledTimes(1);
  });

  it("provedor recebe o signal; se o ignorar, o resultado tardio é descartado sem criar tarefa", async () => {
    h.created = 0;
    let received: AbortSignal | undefined;
    const e = await extractPdfText(anyBytes(), {
      password: async ({ signal }) => {
        received = signal;
        await new Promise((r) => setTimeout(r, 60)); // ignora o signal
        return "tardia";
      },
      limits: { timeoutMs: 10 },
    }).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "timeout" });
    expect(received?.aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 120));
    expect(h.created).toBe(0);
  });
});