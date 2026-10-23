// Gerador da fixture SINTETICA. 100% ficticia; NAO representa o layout real do Itau.
// Usa apenas node:crypto (PDF padrao, AES-128, security handler R=4). Nao importa
// nenhum parser: os valores esperados sao definidos AQUI, a mao, nunca extraidos do PDF.
import { createHash } from "node:crypto";
import { createCipheriv } from "node:crypto";

export const USER_PASSWORD = "senha-ficticia-teste";
const OWNER_PASSWORD = "dono-ficticio-teste";
const FILE_ID = Buffer.from("46415455494f2d53594e544845544943", "hex"); // "FATUIO-SYNTHETIC"

/** Dados de referencia escritos a mao. Tudo ficticio. */
export const DISCLAIMER =
  "FIXTURE SINTETICA (synthetic-only) - DADOS FICTICIOS - LAYOUT NAO REPRESENTA O ITAU REAL";

export const transactions = [
  { card: "1111", date: "05/01", description: "LOJA ALFA FICTICIA", amountCents: 12345, type: "PURCHASE", installment: null },
  { card: "1111", date: "12/01", description: "MERCADO BETA FICTICIO", amountCents: 5000, type: "PURCHASE", installment: { number: 3, total: 10 } },
  { card: "1111", date: "15/01", description: "ESTORNO LOJA ALFA", amountCents: -2000, type: "REFUND", installment: null },
  { card: "1111", date: "20/01", description: "PAGAMENTO EFETUADO", amountCents: -50000, type: "PAYMENT", installment: null },
  { card: "2222", date: "07/01", description: "POSTO GAMA FICTICIO", amountCents: 9990, type: "PURCHASE", installment: null },
  { card: "2222", date: "09/01", description: "CAFE DELTA FICTICIO", amountCents: 1, type: "PURCHASE", installment: null },
  { card: null, date: "10/01", description: "COMPRA SEM CARTAO IDENTIFICADO", amountCents: 4550, type: "PURCHASE", installment: null },
];

