import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  progress: null as any,
  profile: {} as any,
  page: vi.fn(),
  search: vi.fn(),
  listing: vi.fn(),
  dedup: vi.fn(),
  writes: [] as Array<{ table: string; value: any }>,
}));
vi.mock("@workspace/db", () => {
  const table = (name: string) => ({ name, userId: {}, createdAt: {}, id: {}, link: {}, canonicalUrl: {}, jobPostingId: {}, kind: {}, appliedAt: {}, deletedAt: {}, deletedBy: {} });
  const profiles = table("profiles"), sources = table("sources"), progress = table("progress");
  const postings = table("postings"), postingSources = table("postingSources"), feedback = table("feedback");
  return {
    userProfilesTable: profiles, onlineDiscoverySourcesTable: sources,
    onlineDiscoveryProgressTable: progress, jobPostingsTable: postings, jobPostingSourcesTable: postingSources,
    jobPostingFeedbackTable: feedback,
    db: {
      select: () => ({
        from: (t: any) => ({
          where: () => {
            if (t === sources) return { orderBy: async () => [{
              id: 1, provider: "brave-linkedin", kind: "builtin", name: "LinkedIn",
              url: "https://www.google.com/search?q=jobs", isSuppressed: false,
            }] };
            if (t === profiles) return Promise.resolve([{ ...state.profile, initialized: true }]);
            if (t === progress) return Promise.resolve(state.progress ? [{ state: structuredClone(state.progress) }] : []);
            if (t === postings) return Promise.resolve([{ id: 42, link: "https://example.com/jobs/saved" }]);
            return Promise.resolve([]);
          },
        }),
      }),
      insert: (t: any) => ({
        values: (value: any) => ({
          onConflictDoUpdate: async () => {
            if (t === progress) state.progress = structuredClone(value.state);
          },
        }),
      }),
      update: () => ({
        set: (values: any) => ({
          where: () => ({
            returning: async () => {
              Object.assign(state.profile, values);
              return [state.profile];
            },
          }),
        }),
      }),
      transaction: async (callback: any) => callback({
        insert: (t: any) => ({
          values: (value: any) => ({
            returning: async () => {
              state.writes.push({ table: t.name, value });
              return [{ ...value, id: 100 }];
            },
            onConflictDoNothing: () => ({ returning: async () => {
              state.writes.push({ table: t.name, value });
              return [{ id: 101 }];
            } }),
          }),
        }),
      }),
    },
  };
});
vi.mock("../sources/googleSearch", () => ({
  fetchGoogleSearchResults: (...args: any[]) => state.search(...args),
  isGoogleSearchUrl: () => true,
}));
vi.mock("../pageScraper", () => ({ fetchJobPageContent: (...args: any[]) => state.page(...args) }));
vi.mock("../sources/customFeed", () => ({
  fetchCustomFeed: (...args: any[]) => state.listing(...args),
}));
vi.mock("../jobIdentitySources", () => ({ saveJobIdentitySource: vi.fn() }));
vi.mock("../responseHistory", () => ({ loadResponseHistory: async () => [] }));
vi.mock("../scoringService", () => ({ scorePostingBackground: vi.fn() }));
vi.mock("../dedup", async importOriginal => ({
  ...await importOriginal<typeof import("../dedup")>(),
  isFuzzyDuplicate: (...args: any[]) => state.dedup(...args),
}));

import { runOnlineDiscovery } from "../onlineDiscovery";
import { saveJobIdentitySource } from "../jobIdentitySources";
import { compareJobs } from "../duplicatePolicy";
import { extractJobIdentity } from "../jobIdentity";
import { readFileSync } from "node:fs";

function candidate(id: string) {
  return {
    provider: "brave:1", sourceJobId: id, url: `https://example.com/jobs/${id}`,
    title: "Product Manager", company: "Example", description: "Roadmaps in Toronto, Canada",
    location: "Toronto, Canada", remote: false, tags: [], postedAt: null,
  };
}

