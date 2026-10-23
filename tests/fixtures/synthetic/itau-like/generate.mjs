// Uso: node tests/fixtures/synthetic/itau-like/generate.mjs
// Regera itau-like-invoice.pdf, expected.json e SHA256SUMS. Sem rede, sem argumentos secretos.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildExpected, buildPdf } from "./build.mjs";

const dir = (f) => fileURLToPath(new URL(f, import.meta.url));
const pdf = buildPdf();
const expected = `${JSON.stringify(buildExpected(pdf), null, 2)}\n`;
const sha = (b) => createHash("sha256").update(b).digest("hex");
writeFileSync(dir("itau-like-invoice.pdf"), pdf);
writeFileSync(dir("expected.json"), expected);
writeFileSync(dir("SHA256SUMS"), `${sha(pdf)}  itau-like-invoice.pdf\n${sha(expected)}  expected.json\n`);
console.log("fixture itau-like gerada");