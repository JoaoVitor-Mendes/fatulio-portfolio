import { createHash } from "node:crypto";
import { buildEncryptedPdf } from "./pdf-crypto.mjs";
import * as data from "./data.mjs";

export { USER_PASSWORD } from "./data.mjs";

export function buildPdf() {
  return buildEncryptedPdf({
    pages: data.buildPageItems(),
    info: {
      Title: "Fatura sintetica itau-like",
      Subject: "synthetic-only; estruturalmente equivalente a hipoteses; nao representa fatura real",
      Keywords: "synthetic-only",
    },
    userPassword: data.USER_PASSWORD,
    ownerPassword: data.OWNER_PASSWORD,
    fileId: data.FILE_ID,
  });
}

export function buildExpected(pdf) {
  return {
    syntheticOnly: true,
    disclaimer: data.DISCLAIMER,
    note: "Referencia escrita a mao em data.mjs; nunca produzida por parser. Layout estruturalmente equivalente a hipoteses; 100% sintetico; nao comprova compatibilidade com faturas reais.",
    institution: "ITAU",
    fixture: "itau-like-invoice.pdf",
    pdfSha256: createHash("sha256").update(pdf).digest("hex"),
    pageCount: 4,
    columns: { LEFT: { x: data.LEFT_X }, RIGHT: { x: data.RIGHT_X } },
    summary: data.summary,
    totalCurrentLaunchesPrintedCents: data.totalCurrentLaunchesPrintedCents,
    payments: { items: data.payments, totalCents: data.paymentsTotalCents, isConsumption: false },
    transactions: data.transactions,
    international: data.international,
    futureInstallments: data.futureInstallments,
    limits: data.limits,
    charges: data.charges,
    pending: data.pending,
    reconciliation: data.reconciliation,
    hypotheses: data.hypotheses,
  };
}