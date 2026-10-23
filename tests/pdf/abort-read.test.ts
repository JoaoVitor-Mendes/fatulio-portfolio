import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ reads: 0, closed: 0, opened: 0 }));

// Handle falso: cada read demora e devolve um bloco cheio (arquivo "infinito" dentro do limite).
vi.mock("node:fs/promises", async (orig) => {
  const actual = await orig<typeof import("node:fs/promises")>();
  return {
    ...actual,
    open: async () => {
      h.opened++;
      return {
        read: async (_b: Buffer, _o: number, want: number) => {
          h.reads++;
          await new Promise((r) => setTimeout(r, 20));
          return { bytesRead: want };
        },
        close: async () => void h.closed++,
      };
    },
  };
});

import { extractPdfText } from "../../src/pdf/index.js";

describe("cancelamento durante a leitura do arquivo", () => {
  it("timeout interrompe a leitura por blocos e fecha o handle", async () => {
    const e = await extractPdfText("qualquer.pdf", {
      limits: { timeoutMs: 50, maxBytes: 1024 * 1024 * 1024 },
    }).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "LIMIT_EXCEEDED", limit: "timeout" });
    await new Promise((r) => setTimeout(r, 100));
    expect(h.opened).toBe(1);
    expect(h.closed).toBe(1);
    const readsAfterTimeout = h.reads;
    await new Promise((r) => setTimeout(r, 100));
    expect(h.reads).toBe(readsAfterTimeout); // parou de ler
    expect(h.reads).toBeLessThan(10);
  });
});