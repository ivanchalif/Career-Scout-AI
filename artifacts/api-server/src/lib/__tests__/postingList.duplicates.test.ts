import { beforeEach, describe, expect, it, vi } from "vitest";
import { historicalDuplicateMatches } from "../duplicateVisibility";

const state = vi.hoisted(() => ({ postings: [] as any[], candidates: [] as any[], exceptions: new Set<string>() }));
vi.mock("../onlineDiscovery", () => ({ rankCandidate: vi.fn(), buildDiscoveryCriteria: vi.fn() }));
vi.mock("../jobLinkHealth", () => ({
  scheduleJobLinkChecks: vi.fn(), isConfirmedClosedAvailability: () => false,
}));
vi.mock("../dedup", () => ({
  loadHistoricalDuplicateMatches: async () => historicalDuplicateMatches(state.postings, state.exceptions),
}));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return { ...actual, db: {
    select: (projection: any) => {
      let table: any;
      const builder = {
        from: (value: any) => { table = value; return builder; },
        leftJoin: () => builder,
        where: () => builder,
        orderBy: async () => state.candidates,
        then: (resolve: (rows: any[]) => unknown, reject: (err: unknown) => unknown) => {
          const rows = table === actual.userProfilesTable || table === actual.onlineDiscoverySourcesTable ? []
            : projection?.posting ? state.candidates.map(posting => ({ posting, report: null, feedback: null, scoring: null }))
            : projection?.company && !projection?.id ? state.postings
              .filter(p => p.deletedAt && (p.dismissalReason === "fake_job" || p.dismissalReason === "workday"))
              .map(p => ({ company: p.company, kind: p.dismissalReason })) : [];
          return Promise.resolve(rows).then(resolve, reject);
        },
      };
      return builder;
    },
    update: vi.fn(() => { throw new Error("Read-only duplicate filtering must not mutate history"); }),
  } };
});
import { getPostingPage, listPostingPage } from "../postingList";

const posting = (id: number, overrides = {}) => ({
  id, title: "Product Manager", company: "Example", link: "https://jobright.ai/jobs/info/abc",
  appliedAt: null, deletedAt: null, closedAt: null, source: "manual", ...overrides,
});
beforeEach(() => {
  state.postings = [posting(1), posting(2, { appliedAt: new Date() }), posting(3, { title: "Different Product Manager", link: null })];
  state.candidates = [state.postings[0], state.postings[2]];
  state.exceptions = new Set();
});