const brl = (c) => {
  const s = c < 0 ? "-" : "";
  const a = Math.abs(c);
  const int = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${s}${int},${String(a % 100).padStart(2, "0")}`;
};

const sum = (f) => transactions.filter(f).reduce((s, t) => s + t.amountCents, 0);
export const summary = {
  purchasesCents: sum((t) => t.type === "PURCHASE"),
  refundsCents: sum((t) => t.type === "REFUND"),
  paymentsCents: sum((t) => t.type === "PAYMENT"),
};
summary.totalCents = summary.purchasesCents + summary.refundsCents; // pagamentos nao entram (nao sao consumo)

function lines() {
  const out = [DISCLAIMER, "FATURA SINTETICA - TITULAR FICTICIO - SEM DADOS REAIS", ""];
  const sections = [
    ["1111", "CARTAO FINAL 1111"],
    ["2222", "CARTAO FINAL 2222"],
    [null, "LANCAMENTOS SEM CARTAO IDENTIFICADO"],
  ];
  for (const [card, header] of sections) {
    out.push(header);
    for (const t of transactions.filter((x) => x.card === card)) {
      const inst = t.installment ? ` PARC ${String(t.installment.number).padStart(2, "0")}/${String(t.installment.total).padStart(2, "0")}` : "";
      out.push(`${t.date} ${t.description}${inst} ${brl(t.amountCents)}`);
    }
    out.push("");
  }
  out.push("RESUMO");
  out.push(`TOTAL DE COMPRAS ${brl(summary.purchasesCents)}`);
  out.push(`TOTAL DE ESTORNOS ${brl(summary.refundsCents)}`);
  out.push(`PAGAMENTOS (NAO CONSUMO) ${brl(summary.paymentsCents)}`);
  out.push(`TOTAL DA FATURA ${brl(summary.totalCents)}`);
  return out;
}

// ---- PDF com criptografia padrao (AES-128, V4/R4) ----
const PAD = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
const md5 = (...b) => createHash("md5").update(Buffer.concat(b)).digest();
const pad32 = (pw) => Buffer.concat([Buffer.from(pw, "latin1"), PAD]).subarray(0, 32);
function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  let a = 0, b = 0;
  for (let n = 0; n < data.length; n++) {
    a = (a + 1) & 255;
    b = (b + s[a]) & 255;
    [s[a], s[b]] = [s[b], s[a]];
    out[n] = data[n] ^ s[(s[a] + s[b]) & 255];
  }
  return out;
}
const rc4x = (key, data) => {
  let r = rc4(key, data);
  for (let i = 1; i <= 19; i++) r = rc4(Buffer.from(key.map((k) => k ^ i)), r);
  return r;
};

function cryptoSetup() {
  let h = md5(pad32(OWNER_PASSWORD));
  for (let i = 0; i < 50; i++) h = md5(h);
  const O = rc4x(h.subarray(0, 16), pad32(USER_PASSWORD));
  const P = Buffer.alloc(4);
  P.writeInt32LE(-4);
  let k = md5(pad32(USER_PASSWORD), O, P, FILE_ID);
  for (let i = 0; i < 50; i++) k = md5(k.subarray(0, 16));
  const key = k.subarray(0, 16);
  const U = Buffer.concat([rc4x(key, md5(PAD, FILE_ID)), Buffer.alloc(16)]);
  return { O, U, P: -4, key };
}

function encrypt(key, num, data) {
  const ok = md5(key, Buffer.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, 0, 0]), Buffer.from("sAlT")).subarray(0, 16);
  // IV deterministico (apenas fixture): build reprodutivel byte a byte.
  const iv = createHash("sha256").update(`iv:${num}`).digest().subarray(0, 16);
  const c = createCipheriv("aes-128-cbc", ok, iv);
  return Buffer.concat([iv, c.update(data), c.final()]);
}

const hex = (b) => `<${b.toString("hex")}>`;

export function buildPdf() {
  const { O, U, P, key } = cryptoSetup();
  const text = lines();
  let content = "BT\n/F1 10 Tf\n12 TL\n40 800 Td\n";
  for (const l of text) content += `(${l.replace(/[\\()]/g, "\\$&")}) Tj T*\n`;
  content += "ET";
  const infoObj = "<< /Title " + hex(encrypt(key, 6, Buffer.from("Fatura sintetica", "latin1"))) +
    " /Subject " + hex(encrypt(key, 6, Buffer.from("synthetic-only; layout nao representa o Itau real", "latin1"))) +
    " /Keywords " + hex(encrypt(key, 6, Buffer.from("synthetic-only", "latin1"))) + " >>";
  const stream = encrypt(key, 4, Buffer.from(content, "latin1"));
  const objs = [
    [1, Buffer.from("<< /Type /Catalog /Pages 2 0 R >>")],
    [2, Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>")],
    [3, Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>")],
    [4, Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from("\nendstream")])],
    [5, Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")],
    [6, Buffer.from(infoObj)],
    [7, Buffer.from(`<< /Filter /Standard /V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF /O ${hex(O)} /U ${hex(U)} /P ${P} >>`)],
  ];
  const parts = [Buffer.from("%PDF-1.6\n")];
  const offsets = [];
  let pos = parts[0].length;
  for (const [n, body] of objs) {
    offsets[n] = pos;
    const b = Buffer.concat([Buffer.from(`${n} 0 obj\n`), body, Buffer.from("\nendobj\n")]);
    parts.push(b);
    pos += b.length;
  }
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= objs.length; n++) xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R /Encrypt 7 0 R /ID [${hex(FILE_ID)} ${hex(FILE_ID)}] >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}

export function buildExpected(pdf) {
  return {
    syntheticOnly: true,
    disclaimer: DISCLAIMER,
    note: "Valores escritos a mao no gerador (generate.mjs); nunca produzidos por parser. O layout NAO representa o Itau real.",
    institution: "ITAU",
    fixture: "synthetic-invoice.pdf",
    pdfSha256: createHash("sha256").update(pdf).digest("hex"),
    transactions: transactions.map((t) => ({ ...t, cardLastFour: t.card, card: undefined })).map(({ card: _c, ...r }) => r),
    summary,
  };
}