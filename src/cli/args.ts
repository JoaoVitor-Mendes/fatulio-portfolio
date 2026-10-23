/** Parsing puro dos argumentos da CLI. Nunca aceita senha e nunca ecoa o valor de argumentos nos erros. */

export interface CliOptions {
  pdfPath: string;
  outPath: string | undefined;
  auditOutPath: string | undefined;
  auditSummary: boolean;
  geometryOutPath?: string;
  includeText: boolean;
  parse: boolean;
  diagnose: boolean;
}

export type ParsedArgs =
  | { kind: "run"; options: CliOptions }
  | { kind: "help" }
  | { kind: "error"; message: string };

export const USAGE = [
  "Uso: pnpm poc:itau <caminho.pdf> [--out <arquivo.json>] [--audit-out <arquivo.json>] [--audit-summary] [--include-text] [--parse | --diagnose-itau]",
  "     pnpm poc:itau <caminho.pdf> --geometry-out <arquivo.json>",
  "",
  "  --out <arquivo.json>  grava o relatório JSON (pede confirmação se já existir)",
  "  --include-text        inclui o texto extraído no JSON (dado sensível!)",
  "  --parse               interpreta a fatura (hipótese Itaú sintética); exige --out para gravar o JSON",
  "  --audit-out <arquivo.json>  grava rastreamento local detalhado (sensível); exige --parse",
  "  --audit-summary       exibe contagens agrupadas e indicadores de cobertura; exige --parse",
  "  --diagnose-itau       diagnóstico estrutural do layout (só PASS/FAIL e contagens, sem conteúdo)",
  "  --geometry-out <arquivo.json>  exporta posições/IDs/tipos abstratos; modo exclusivo, sem textos ou valores",
  "  --help                mostra esta ajuda",
  "",
  "A senha do PDF, se necessária, é pedida de forma interativa e nunca por argumento.",
].join("\n");

export function parseArgs(argv: readonly string[]): ParsedArgs {
  let pdfPath: string | undefined;
  let outPath: string | undefined;
  let auditOutPath: string | undefined;
  let auditSummary = false;
  let geometryOutPath: string | undefined;
  let includeText = false;
  let parse = false;
  let diagnose = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--include-text") {
      includeText = true;
    } else if (arg === "--diagnose-itau") {
      diagnose = true;
    } else if (arg === "--audit-summary") {
      auditSummary = true;
    } else if (arg === "--parse") {
      parse = true;
    } else if (arg === "--geometry-out" || arg.startsWith("--geometry-out=")) {
      if (geometryOutPath !== undefined) return { kind: "error", message: "A opção --geometry-out foi informada mais de uma vez." };
      const value = arg === "--geometry-out" ? argv[++i] : arg.slice("--geometry-out=".length);
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { kind: "error", message: "A opção --geometry-out exige um caminho de arquivo." };
      }
      geometryOutPath = value;
    } else if (arg === "--audit-out" || arg.startsWith("--audit-out=")) {
      if (auditOutPath !== undefined) return { kind: "error", message: "A opção --audit-out foi informada mais de uma vez." };
      let value: string | undefined;
      if (arg === "--audit-out") {
        value = argv[++i];
      } else {
        value = arg.slice("--audit-out=".length);
      }
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { kind: "error", message: "A opção --audit-out exige um caminho de arquivo." };
      }
      auditOutPath = value;
    } else if (arg === "--out" || arg.startsWith("--out=")) {
      if (outPath !== undefined) return { kind: "error", message: "A opção --out foi informada mais de uma vez." };
      let value: string | undefined;
      if (arg === "--out") {
        value = argv[++i];
      } else {
        value = arg.slice("--out=".length);
      }
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { kind: "error", message: "A opção --out exige um caminho de arquivo." };
      }
      outPath = value;
    } else if (arg.startsWith("-")) {
      // Não repete o argumento: poderia ser uma tentativa de passar senha.
      return { kind: "error", message: "Opção desconhecida. A senha nunca é aceita por argumento." };
    } else {
      if (pdfPath !== undefined) return { kind: "error", message: "Informe apenas um arquivo PDF." };
      pdfPath = arg;
    }
  }

  if (help) return { kind: "help" };
  if (pdfPath === undefined || pdfPath === "") return { kind: "error", message: "Informe o caminho do arquivo PDF." };
  if (geometryOutPath !== undefined && (outPath !== undefined || auditOutPath !== undefined || auditSummary || includeText || parse || diagnose)) {
    return { kind: "error", message: "--geometry-out é um modo exclusivo; não combine com outras opções de relatório." };
  }
  if (diagnose && (parse || includeText)) {
    return { kind: "error", message: "--diagnose-itau não pode ser combinado com --parse nem --include-text." };
  }
  if ((auditOutPath !== undefined || auditSummary) && (!parse || diagnose)) {
    return { kind: "error", message: "--audit-out e --audit-summary só podem ser combinados com --parse." };
  }
  return { kind: "run", options: { pdfPath, outPath, auditOutPath, auditSummary, includeText, parse, diagnose,
    ...(geometryOutPath !== undefined ? { geometryOutPath } : {}),
  } };
}
