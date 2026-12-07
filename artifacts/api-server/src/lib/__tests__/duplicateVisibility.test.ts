import { describe, expect, it } from "vitest";
import { historicalDuplicateMatches, type HistoricalPosting } from "../duplicateVisibility";
import { pairKey } from "../duplicatePolicy";

const posting = (id: number, overrides: Partial<HistoricalPosting> = {}): HistoricalPosting => ({
  id, title: "Product Manager", company: "Example",
  link: "https://jobright.ai/jobs/info/abc", appliedAt: null, deletedAt: null, closedAt: null, ...overrides,
});

describe("read-only duplicate visibility", () => {
  it("hides a previously dismissed same-URL copy even when refreshed descriptions differ", () => {
    const rows = [
      posting(1, { fullDescription: "Lead cloud product strategy and platform engineering. ".repeat(10) }),
      posting(2, { deletedAt: new Date(), fullDescription: "Drive commercial execution and field enablement. ".repeat(10) }),
    ];
    const before = structuredClone(rows);
    expect(historicalDuplicateMatches(rows, new Set()).get(1)?.map(p => p.id)).toEqual([2]);
    expect(historicalDuplicateMatches(rows, new Set(["1:2"])).size).toBe(0);
    rows[1].deletedAt = null;
    expect(historicalDuplicateMatches(rows, new Set()).size).toBe(0);
    rows[1].deletedAt = before[1].deletedAt;
    expect(rows).toEqual(before);
  });
  it.each([
    { deletedBy: "user", dismissalReason: "duplicate" },
    { deletedBy: "duplicate" },
  ])("keeps the retained active copy visible after discarding an extra copy: %s", (reason) => {
    const rows = [posting(1), posting(2, { deletedAt: new Date(), ...reason })];
    expect(historicalDuplicateMatches(rows, new Set()).size).toBe(0);
  });
  it("still hides copies when a separate applied or rejected anchor exists", () => {
    const rows = [
      posting(1),
      posting(2, { deletedAt: new Date(), dismissalReason: "duplicate" }),
      posting(3, { appliedAt: new Date() }),
    ];
    expect(historicalDuplicateMatches(rows, new Set()).get(1)?.map(p => p.id)).toEqual([3]);
  });
  it.each(["appliedAt", "deletedAt"] as const)("hides copies of %s history immediately without mutating either record", (field) => {
    const rows = [posting(1), posting(2, { [field]: new Date() })];
    const before = structuredClone(rows);
    expect(historicalDuplicateMatches(rows, new Set()).get(1)?.map(p => p.id)).toEqual([2]);
    expect(rows).toEqual(before);
  });
  it("keeps applied and deleted records accessible, even when they share identity", () => {
    const rows = [posting(1, { appliedAt: new Date() }), posting(2, { deletedAt: new Date() })];
    expect(historicalDuplicateMatches(rows, new Set()).size).toBe(0);
  });
  it("leaves both exact active copies visible, even when they share a listing URL", () => {
    const rows = [posting(1), posting(2)];
    expect(historicalDuplicateMatches(rows.reverse(), new Set()).size).toBe(0);
    expect(historicalDuplicateMatches(rows, new Set(["1:2"])).size).toBe(0);
  });
  it("requires an exception for every actual historical match, never a global exemption", () => {
    const rows = [posting(1), posting(2, { deletedAt: new Date() }), posting(3, { appliedAt: new Date() })];
    expect(historicalDuplicateMatches(rows, new Set([pairKey(1, 2)])).get(1)?.map(p => p.id)).toEqual([3]);
    expect(historicalDuplicateMatches(rows, new Set([pairKey(1, 2), pairKey(1, 3)])).size).toBe(0);
  });
  it("hides exact title/company copies regardless of links, but preserves actual discrepancies", () => {
    for (const link of [null, "https://example.com/careers", "https://jobright.ai/jobs/info/different"]) {
      const result = historicalDuplicateMatches([posting(1, { link }), posting(2, { deletedAt: new Date() })], new Set());
      expect(result.has(1)).toBe(link !== "https://jobright.ai/jobs/info/different");
    }
  });
  it("never changes or hides active copies when there is no applied/dismissed anchor", () => {
    const rows = [posting(1, { link: null }), posting(2, { link: null }), posting(3, { title: "Senior Product Manager", link: null })];
    const before = structuredClone(rows);
    const matches = historicalDuplicateMatches(rows, new Set());
    expect([...matches.keys()]).toEqual([]);
    expect(rows).toEqual(before);
  });
  it.each(["appliedAt", "deletedAt"] as const)("undoing %s restores both copies to visibility", (field) => {
    const rows = [posting(1), posting(2, { [field]: new Date() })];
    expect(historicalDuplicateMatches(rows, new Set()).has(1)).toBe(true);
    rows[1][field] = null;
    expect(historicalDuplicateMatches(rows, new Set()).size).toBe(0);
  });
  it("does not use a closed-only record as an applied/dismissed anchor", () => {
    expect(historicalDuplicateMatches([posting(1), posting(2, { closedAt: new Date() })], new Set()).size).toBe(0);
  });
});