it("filters other roles at a Fake Job company, including future imports, and releases them after Undo", async () => {
  state.postings = [
    posting(1, { deletedAt: new Date(), dismissalReason: "fake_job", title: "Fake role" }),
    posting(2, { title: "Completely different role", link: "https://example.com/jobs/other" }),
    posting(3, { company: "Another company", link: "https://elsewhere.test/jobs/3" }),
  ];
  state.candidates = state.postings.slice(1);
  expect((await getPostingPage("owner", { applied: false })).items.map(item => item.posting.id)).toEqual([3]);
  const filtered = await getPostingPage("owner", { hidden: true });
  expect(filtered.total).toBe(1);
  expect(filtered.items[0]?.filterReason).toMatchObject({ byCompany: true });
  expect(filtered.items[0]?.filterReason?.companyReason).toContain("Fake Job");
  state.postings[0].deletedAt = null;
  state.postings[0].dismissalReason = null;
  expect((await getPostingPage("owner", { applied: false })).total).toBe(2);
});
it("filters other roles at a Workday-dismissed company and releases them after Undo", async () => {
  state.postings = [
    posting(1, { deletedAt: new Date(), dismissalReason: "workday", title: "Workday role" }),
    posting(2, { title: "Another role at same company", link: "https://example.com/jobs/other" }),
    posting(3, { company: "Another company", link: "https://elsewhere.test/jobs/3" }),
  ];
  state.candidates = state.postings.slice(1);
  expect((await getPostingPage("owner", { applied: false })).items.map(item => item.posting.id)).toEqual([3]);
  const filtered = await getPostingPage("owner", { hidden: true });
  expect(filtered.total).toBe(1);
  expect(filtered.items[0]?.filterReason).toMatchObject({ byCompany: true });
  expect(filtered.items[0]?.filterReason?.companyReason).toContain("Workday");
  state.postings[0].deletedAt = null;
  state.postings[0].dismissalReason = null;
  expect((await getPostingPage("owner", { applied: false })).total).toBe(2);
});
describe("paginated dashboard duplicate filtering", () => {
  it("filters Workday redirect destinations, not just the saved aggregator link", async () => {
    state.postings = [posting(1, {
      link: "https://example.com/job/1",
      jobIdentity: { finalUrl: "https://company.myworkdayjobs.com/jobs/123" },
    })];
    state.candidates = state.postings;
    expect((await getPostingPage("owner", { applied: false })).total).toBe(0);
    const filtered = await getPostingPage("owner", { hidden: true });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].filterReason?.byAts).toBe(true);
  });
  it("keeps the surviving copy in Active and not Filtered after duplicate dismissal", async () => {
    state.postings = [posting(1), posting(2, { deletedAt: new Date(), dismissalReason: "duplicate" })];
    state.candidates = [state.postings[0]];
    const active = await getPostingPage("owner", { applied: false });
    expect(active.total).toBe(1);
    expect(active.items.map(item => item.posting.id)).toEqual([1]);
    expect((await getPostingPage("owner", { hidden: true })).total).toBe(0);
  });
  it("keeps both active exact copies in dashboard totals and out of Filtered", async () => {
    state.postings = [posting(1, { link: null }), posting(2, { link: null })];
    state.candidates = state.postings;
    const active = await getPostingPage("owner", { applied: false });
    expect(active.total).toBe(2);
    expect(active.items.map(item => item.posting.id)).toEqual([1, 2]);
    const filtered = await getPostingPage("owner", { hidden: true });
    expect(filtered.total).toBe(0);
    state.exceptions.add("1:2");
    expect((await getPostingPage("owner", { applied: false })).total).toBe(2);
    expect((await getPostingPage("owner", { hidden: true })).total).toBe(0);
  });
  it("returns an accurate total after filters and before page slicing", async () => {
    state.exceptions.add("1:2");
    const result = await getPostingPage("owner", { applied: false, limit: 1, offset: 1 });
    expect(result.total).toBe(2);
    expect(result.items.map(item => item.posting.id)).toEqual([3]);
  });
  it("retains the filtered total when the requested page is empty", async () => {
    const result = await getPostingPage("owner", { applied: false, limit: 25, offset: 25 });
    expect(result).toEqual({ total: 1, items: [] });
  });
  it("removes confirmed historical copies before pagination", async () => {
    const result = await listPostingPage("owner", { applied: false, limit: 1, offset: 0 });
    expect(result.map(item => item.posting.id)).toEqual([3]);
  });
  it("makes copies recoverable in Filtered with their historical anchor", async () => {
    const result = await listPostingPage("owner", { hidden: true });
    expect(result.map(item => item.posting.id)).toEqual([1]);
    expect(result[0].filterReason).toMatchObject({
      byDuplicate: true, duplicateMatches: [{ id: 2, title: "Product Manager", company: "Example", status: "applied" }],
    });
  });
  it("restores Active visibility immediately after a pair-specific exception", async () => {
    state.exceptions.add("1:2");
    expect((await listPostingPage("owner", { applied: false })).map(item => item.posting.id)).toEqual([1, 3]);
    expect(await listPostingPage("owner", { hidden: true })).toEqual([]);
  });
  it("does not suppress applied or archived history", async () => {
    state.candidates = [state.postings[1]];
    expect((await listPostingPage("owner", { applied: true })).map(item => item.posting.id)).toEqual([2]);
    state.candidates = [posting(4, { deletedAt: new Date() })];
    expect((await listPostingPage("owner", { archived: true })).map(item => item.posting.id)).toEqual([4]);
  });
});
