import { test as base, expect } from "@playwright/test";
import { basename, dirname, join, resolve } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { startLocalServer } from "../../src/local/server.js";

type App = Awaited<ReturnType<typeof startLocalServer>>;
export const test = base.extend<{ app: App }>({
  app: async ({}, use) => {
    const parent = resolve("tmp");
    await mkdir(parent, { recursive: true });
    const directory = await mkdtemp(join(parent, "e2e-library-"));
    const app = await startLocalServer({ root: directory, port: 0 });
    try { await use(app); }
    finally {
      app.server.closeAllConnections();
      await new Promise<void>(done => app.server.close(() => done()));
      if (dirname(directory) !== parent || !basename(directory).startsWith("e2e-library-")) throw new Error("Temporário fora do escopo");
      await rm(directory, { recursive: true, force: true });
    }
  },
});
export { expect };
export const syntheticPdf = resolve("tests/fixtures/synthetic/itau-like/itau-like-invoice.pdf");
export const syntheticPassword = "senha-ficticia-itau-like-02";