describe("persisted discovery progress and accounting", () => {
  beforeEach(() => {
    state.writes = [];
    state.dedup.mockReset().mockResolvedValue({ isDuplicate: false });
    vi.mocked(saveJobIdentitySource).mockReset();
    state.progress = null;
    state.profile = {
      onlineDiscoverySourcesInitialized: true,
      experienceHistory: [{ title: "Product Manager" }], skills: [],
      locationPreferences: [], remotePreferences: [],
      titleExcludeKeywords: ["Manager"], onlineDiscoveryMinMatchScore: 12,
      onlineDiscoveryFreshnessWindow: "past_month",
    };
    state.search.mockReset().mockResolvedValue([candidate("saved"), candidate("new")]);
    state.listing.mockReset().mockResolvedValue([]);
    state.page.mockReset().mockResolvedValue({
      finalUrl: candidate("new").url,
      content: "Product Manager at Example in Toronto, Canada",
      metadata: { title: "Product Manager", company: "Example", location: "Toronto, Canada", fieldEvidence: {} },
      availability: { status: "open", checkedAt: new Date(), reason: "test", confidence: 1, evidence: [] },
    });
  });

  it("does not report expansion-budget deferrals as source failures and rotates boards between searches", async () => {
    state.search.mockResolvedValue(["a", "b", "c", "d", "e", "f", "g"].map(company => ({
      ...candidate(company), url: `https://jobs.lever.co/${company}`,
    })));
    const first = await runOnlineDiscovery("isolated-user");
    expect(first.lastError).toBeNull();
    expect(first.report?.sourceFailures).toBe(0);
    expect(state.listing.mock.calls.map(([url]) => url)).toEqual([
      "https://jobs.lever.co/a", "https://jobs.lever.co/b", "https://jobs.lever.co/c",
    ]);
    state.listing.mockClear();
    const second = await runOnlineDiscovery("isolated-user");
    expect(second.lastError).toBeNull();
    expect(second.report?.sourceFailures).toBe(0);
    expect(state.listing.mock.calls.map(([url]) => url)).toEqual([
      "https://jobs.lever.co/d", "https://jobs.lever.co/e", "https://jobs.lever.co/f",
    ]);
  });

  it("counts saved jobs, repeats, and real exclusions separately, then skips recently rejected pages", async () => {
    const first = await runOnlineDiscovery("isolated-user");
    expect(first.report).toMatchObject({
      retrieved: 4, alreadySaved: 1, repeated: 2, excluded: 1,
      recentlyChecked: 0, imported: 0, pageChecks: 1, deferred: 0,
    });
    expect(state.progress.sourceRuns["1"].at(-1).addedPostingIds).toEqual([]);
    expect(state.page).toHaveBeenCalledTimes(1);
    expect(state.progress.cursors["1"].run).toBe(1);
    expect(state.progress.lastReport).toEqual(first.report);
    const second = await runOnlineDiscovery("isolated-user");
    expect(second.report).toMatchObject({
      retrieved: 4, alreadySaved: 1, repeated: 2, excluded: 0,
      recentlyChecked: 1, pageChecks: 0,
    });
    expect(state.page).toHaveBeenCalledTimes(1);
    expect(state.progress.cursors["1"].run).toBe(2);
    expect(state.search.mock.calls[2][2].offset).toBe(1);
    const r = second.report!;
    expect(r.retrieved).toBe(r.alreadySaved + r.repeated + r.excluded + r.recentlyChecked + r.imported + r.deferred);
  });

  it("reconsiders a rejection immediately after preferences change", async () => {
    await runOnlineDiscovery("isolated-user");
    state.profile.onlineDiscoveryMinMatchScore = 90;
    const second = await runOnlineDiscovery("isolated-user");
    expect(second.report?.recentlyChecked).toBe(0);
    expect(state.page).toHaveBeenCalledTimes(2);
  });

  it("does not cache a network failure as an exclusion", async () => {
    state.page.mockResolvedValue(null);
    await runOnlineDiscovery("isolated-user");
    expect(Object.keys(state.progress.rejected)).toHaveLength(0);
    await runOnlineDiscovery("isolated-user");
    expect(state.page).toHaveBeenCalledTimes(2);
  });

  it("imports a genuinely new match while preserving duplicate protection", async () => {
    state.profile.titleExcludeKeywords = [];
    state.profile.companyFilterSettings = { mode: "off", companies: [], bayAreaNonRemoteOnly: false };
    const result = await runOnlineDiscovery("isolated-user");
    expect(result.report).toMatchObject({
      retrieved: 4, alreadySaved: 1, repeated: 2, imported: 1, excluded: 0,
    });
    expect(result.imported).toBe(1);
    expect(state.progress.lastReport.imported).toBe(1);
    expect(state.progress.sourceRuns["1"].at(-1).addedPostingIds).toEqual([100]);
  });

  it("persists cross-site provenance, suppresses the same requisition, and imports a distinct requisition", async () => {
    state.profile.titleExcludeKeywords = [];
    state.profile.companyFilterSettings = { mode: "off", companies: [], bayAreaNonRemoteOnly: false };
    state.search.mockResolvedValue([candidate("lensa"), candidate("aggregator"), candidate("other-requisition")]);
    state.page.mockImplementation(async (url: string) => {
      const name = url.split("/").at(-1);
      const html = readFileSync(new URL(`./fixtures/identity-${name}.html`, import.meta.url), "utf8");
      return {
        finalUrl: url, content: "Product responsibilities and qualifications in Toronto, Canada", contentUsable: true,
        metadata: { title: "Product Manager", company: "Acme", location: "Toronto, Canada", fieldEvidence: {} },
        availability: { status: "open", checkedAt: new Date(), reason: "test", confidence: 1, evidence: [] },
        jobIdentity: extractJobIdentity({ inputUrl: url, finalUrl: url, redirectChain: [url], observedAt: new Date(), html, usable: true }),
      };
    });
    state.dedup.mockImplementation(async (_userId: string, title: string, company: string, options: any) => {
      const match = state.writes.filter((entry) => entry.table === "postings")
        .find((entry) => compareJobs({ title, company, ...options }, entry.value).kind === "duplicate");
      return match ? { isDuplicate: true, matchedId: 100 } : { isDuplicate: false };
    });
    const result = await runOnlineDiscovery("isolated-user");
    expect(result.imported).toBe(2);
    expect(result.report?.alreadySaved).toBe(1);
    const postings = state.writes.filter((entry) => entry.table === "postings").map((entry) => entry.value);
    expect(postings).toHaveLength(2);
    expect(postings[0].jobIdentity).toMatchObject({ status: "verified", originalUrl: expect.stringContaining("/91001") });
    expect(postings[1].jobIdentity).toMatchObject({ status: "verified", originalUrl: expect.stringContaining("/91002") });
    expect(state.writes.filter((entry) => entry.table === "postingSources").every((entry) => entry.value.jobIdentity.status === "verified")).toBe(true);
    expect(saveJobIdentitySource).toHaveBeenCalledWith(expect.objectContaining({
      userId: "isolated-user", postingId: 100, url: candidate("aggregator").url,
      jobIdentity: expect.objectContaining({ status: "verified" }),
    }));
  });

  it("does not credit additions that the user's location filter hides", async () => {
    state.profile.titleExcludeKeywords = [];
    const result = await runOnlineDiscovery("isolated-user");
    expect(result.imported).toBe(1);
    expect(state.progress.sourceRuns["1"].at(-1).addedPostingIds).toEqual([]);
  });

  it("persists source failure health even when all searches fail", async () => {
    state.search.mockRejectedValue(new Error("Provider unavailable"));
    await expect(runOnlineDiscovery("isolated-user")).rejects.toThrow("All online job sources failed");
    expect(state.progress.sourceRuns["1"].at(-1)).toMatchObject({
      addedPostingIds: [], error: "Provider unavailable",
    });
  });
  it("preserves successful automatic-recovery details with the completed source run", async () => {
    state.search.mockImplementation(async (_url: string, _provider: string, options?: { onRecovery?: (message: string) => void; onRetry?: () => void }) => {
      options?.onRetry?.();
      options?.onRecovery?.("Recovered after retry.");
      return [candidate("new")];
    });
    const result = await runOnlineDiscovery("isolated-user");
    expect(result.report?.searchRequests).toBeGreaterThan(1);
    expect(state.progress.sourceRuns["1"].at(-1)).toMatchObject({
      error: null, recoveryNotes: ["Recovered after retry."],
    });
  });

  it("does not import a posting that redirects to a company job board", async () => {
    state.profile.titleExcludeKeywords = [];
    state.page.mockResolvedValue({
      finalUrl: "https://jobs.lever.co/example",
      content: "Example careers and open positions",
      metadata: null,
      availability: { status: "unverified", checkedAt: new Date(), reason: "no_job_metadata", confidence: 0, evidence: [] },
    });
    const result = await runOnlineDiscovery("isolated-user");
    expect(result.imported).toBe(0);
    expect(result.report?.excluded).toBe(1);
  });
});
