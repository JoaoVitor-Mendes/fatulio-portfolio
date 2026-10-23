import { z } from "zod";
import type { StoredInvoice } from "../local/library.js";
import { LocalError } from "../local/errors.js";
import { assignmentKey, categoryIdSchema, invoiceIdSchema, type CategoryState } from "../categories/schema.js";

export const dashboardFiltersSchema = z.strictObject({
  invoiceIds: z.array(invoiceIdSchema).max(100).refine(ids => new Set(ids).size === ids.length).optional(),
  competence: z.string().regex(/^(\d{4}-(0[1-9]|1[0-2])|UNKNOWN)$/).optional(),
  categoryId: z.union([categoryIdSchema, z.literal("UNCATEGORIZED")]).optional(),
});
export interface DashboardPurchase {
  invoiceId: string; sourceId: string; description: string | null; date: string | null;
  competence: string; amountCents: number; categoryId: string | null; categoryName: string;
}
function cents(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < 0n) throw new LocalError("TOTAL_LIMIT_EXCEEDED");
  return Number(value);
}
/** Consulta pura, ADR-005: só PURCHASE; filtros e agregados partilham a mesma lista. */
export function buildDashboard(invoices: StoredInvoice[], categoryState: CategoryState, input: unknown, unavailableCount = 0) {
  const parsed = dashboardFiltersSchema.safeParse(input);
  if (!parsed.success || new Set(invoices.map(invoice => invoice.id)).size !== invoices.length) throw new LocalError("INVALID_INPUT");
  const filters = parsed.data;
  const categories = new Map(categoryState.categories.map(category => [category.id, category]));
  if (filters.categoryId && filters.categoryId !== "UNCATEGORIZED" && !categories.has(filters.categoryId)) throw new LocalError("INVALID_INPUT");
  const allowed = filters.invoiceIds === undefined ? null : new Set(filters.invoiceIds);
  if (allowed && [...allowed].some(id => !invoices.some(invoice => invoice.id === id))) throw new LocalError("NOT_FOUND");
  const selected = invoices.filter(invoice => !allowed || allowed.has(invoice.id));
  const scope = selected.filter(invoice => {
    const competence = invoice.report.financial?.summary.dueDate?.iso?.slice(0, 7) ?? "UNKNOWN";
    return !filters.competence || filters.competence === competence;
  });
  const purchases: DashboardPurchase[] = [];
  const dates = new Map<string, number>();
  let missingCompetenceCount = 0;
  let partial = unavailableCount > 0;
  let metadataReviewRequired = false;
  let pendingCount = 0;
  for (const invoice of scope) {
    const f = invoice.report.financial;
    if (!f) throw new LocalError("CORRUPT_RECORD");
    const dueDate = f.summary.dueDate?.iso;
    const competence = dueDate?.slice(0, 7) ?? "UNKNOWN";
    if (!dueDate) missingCompetenceCount++;
    else dates.set(dueDate, (dates.get(dueDate) ?? 0) + 1);
    if (f.completeness !== "COMPLETE") partial = true;
    pendingCount += f.pending.length;
    metadataReviewRequired ||= f.metadataReviewRequired ?? false;
    for (let index = 0; index < f.transactions.length; index++) {
      const transaction = f.transactions[index]!;
      if (transaction.type !== "PURCHASE") continue;
      const sourceId = f.transactionMeta[index]?.sourceId;
      if (!sourceId || !Number.isSafeInteger(transaction.amountCents) || transaction.amountCents <= 0) throw new LocalError("CORRUPT_RECORD");
      const categoryId = categoryState.assignments[assignmentKey(invoice.id, sourceId)] ?? null;
      const category = categoryId === null ? undefined : categories.get(categoryId);
      if (categoryId !== null && !category) throw new LocalError("CORRUPT_RECORD");
      if (filters.categoryId && filters.categoryId !== (categoryId ?? "UNCATEGORIZED")) continue;
      purchases.push({ invoiceId: invoice.id, sourceId, description: transaction.description, date: transaction.date,
        competence, amountCents: transaction.amountCents, categoryId, categoryName: category?.name ?? "Sem categoria" });
    }
  }
  const categoryTotals = new Map<string, { id: string | null; name: string; archived: boolean; count: number; sum: bigint }>();
  const monthTotals = new Map<string, { competence: string; count: number; sum: bigint }>();
  let total = 0n;
  let uncategorized = 0n;
  let uncategorizedCount = 0;
  for (const purchase of purchases) {
    const value = BigInt(purchase.amountCents);
    total += value;
    const key = purchase.categoryId ?? "UNCATEGORIZED";
    const group = categoryTotals.get(key) ?? { id: purchase.categoryId, name: purchase.categoryName, archived: categories.get(key)?.archived ?? false, count: 0, sum: 0n };
    group.sum += value; group.count++; categoryTotals.set(key, group);
    const month = monthTotals.get(purchase.competence) ?? { competence: purchase.competence, count: 0, sum: 0n };
    month.sum += value; month.count++; monthTotals.set(purchase.competence, month);
    if (purchase.categoryId === null) { uncategorized += value; uncategorizedCount++; }
  }
  const totalCents = cents(total);
  return {
    filters,
    scope: { invoiceCount: scope.length, unavailableCount, partial, metadataReviewRequired, missingCompetenceCount, pendingCount,
      overlappingDueDates: [...dates].filter(([, count]) => count > 1).map(([date]) => date) },
    totals: { purchaseCents: totalCents, purchaseCount: purchases.length, uncategorizedCents: cents(uncategorized), uncategorizedCount },
    categories: [...categoryTotals.values()].map(group => ({ id: group.id, name: group.name, archived: group.archived,
      count: group.count, amountCents: cents(group.sum), shareBasisPoints: total === 0n ? 0 : Number((group.sum * 10_000n + total / 2n) / total) }))
      .sort((a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name)),
    months: [...monthTotals.values()].map(month => ({ competence: month.competence, count: month.count, amountCents: cents(month.sum) }))
      .sort((a, b) => a.competence.localeCompare(b.competence)),
    purchases,
  };
}
