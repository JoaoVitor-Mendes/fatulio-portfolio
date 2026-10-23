import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { parseItauInvoiceWithAudit, buildItauAuditReport } from "../institutions/itau/index.js";
import { buildParseReport } from "../cli/parse-report.js";
import { CategoryRepository } from "../categories/repository.js";
import { InvoiceLibrary, boundedRead } from "./library.js";

const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const identity = (month: number) => `fatulio-synthetic-demo-v1-month-${month}`;
const expectedIds = Array.from({ length: 6 }, (_, index) => hash(identity(index + 1))).sort();
const marker = "synthetic-demo.json";
const manifestSchema = z.strictObject({ kind: z.literal("fatulio-synthetic-demo"), version: z.literal(1), files: z.array(z.strictObject({
  path: z.string().regex(/^(?:[a-f0-9]{64}\/bundle\.json|categories\/event-\d{12}\.json)$/), sha256: z.string().regex(/^[a-f0-9]{64}$/),
})).min(6).max(100) });
const money = (value: number) => `${Math.floor(value / 100)},${String(value % 100).padStart(2, "0")}`;

async function entries(root: string, prefix = ""): Promise<string[]> {
  const files: string[] = [];
  for (const item of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isSymbolicLink()) throw new Error("Vínculo não permitido na demonstração.");
    if (item.isDirectory()) files.push(...await entries(root, path));
    else if (item.isFile()) files.push(path);
    else throw new Error("Entrada inválida na demonstração.");
  }
  return files.sort();
}

/** Exclusivamente fictício; destino deve ser novo, nunca uma biblioteca existente. */
export async function seedDemo(directory: string): Promise<void> {
  const root = resolve(directory);
  await mkdir(root, { mode: 0o700 });
  if (await realpath(root) !== root) throw new Error("Destino inválido.");
  const library = new InvoiceLibrary(root), categories = new CategoryRepository(library);
  const purchases: [string, number, string | null][] = [
    ["MERCADO FICTICIO A", 89040, "cat-food"], ["CAFE EXEMPLO", 15590, "cat-food"],
    ["TRANSPORTE FICTICIO", 12990, "cat-transport"], ["FARMACIA EXEMPLO", 9900, "cat-health"],
    ["CURSO FICTICIO", 44990, "cat-education"], ["CINEMA EXEMPLO", 8900, "cat-leisure"],
    ["SERVICO FICTICIO", 15990, "cat-services"], ["LOJA FICTICIA", 129900, null],
  ];
  for (let month = 1; month <= 6; month++) {
    const mm = String(month).padStart(2, "0"), variation = [0, 20, 5, 35, 10, 50][month - 1]!;
    const amounts = purchases.map(([, base], index) => base + variation * (index + 1) * 100);
    const total = amounts.reduce((sum, cents) => sum + cents, 0);
    const rows = [
      { x: 340, y: 800, text: "Resumo da fatura em R$" },
      { x: 340, y: 780, text: "Saldo financiado 0,00" },
      { x: 340, y: 760, text: `Lançamentos atuais ${money(total)}` },
      { x: 340, y: 740, text: `Total desta fatura ${money(total)}` },
      { x: 340, y: 720, text: `Vencimento 15/${mm}/2026` },
      { x: 40, y: 800, text: "Lançamentos: compras e saques" },
      { x: 40, y: 780, text: "DATA ESTABELECIMENTO VALOR EM R$" },
      ...purchases.map(([description], index) => ({ x: 40, y: 760 - index * 20, text: `${String(index + 2).padStart(2, "0")}/${mm} ${description} ${money(amounts[index]!)}` })),
    ];
    const extraction = { pageCount: 1, pages: [{ page: 1, text: rows.map(row => row.text).join("\n"), items: rows }] };
    const parsed = parseItauInvoiceWithAudit(extraction);
    if (!parsed.outcome.ok) throw new Error("Dados fictícios inválidos.");
    const result = await library.save(Buffer.from(identity(month)), buildParseReport(extraction, parsed.outcome, { includeText: false }), buildItauAuditReport(parsed.audit));
    const financial = result.invoice.report.financial!;
    if (financial.transactions.length !== purchases.length) throw new Error("Compras fictícias incompletas.");
    for (let index = 0; index < financial.transactions.length; index++) {
      const categoryId = purchases[index]![2], sourceId = financial.transactionMeta[index]?.sourceId;
      if (categoryId && sourceId) await categories.classify({ invoiceId: result.invoice.id, sourceIds: [sourceId], categoryId });
    }
  }
  const files = await entries(root);
  const manifest = manifestSchema.parse({ kind: "fatulio-synthetic-demo", version: 1, files: await Promise.all(files.map(async path => ({ path, sha256: hash(await readFile(join(root, path))) }))) });
  await writeFile(join(root, marker), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
  await readDemoSnapshot(root);
}

/** Recusa bibliotecas privadas, arquivos adicionais, vínculos ou dataset adulterado. */
export async function readDemoSnapshot(directory: string) {
  const root = resolve(directory), info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(root) !== root) throw new Error("Demonstração inválida.");
  const manifest = manifestSchema.parse(JSON.parse(await boundedRead(join(root, marker), 64 * 1024)));
  const actual = await entries(root), expected = [marker, ...manifest.files.map(file => file.path)].sort();
  if (new Set(expected).size !== expected.length || JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("Demonstração inválida.");
  for (const file of manifest.files) {
    if (hash(await boundedRead(join(root, file.path), 1024 * 1024)) !== file.sha256) throw new Error("Demonstração inválida.");
  }
  const library = new InvoiceLibrary(root), listed = await library.list();
  if (listed.unavailableCount || JSON.stringify(listed.invoices.map(invoice => invoice.id).sort()) !== JSON.stringify(expectedIds)) throw new Error("Dataset não sintético.");
  const invoices = await Promise.all(listed.invoices.map(invoice => library.get(invoice.id)));
  return { listed, invoices, categories: await new CategoryRepository(library).state() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3 || !process.argv[2]) throw new Error();
    await seedDemo(process.argv[2]); process.stdout.write("Demonstração fictícia criada e validada: 6 competências.\n");
  } catch { process.stderr.write("Não foi possível preparar a demonstração. Use somente um destino novo e isolado.\n"); process.exitCode = 1; }
}
