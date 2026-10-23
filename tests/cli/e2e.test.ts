import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const fixture = fileURLToPath(new URL("../fixtures/synthetic/synthetic-invoice.pdf", import.meta.url));

// Mesmos argumentos do script "poc:itau", sem depender do pnpm no teste.
function run(args: string[], input = "") {
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", "--import", "./src/cli/register.mjs", "src/cli/bin.ts", ...args],
    { cwd: root, encoding: "utf8", input, timeout: 60_000 },
  );
  return { code: r.status, out: r.stdout, err: r.stderr };
}

let dir: string;
let plain: string;
beforeAll(async () => {
  dir = join(mkdtempSync(join(tmpdir(), "fatulio e2e ")), "pasta com espaço");
  mkdirSync(dir);
  const doc = await PDFDocument.create();
  doc.addPage([300, 200]).drawText("TEXTO SINTETICO E2E 456", { x: 20, y: 150, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  plain = join(dir, "a b.pdf");
  writeFileSync(plain, await doc.save());
});
afterAll(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

describe("CLI end-to-end (processo real, sem TTY)", () => {
  it("sem argumentos: 2", () => {
    const r = run([]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("Uso:");
  });
  it("PDF protegido sem TTY: 2, não lê senha do stdin nem de argv", () => {
    const r = run([fixture], "senha-ficticia-teste\n");
    expect(r.code).toBe(2);
    expect(r.out + r.err).not.toContain("senha-ficticia-teste");
    const viaArgv = run([fixture, "--password", "senha-ficticia-teste"]);
    expect(viaArgv.code).toBe(2);
    expect(viaArgv.out + viaArgv.err).not.toContain("senha-ficticia-teste");
  });
  it("PDF sem senha com espaços no caminho: 0, resumo sem conteúdo, JSON salvo; segunda execução recusada (4)", () => {
    const out = join(dir, "r.json");
    const r = run([plain, "--out", out]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Páginas: 1");
    expect(r.out).toContain("NOT_AVAILABLE");
    expect(r.out + r.err).not.toContain("SINTETICO");
    expect(existsSync(out)).toBe(true);
    expect(run([plain, "--out", out]).code).toBe(4);
  });
  it("arquivo inexistente: 2", () => expect(run([join(dir, "x.pdf")]).code).toBe(2));
});
