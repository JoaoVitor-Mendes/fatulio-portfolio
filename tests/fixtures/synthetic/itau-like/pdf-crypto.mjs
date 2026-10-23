// Montagem de PDF multipagina com criptografia padrao (AES-128, V4/R4) usando apenas node:crypto.
// Logica copiada de ../build.mjs (nao editado). Somente para fixtures SINTETICAS. Sem parser, sem rede.
import { createCipheriv, createHash } from "node:crypto";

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
  let a = 0;
  let b = 0;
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

function cryptoSetup(userPassword, ownerPassword, fileId) {
  let h = md5(pad32(ownerPassword));
  for (let i = 0; i < 50; i++) h = md5(h);
  const O = rc4x(h.subarray(0, 16), pad32(userPassword));
  const P = Buffer.alloc(4);
  P.writeInt32LE(-4);
  let k = md5(pad32(userPassword), O, P, fileId);
  for (let i = 0; i < 50; i++) k = md5(k.subarray(0, 16));
  const key = k.subarray(0, 16);
  const U = Buffer.concat([rc4x(key, md5(PAD, fileId)), Buffer.alloc(16)]);
  return { O, U, P: -4, key };
}

function encrypt(key, num, data) {
  const ok = md5(key, Buffer.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, 0, 0]), Buffer.from("sAlT")).subarray(0, 16);
  // IV deterministico (apenas fixture): build reprodutivel byte a byte.
  const iv = createHash("sha256").update(`iv-itau-like:${num}`).digest().subarray(0, 16);
  const c = createCipheriv("aes-128-cbc", ok, iv);
  return Buffer.concat([iv, c.update(data), c.final()]);
}

const hex = (b) => `<${b.toString("hex")}>`;
const esc = (s) => s.replace(/[\\()]/g, "\\$&");

/**
 * pages: Array<Array<{ x:number, y:number, text:string, size?:number }>> (texto em Latin-1).
 * Itens sao escritos na ordem informada (ordem do content stream).
 */
export function buildEncryptedPdf({ pages, info, userPassword, ownerPassword, fileId }) {
  const { O, U, P, key } = cryptoSetup(userPassword, ownerPassword, fileId);
  const infoObj =
    "<< " +
    Object.entries(info)
      .map(([k, v]) => `/${k} ${hex(encrypt(key, 4, Buffer.from(v, "latin1")))}`)
      .join(" ") +
    " >>";
  const pageObjNum = (i) => 6 + 2 * i;
  const objs = [
    [1, Buffer.from("<< /Type /Catalog /Pages 2 0 R >>")],
    [2, Buffer.from(`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObjNum(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`)],
    [3, Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")],
    [4, Buffer.from(infoObj)],
    [5, Buffer.from(`<< /Filter /Standard /V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF /O ${hex(O)} /U ${hex(U)} /P ${P} >>`)],
  ];
  pages.forEach((items, i) => {
    const content = items
      .map((it) => `BT /F1 ${it.size ?? 9} Tf ${it.x} ${it.y} Td (${esc(it.text)}) Tj ET`)
      .join("\n");
    const stream = encrypt(key, pageObjNum(i) + 1, Buffer.from(content, "latin1"));
    objs.push([pageObjNum(i), Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageObjNum(i) + 1} 0 R >>`)]);
    objs.push([pageObjNum(i) + 1, Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from("\nendstream")])]);
  });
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
  xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 4 0 R /Encrypt 5 0 R /ID [${hex(fileId)} ${hex(fileId)}] >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}