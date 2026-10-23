export type Section =
  | "NONE"
  | "SUMMARY"
  | "PAYMENTS"
  | "PURCHASES"
  | "INTERNATIONAL"
  | "FUTURE"
  | "LIMITS"
  | "CHARGES"
  | "INFORMATION"
  | "SIMULATION";
export type StatementColumn = "LEFT" | "RIGHT";

export interface SectionTransition {
  y: number;
  section: Section;
  column: StatementColumn;
}

export interface SectionActivity {
  y: number;
  section: Section;
  column: StatementColumn;
}

/** Transfere FUTURE para a coluna vizinha somente se nao houver compras abaixo dela. */
export function futureContinuationColumns(
  transitions: readonly SectionTransition[],
  activity: readonly SectionActivity[],
  yTolerance: number,
): Set<StatementColumn> {
  if (transitions.length === 0) return new Set();
  const bottomY = Math.min(...transitions.map((transition) => transition.y));
  const bottomBand = transitions.filter((transition) => bottomY + yTolerance >= transition.y);
  const future = bottomBand.length === 1 && bottomBand[0]?.section === "FUTURE" ? bottomBand[0] : undefined;
  if (!future) return new Set();

  const continuing = new Set<StatementColumn>([future.column]);
  const other = future.column === "LEFT" ? "RIGHT" : "LEFT";
  const hasLaterPurchases = activity.some((item) =>
    item.column === other && item.section === "PURCHASES" && item.y <= future.y + yTolerance);
  if (!hasLaterPurchases) continuing.add(other);
  return continuing;
}
