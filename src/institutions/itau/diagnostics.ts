import {
  ClassificationDiagnosticsSchema,
  type ClassificationDiagnostics,
  type ItauParseValue,
} from "./schema.js";

interface ClassificationEntry {
  page: number;
  section: ItauParseValue["transactionMeta"][number]["section"];
  reason: string;
}

/** Agrega somente contagens e códigos constantes; nunca inclui linhas, descrições ou valores. */
export function summarizeClassifications(
  value: Omit<ItauParseValue, "classificationDiagnostics">,
  inputLines: number,
): ClassificationDiagnostics {
  const entries: ClassificationEntry[] = [];
  let purchases = 0;
  let currentInstallments = 0;
  let internationalTransactions = 0;
  let payments = 0;
  let refunds = 0;
  let fees = 0;
  let unknownTransactions = 0;

  value.transactions.forEach((transaction, index) => {
    const meta = value.transactionMeta[index];
    if (!meta) throw new Error("transactionMeta deve estar alinhado a transactions");
    switch (transaction.type) {
      case "PURCHASE":
        purchases += 1;
        if (transaction.installment !== null) currentInstallments += 1;
        break;
      case "PAYMENT": payments += 1; break;
      case "REFUND": refunds += 1; break;
      case "FEE": fees += 1; break;
      case "UNKNOWN": unknownTransactions += 1; break;
      case "ADJUSTMENT": unknownTransactions += 1; break;
    }
    if (meta.section === "INTERNATIONAL") internationalTransactions += 1;
    entries.push({
      page: meta.page,
      section: meta.section,
      reason: transaction.installment !== null && transaction.type === "PURCHASE" ? "PURCHASE_INSTALLMENT" : transaction.type,
    });
  });

  for (const item of value.futureInstallments.items) {
    entries.push({ page: item.provenance.page, section: "FUTURE", reason: "FUTURE_PROJECTION" });
  }
  for (const item of value.pending) entries.push({ page: item.page, section: item.section, reason: item.reason });
  for (const item of value.ignored) entries.push({ page: item.page, section: item.section, reason: item.reason });

  const group = (keyOf: (entry: ClassificationEntry) => string) => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      const key = keyOf(entry);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
  };
  const totalIgnored = value.ignored.length;
  return ClassificationDiagnosticsSchema.parse({
    totals: {
      inputLines,
      purchases, currentInstallments, internationalTransactions, payments, refunds, fees, unknownTransactions,
      futureProjections: value.futureInstallments.items.length,
      pending: value.pending.length,
      ignored: totalIgnored,
      classified: entries.length,
    },
    byPage: group((entry) => `${entry.page}|${entry.reason}`).map(([key, count]) => {
      const [page, reason] = key.split("|");
      return { page: Number(page), reason, count };
    }),
    bySection: group((entry) => `${entry.section}|${entry.reason}`).map(([key, count]) => {
      const [section, reason] = key.split("|");
      return { section, reason, count };
    }),
    byPageSectionReason: group((entry) => `${entry.page}|${entry.section}|${entry.reason}`).map(([key, count]) => {
      const [page, section, reason] = key.split("|");
      return { page: Number(page), section, reason, count };
    }),
  });
}
