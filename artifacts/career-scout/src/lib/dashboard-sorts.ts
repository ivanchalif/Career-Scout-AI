export type DashboardView = "active" | "applied" | "deleted";
export type DashboardSorts = Record<DashboardView, string>;

const validSorts = new Set([
  "recommended", "date-desc", "date-asc", "score-desc", "score-asc",
  "title-asc", "title-desc", "company-asc", "company-desc",
]);

export function readDashboardSorts(
  storage: Pick<Storage, "getItem">,
  userId: string,
): DashboardSorts {
  const defaults = { active: "recommended", applied: "date-desc", deleted: "date-desc" };
  try {
    const legacy = storage.getItem("dashboard-sort");
    const activeFallback = legacy && validSorts.has(legacy) ? legacy : defaults.active;
    return Object.fromEntries(
      (["active", "applied", "deleted"] as const).map(view => {
        const saved = storage.getItem(`dashboard-sort:${userId}:${view}`);
        return [view, saved && validSorts.has(saved) ? saved : view === "active" ? activeFallback : defaults[view]];
      }),
    ) as DashboardSorts;
  } catch {
    return defaults;
  }
}

export function saveDashboardSort(
  storage: Pick<Storage, "setItem">,
  userId: string,
  view: DashboardView,
  value: string,
): void {
  try {
    storage.setItem(`dashboard-sort:${userId}:${view}`, value);
  } catch {
    // Sorting still works in memory when browser storage is unavailable.
  }
}

export function readMinFitScore(storage: Pick<Storage, "getItem">, userId: string): number | undefined {
  try {
    const saved = storage.getItem(`dashboard-min-fit:${userId}`);
    const value = saved ? Number(saved) : NaN;
    return value >= 0 && value <= 100 ? value : undefined;
  } catch {
    return undefined;
  }
}

export function saveMinFitScore(
  storage: Pick<Storage, "setItem" | "removeItem">,
  userId: string,
  value: number | undefined,
): void {
  try {
    if (value == null) storage.removeItem(`dashboard-min-fit:${userId}`);
    else storage.setItem(`dashboard-min-fit:${userId}`, String(value));
  } catch {
    // Filtering still works in memory when browser storage is unavailable.
  }
}
