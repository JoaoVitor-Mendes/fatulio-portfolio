import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { EXIT } from "../../src/cli/exit-codes.js";
import { defaultExtract, main, type CliDeps } from "../../src/cli/main.js";
import { parseSerializedItauGeometryReport } from "../../src/institutions/itau/geometry.js";
import { geometricItauExtraction } from "../fixtures/synthetic/itau-geometric.js";
// @ts-expect-error módulo .mjs sem tipos
import { USER_PASSWORD } from "../fixtures/synthetic/itau-like/build.mjs";

const fixture = fileURLToPath(new URL("../fixtures/synthetic/itau-like/itau-like-invoice.pdf", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "fatulio-geometry-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function harness(confirm = false, extract: CliDeps["extract"] = async () => geometricItauExtraction) {
  const terminal: string[] = [];
  const deps: CliDeps = {
    stdout: (line) => terminal.push(line), stderr: (line) => terminal.push(line), extract,
    prompter: { interactive: true, askPassword: async () => USER_PASSWORD, confirm: async (question) => { terminal.push(question); return confirm; } },
  };
  return { deps, terminal };
}

describe("CLI --geometry-out", () => {
  it("aceita as duas formas e rejeita combinações que possam exportar dados financeiros", () => {
    expect(parseArgs(["a.pdf", "--geometry-out", "g.json"])).toMatchObject({ options: { geometryOutPath: "g.json", parse: false } });
    expect(parseArgs(["a.pdf", "--geometry-out=g.json"])).toMatchObject({ options: { geometryOutPath: "g.json" } });
    for (const tail of [["--parse"], ["--include-text"], ["--out", "x.json"], ["--audit-out", "x.json"], ["--audit-summary"], ["--diagnose-itau"], ["--geometry-out", "x.json"]]) {
      expect(parseArgs(["a.pdf", "--geometry-out", "g.json", ...tail]).kind).toBe("error");
    }
    for (const tail of [["--geometry-out"], ["--geometry-out="], ["--geometry-out", "--parse"]]) {
      expect(parseArgs(["a.pdf", ...tail]).kind).toBe("error");
    }
  });

  it("extrai PDF sintético protegido e grava apenas geometria sanitizada revalidada", async () => {
    const out = join(dir, "NOME-PRIVADO.json");
    const h = harness(false, defaultExtract);
    expect(await main([fixture, "--geometry-out", out], h.deps)).toBe(EXIT.OK);
    const json = readFileSync(out, "utf8");
    const report = parseSerializedItauGeometryReport(json);
    expect(report.parsingSucceeded).toBe(true);
    expect(report.pages.length).toBeGreaterThan(0);
    expect(h.terminal.join("\n")).toContain("GEOMETRY_JSON_WRITTEN=1");
    for (const forbidden of ["NOME-PRIVADO", USER_PASSWORD, "EXEMPLO", "rawExtracted", "amountCents", "provenance", "excerpt"]) {
      expect(json).not.toContain(forbidden);
      expect(h.terminal.join("\n")).not.toContain(forbidden);
    }
  });

  it("recusa sobrescrita, aceita confirmação e nunca ecoa caminhos", async () => {
    const out = join(dir, "DESTINO-SECRETO.json");
    writeFileSync(out, "original");
    const refused = harness();
    expect(await main([fixture, "--geometry-out", out], refused.deps)).toBe(EXIT.OUTPUT_REFUSED);
    expect(readFileSync(out, "utf8")).toBe("original");
    expect(refused.terminal.join("\n")).not.toContain("DESTINO-SECRETO");
    const accepted = harness(true);
    expect(await main([fixture, "--geometry-out", out], accepted.deps)).toBe(EXIT.OK);
    expect(accepted.terminal.join("\n")).not.toContain("DESTINO-SECRETO");
  });

  it("valida destino antes da extração e não vaza erros internos", async () => {
    let calls = 0;
    const h = harness(false, async () => { calls++; throw new Error("SENHA-SECRETA"); });
    expect(await main([fixture, "--geometry-out", join(dir, "nao.json.pdf")], h.deps)).toBe(EXIT.INVALID_INPUT);
    expect(calls).toBe(0);
    expect(await main([fixture, "--geometry-out", join(dir, "falha.json")], h.deps)).toBe(EXIT.INTERNAL);
    expect(h.terminal.join("\n")).not.toContain("SENHA-SECRETA");
  });

  it("layout não suportado ainda produz geometria e status explícito", async () => {
    const out = join(dir, "unsupported.json");
    const h = harness(false, async () => ({ pageCount: 1, pages: [{ page: 1, text: "SEGREDO", items: [{ text: "SEGREDO 12,34", x: 100, y: 600 }] }] }));
    expect(await main([fixture, "--geometry-out", out], h.deps)).toBe(EXIT.OK);
    expect(parseSerializedItauGeometryReport(readFileSync(out, "utf8")).parsingSucceeded).toBe(false);
    expect(h.terminal.join("\n")).toContain("GEOMETRY_PARSING_SUCCEEDED=0");
    expect(h.terminal.join("\n")).not.toMatch(/SEGREDO|12,34/);
  });
});
