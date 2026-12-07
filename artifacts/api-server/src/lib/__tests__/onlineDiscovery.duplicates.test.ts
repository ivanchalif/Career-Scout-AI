import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  nextId: 100,
  progress: null as any,
  profile: {} as any,
  postings: [] as any[],
  postingSources: [] as any[],
  feedback: [] as any[],
  exceptions: [] as any[],
  postingUpdates: [] as Record<string, unknown>[],
  search: vi.fn(),
  listing: vi.fn(),
}));

vi.mock("drizzle-orm", () => ({
  and: (...conditions: unknown[]) => ({ op: "and", conditions }),
  eq: (field: unknown, value: unknown) => ({ op: "eq", field, value }),
  inArray: (field: unknown, value: unknown[]) => ({ op: "in", field, value }),
  isNull: (field: unknown) => ({ op: "null", field }),
  sql: () => ({ op: "sql" }),
}));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("@workspace/db", () => {
  const table = (name: string) => ({
    name, id: `${name}.id`, userId: `${name}.userId`, createdAt: `${name}.createdAt`,
    link: `${name}.link`, canonicalUrl: `${name}.canonicalUrl`,
    jobPostingId: `${name}.jobPostingId`, kind: `${name}.kind`,
    appliedAt: `${name}.appliedAt`, deletedAt: `${name}.deletedAt`, deletedBy: `${name}.deletedBy`,
    closedAt: `${name}.closedAt`, dismissalUndoToken: `${name}.dismissalUndoToken`,
  });
  const userProfilesTable = table("userProfiles");
  const onlineDiscoverySourcesTable = table("onlineDiscoverySources");
  const onlineDiscoveryProgressTable = table("onlineDiscoveryProgress");
  const jobPostingsTable = table("jobPostings");
  const jobPostingSourcesTable = table("jobPostingSources");
  const jobPostingFeedbackTable = table("jobPostingFeedback");
  const jobDuplicateExceptionsTable = table("jobDuplicateExceptions");

  function matchesCondition(row: Record<string, any>, cond: any): boolean {
    if (!cond) return true;
    if (cond.op === "and") return cond.conditions.every((c: any) => matchesCondition(row, c));
    if (cond.op === "eq") {
      const col = String(cond.field).split(".").at(-1)!;
      return row[col] === cond.value;
    }
    if (cond.op === "in") {
      const col = String(cond.field).split(".").at(-1)!;
      return Array.isArray(cond.value) && cond.value.includes(row[col]);
    }
    if (cond.op === "null") {
      const col = String(cond.field).split(".").at(-1)!;
      return row[col] == null;
    }
    return true;
  }

  return {
    userProfilesTable, onlineDiscoverySourcesTable, onlineDiscoveryProgressTable,
    jobPostingsTable, jobPostingSourcesTable, jobPostingFeedbackTable, jobDuplicateExceptionsTable,
    db: {
      select: vi.fn(() => ({
        from: (t: any) => ({
          where: (cond?: any) => {
            if (t === onlineDiscoverySourcesTable) {
              return {
                orderBy: async () => [{
                  id: 1, provider: "brave-linkedin", kind: "builtin", name: "LinkedIn",
                  url: "https://www.google.com/search?q=jobs", isSuppressed: false,
                }],
              };
            }
            if (t === userProfilesTable) return Promise.resolve([{ ...state.profile, initialized: true, onlineDiscoverySourcesInitialized: true }]);
            if (t === onlineDiscoveryProgressTable) return Promise.resolve(state.progress ? [{ state: structuredClone(state.progress) }] : []);
            if (t === jobPostingsTable) return Promise.resolve(state.postings.filter((r) => matchesCondition(r, cond)));
            if (t === jobPostingSourcesTable) return Promise.resolve(state.postingSources.filter((r) => matchesCondition(r, cond)));
            if (t === jobPostingFeedbackTable) return Promise.resolve(state.feedback.filter((f) => f.kind === "duplicate"));
            if (t === jobDuplicateExceptionsTable) return Promise.resolve(state.exceptions);
            return Promise.resolve([]);
          },
        }),
      })),
      insert: vi.fn((t: any) => ({
        values: (value: any) => {
          const chain: any = {
            onConflictDoNothing: () => chain,
            onConflictDoUpdate: async () => {
              if (t === onlineDiscoveryProgressTable) state.progress = structuredClone(value.state);
              if (t === jobPostingSourcesTable) {
                const existing = state.postingSources.find(
                  (s) => s.userId === value.userId && s.canonicalUrl === value.canonicalUrl,
                );
                if (!existing) {
                  state.postingSources.push({ id: state.postingSources.length + 1, ...value });
                } else if (existing.jobPostingId === value.jobPostingId && value.jobIdentity?.status === "verified"
                  && existing.jobIdentity?.status !== "verified") {
                  existing.jobIdentity = value.jobIdentity;
                }
              }
            },
            then: (resolve: (v: unknown) => unknown, reject: (err: unknown) => unknown) => {
              if (t === jobPostingSourcesTable) {
                state.postingSources.push({ id: state.postingSources.length + 1, ...value });
              }
              return Promise.resolve().then(resolve, reject);
            },
          };
          return chain;
        },
      })),
      update: vi.fn((t: any) => ({
        set: (values: any) => ({
          where: () => {
            if (t === jobPostingsTable) {
              state.postingUpdates.push(values);
              return Promise.resolve([]);
            }
            return {
              returning: async () => {
                Object.assign(state.profile, values);
                return [state.profile];
              },
            };
          },
        }),
      })),
      transaction: vi.fn(async (callback: any) => {
        const postingsSnapshot = structuredClone(state.postings);
        const sourcesSnapshot = structuredClone(state.postingSources);
        const nextIdSnapshot = state.nextId;
        try {
          return await callback({
            insert: (t: any) => ({
              values: (value: any) => ({
                returning: async () => {
                  if (t === jobPostingsTable) {
                    const created = {
                      id: ++state.nextId,
                      appliedAt: null, deletedAt: null, closedAt: null, deletedBy: null, dismissalUndoToken: null,
                      ...value,
                    };
                    state.postings.push(created);
                    return [created];
                  }
                  return [];
                },
                onConflictDoNothing: () => ({
                  returning: async () => {
                    if (t === jobPostingSourcesTable) {
                      const conflict = state.postingSources.some(
                        (s) => s.userId === value.userId && s.canonicalUrl === value.canonicalUrl,
                      );
                      if (conflict) return [];
                      const id = state.postingSources.length + 1;
                      state.postingSources.push({ id, ...value });
                      return [{ id }];
                    }
                    return [];
                  },
                }),
              }),
            }),
            update: (t: any) => ({
              set: (values: any) => ({
                where: (cond: any) => ({
                  returning: async () => {
                    if (t === jobPostingSourcesTable) {
                      const updated: Array<{ id: number }> = [];
                      for (const row of state.postingSources) {
                        if (matchesCondition(row, cond)) {
                          Object.assign(row, values);
                          updated.push({ id: row.id });
                        }
                      }
                      return updated;
                    }
                    return [];
                  },
                }),
              }),
            }),
          });
        } catch (err) {
          state.postings = postingsSnapshot;
          state.postingSources = sourcesSnapshot;
          state.nextId = nextIdSnapshot;
          throw err;
        }
      }),
    },
  };
});
vi.mock("../sources/googleSearch", () => ({
  fetchGoogleSearchResults: (...args: any[]) => state.search(...args),
  isGoogleSearchUrl: () => true,
}));
vi.mock("../sources/customFeed", () => ({
  fetchCustomFeed: (...args: any[]) => state.listing(...args),
}));
vi.mock("../responseHistory", () => ({ loadResponseHistory: async () => [] }));
vi.mock("../scoringService", () => ({ scorePostingBackground: vi.fn() }));
vi.mock("../logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { runOnlineDiscovery } from "../onlineDiscovery";
import { scorePostingBackground } from "../scoringService";
import { historicalDuplicateMatches } from "../duplicateVisibility";
import { findDuplicateReviews } from "../duplicateReview";
import { previewConfirmedDuplicates } from "../dedup";

const USER_ID = "discovery-dup-user";

const LOGIN_GATE_HTML = `<!doctype html><html><head><title>LinkedIn Login, Sign in | LinkedIn</title></head><body><main>
  <h1>Sign in</h1><p>Password</p><p>Forgot password?</p><p>Sign in with a passkey</p>
  <p>Sign in with Apple</p><p>Send a one-time link</p>
  ${"Sign in to LinkedIn to view this job and continue your application. ".repeat(5)}
</main></body></html>`;

const JOBRIGHT_REFRESHED_HTML = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
  "@type": "JobPosting",
  title: "Product Manager",
  hiringOrganization: { name: "Example Corp" },
  jobLocation: { address: { addressLocality: "San Francisco Bay Area" } },
})}</script></head><body><main><h1>Product Manager</h1>
  <p>Apply now. ${"Build platform capabilities, partner across engineering, and drive commercial systems. ".repeat(6)}</p>
</main></body></html>`;

const LENSA_REQ_1_HTML = readFileSync(new URL("./fixtures/identity-lensa.html", import.meta.url), "utf8");
const LENSA_REQ_2_HTML = readFileSync(new URL("./fixtures/identity-other-requisition.html", import.meta.url), "utf8");

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

function candidate(overrides: Partial<{
  provider: string; sourceJobId: string | null; url: string; title: string; company: string;
  description: string; location: string | null; remote: boolean; tags: string[]; postedAt: Date | null;
}> = {}) {
  return {
    provider: "brave:1",
    sourceJobId: null,
    url: "https://example.com/jobs/default",
    title: "Senior Product Manager",
    company: "Acme",
    description: "Lead enterprise product roadmap and launch milestones in San Francisco, CA.",
    location: "San Francisco, CA",
    remote: false,
    tags: [],
    postedAt: null,
    ...overrides,
  };
}

function withFeedback(postings: any[]) {
  const feedbackByPosting = new Map(state.feedback.map((f) => [f.jobPostingId, f.kind]));
  return postings.map((p) => ({ ...p, dismissalReason: feedbackByPosting.get(p.id) ?? null }));
}

beforeEach(() => {
  vi.resetAllMocks();
  state.nextId = 100;
  state.progress = null;
  state.postings = [];
  state.postingSources = [];
  state.feedback = [];
  state.exceptions = [];
  state.postingUpdates = [];
  state.profile = {
    onlineDiscoverySourcesInitialized: true,
    experienceHistory: [{ title: "Senior Product Manager" }, { title: "Product Manager" }],
    skills: ["Product Strategy"],
    locationPreferences: [],
    remotePreferences: [],
    titleExcludeKeywords: [],
    companyFilterSettings: { mode: "off", companies: [], bayAreaNonRemoteOnly: false },
    onlineDiscoveryMinMatchScore: 12,
    onlineDiscoveryFreshnessWindow: "any_time",
  };
  state.listing.mockResolvedValue([]);
  vi.mocked(lookup).mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Online discovery duplicate pipeline regressions", () => {
  it("blocks confirmed copies of previously applied and dismissed listings across wrappers without mutating history", async () => {
    const appliedLinkedIn = {
      id: 1, userId: USER_ID, title: "Senior Product Manager", company: "Beta Corp",
      link: "https://www.linkedin.com/jobs/view/4481984881/",
      location: "San Francisco, CA",
      fullDescription: "Original applied LinkedIn description. ".repeat(10),
      appliedAt: new Date("2026-11-01T00:00:00Z"), deletedAt: null, closedAt: null, deletedBy: null,
    };
    const dismissedJobright = {
      id: 2, userId: USER_ID, title: "Product Manager", company: "Example Corp",
      link: "https://jobright.ai/jobs/info/6a51172c02522b5b722e74fc?imp_id=old",
      location: "San Francisco, CA",
      fullDescription: "Drive market strategy and field enablement across enterprise accounts. ".repeat(10),
      appliedAt: null, deletedAt: new Date("2026-11-02T00:00:00Z"), closedAt: null, deletedBy: "user",
    };
    const appliedGreenhouse = {
      id: 3, userId: USER_ID, title: "Senior Product Manager", company: "Acme",
      link: "https://boards.greenhouse.io/acme/jobs/91001",
      location: "San Francisco, CA",
      fullDescription: "Original Greenhouse applied posting. ".repeat(10),
      appliedAt: new Date("2026-11-03T00:00:00Z"), deletedAt: null, closedAt: null, deletedBy: null,
    };
    state.postings = [appliedLinkedIn, dismissedJobright, appliedGreenhouse];
    const historySnapshot = structuredClone(state.postings);

    state.search.mockResolvedValue([
      candidate({
        sourceJobId: "li-comm",
        title: "Senior Product Manager",
        company: "Beta Corp",
        url: "https://www.linkedin.com/comm/jobs/view/4481984881/?midToken=private&trackingId=search",
      }),
      candidate({
        sourceJobId: "li-login",
        title: "Senior Product Manager",
        company: "Beta Corp",
        url: "https://www.linkedin.com/uas/login?session_redirect=%2Fjobs%2Fview%2F4481984881%2F",
      }),
      candidate({
        sourceJobId: "jr-new",
        title: "Product Manager",
        company: "Example Corp",
        url: "https://jobright.ai/jobs/info/6a51172c02522b5b722e74fc?imp_id=new&utm_source=search",
      }),
      candidate({
        sourceJobId: "lensa-copy",
        title: "Senior Product Manager - Platform",
        company: "Acme",
        url: "https://lensa.com/job/acme/product-manager/copy-a",
      }),
    ]);

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("linkedin.com")) return htmlResponse(LOGIN_GATE_HTML);
      if (url.includes("jobright.ai")) return htmlResponse(JOBRIGHT_REFRESHED_HTML);
      if (url.includes("lensa.com/job/acme/product-manager/copy-a")) return htmlResponse(LENSA_REQ_1_HTML);
      return htmlResponse("Not found", 404);
    }));

    const result = await runOnlineDiscovery(USER_ID);

    expect(result.imported).toBe(0);
    expect(state.postings).toEqual(historySnapshot);
    // Only verified identity provenance backfill is allowed; historical actions and descriptions are untouched.
    expect(state.postingUpdates.every((u) => Object.keys(u).every((k) => k === "jobIdentity"))).toBe(true);
    expect(scorePostingBackground).not.toHaveBeenCalled();
    expect(result.report?.alreadySaved).toBeGreaterThanOrEqual(3);
    expect(state.postingSources.map((src) => src.jobPostingId)).toEqual(expect.arrayContaining([1, 2, 3]));
  });

  it("keeps conflicting verified requisition IDs and active-active comparisons reviewable", async () => {
    state.postings = [
      {
        id: 10, userId: USER_ID, title: "Senior Product Manager", company: "Acme",
        link: "https://boards.greenhouse.io/acme/jobs/91001",
        jobIdentity: {
          version: 1, status: "verified", reason: "verified_original_posting",
          observedAt: "2026-11-01T00:00:00Z", inputUrl: "https://boards.greenhouse.io/acme/jobs/91001",
          finalUrl: "https://boards.greenhouse.io/acme/jobs/91001",
          redirectChain: ["https://boards.greenhouse.io/acme/jobs/91001"],
          originalUrl: "https://boards.greenhouse.io/acme/jobs/91001", signals: ["ats_url"],
        },
        location: "San Francisco, CA",
        fullDescription: "Lead product launches for req 91001. ".repeat(10),
        appliedAt: null, deletedAt: null, closedAt: null, deletedBy: null,
      },
      {
        id: 20, userId: USER_ID, title: "Senior Product Manager (AI)", company: "Nova Technologies, Inc.",
        link: "https://nova.example/jobs/ai-1",
        location: "San Francisco, CA",
        fullDescription: "Build AI developer tools and agent workflows. ".repeat(10),
        appliedAt: null, deletedAt: null, closedAt: null, deletedBy: null,
      },
    ];

    state.search.mockResolvedValue([
      candidate({
        sourceJobId: "lensa-req-2",
        title: "Senior Product Manager",
        company: "Acme",
        url: "https://lensa.com/job/acme/req-2",
      }),
      candidate({
        sourceJobId: "nova-copy",
        title: "Senior Product Manager (AI)",
        company: "Nova Technologies",
        url: "https://partner.example/jobs/ai-2",
        description: "Build AI developer tools and agent workflows. ".repeat(10),
      }),
    ]);

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("lensa.com/job/acme/req-2")) return htmlResponse(LENSA_REQ_2_HTML);
      return htmlResponse(`<main><h1>Senior Product Manager (AI)</h1><p>Apply now. ${"Build AI developer tools and agent workflows. ".repeat(10)}</p></main>`);
    }));

    const result = await runOnlineDiscovery(USER_ID);
    expect(result.imported).toBe(2);
    expect(state.postings).toHaveLength(4);

    // Neither active posting is auto-hidden.
    expect(historicalDuplicateMatches(withFeedback(state.postings), new Set()).size).toBe(0);

    // Both conflicting verified IDs and active-active comparisons stay reviewable.
    const reviews = await findDuplicateReviews(withFeedback(state.postings), new Set());
    const conflictingReqReview = reviews.find(
      (r) => [r.a.id, r.b.id].includes(10) && r.decision.evidence.includes("Different known requisition IDs"),
    );
    const activeActiveReview = reviews.find(
      (r) => [r.a.id, r.b.id].includes(20),
    );
    expect(conflictingReqReview?.decision.kind).toBe("review");
    expect(activeActiveReview?.decision.kind).toBe("review");
  });

  it("ensures discarded duplicate copies with persisted source rows do not become rejection or cleanup anchors", async () => {
    const discardedByReason = {
      id: 30, userId: USER_ID, title: "Product Manager", company: "Orbit",
      link: "https://jobs.lever.co/orbit/req-1",
      fullDescription: "Lead Orbit product org. ".repeat(10),
      appliedAt: null, deletedAt: new Date("2026-11-05T00:00:00Z"), closedAt: null, deletedBy: "user",
    };
    const retainedActive = {
      id: 31, userId: USER_ID, title: "Senior Product Manager", company: "Pulse",
      link: "https://jobs.lever.co/pulse/req-7",
      fullDescription: "Lead Pulse core platform. ".repeat(10),
      appliedAt: null, deletedAt: null, closedAt: null, deletedBy: null,
    };
    const legacyDiscardedDuplicate = {
      id: 32, userId: USER_ID, title: "Senior Product Manager", company: "Pulse",
      link: "https://jobs.lever.co/pulse/req-7?utm_source=search",
      fullDescription: "Lead Pulse core platform. ".repeat(10),
      appliedAt: null, deletedAt: new Date("2026-11-05T00:00:00Z"), closedAt: null, deletedBy: "duplicate",
    };
    state.postings = [discardedByReason, retainedActive, legacyDiscardedDuplicate];
    state.feedback = [{ jobPostingId: 30, kind: "duplicate" }];
    // Normal production state: discarded duplicates still hold persisted job_posting_sources rows.
    state.postingSources = [
      {
        id: 1, userId: USER_ID, jobPostingId: 30, provider: "brave:1", sourceJobId: "orbit-1",
        url: "https://jobs.lever.co/orbit/req-1", canonicalUrl: "https://jobs.lever.co/orbit/req-1",
        isPrimary: true,
      },
      {
        id: 2, userId: USER_ID, jobPostingId: 32, provider: "brave:1", sourceJobId: "pulse-7",
        url: "https://jobs.lever.co/pulse/req-7?utm_source=search", canonicalUrl: "https://jobs.lever.co/pulse/req-7",
        isPrimary: true,
      },
    ];
    const discardedSnapshot = structuredClone(discardedByReason);

    state.search.mockResolvedValue([
      candidate({
        sourceJobId: "orbit-1",
        title: "Product Manager",
        company: "Orbit",
        url: "https://jobs.lever.co/orbit/req-1",
        description: "Lead Orbit product org and enterprise roadmap in San Francisco, CA.",
      }),
    ]);

    vi.stubGlobal("fetch", vi.fn(async () =>
      htmlResponse(`<main><h1>Product Manager</h1><p>Apply now. ${"Lead Orbit product org and enterprise roadmap in San Francisco, CA. ".repeat(6)}</p></main>`),
    ));

    const first = await runOnlineDiscovery(USER_ID);
    expect(first.imported).toBe(1);
    expect(first.report?.alreadySaved).toBe(0);
    const newlyImported = state.postings.find((p) => p.id > 100 && p.company === "Orbit");
    expect(newlyImported).toBeDefined();
    // Source ownership was reclaimed transactionally by the newly imported posting without mutating history.
    expect(state.postingSources.find((s) => s.canonicalUrl === "https://jobs.lever.co/orbit/req-1")?.jobPostingId)
      .toBe(newlyImported.id);
    expect(state.postings.find((p) => p.id === 30)).toEqual(discardedSnapshot);

    // Subsequent rediscovery resolves to the newly imported posting, not the discarded duplicate.
    const second = await runOnlineDiscovery(USER_ID);
    expect(second.imported).toBe(0);
    expect(second.report?.alreadySaved).toBe(1);
    expect(state.postingSources.find((s) => s.canonicalUrl === "https://jobs.lever.co/orbit/req-1")?.jobPostingId)
      .toBe(newlyImported.id);

    // Retained active copy stays visible and out of cleanup preview.
    expect(historicalDuplicateMatches(withFeedback(state.postings), new Set()).has(31)).toBe(false);
    expect(await previewConfirmedDuplicates(USER_ID)).toEqual([]);
    const reviews = await findDuplicateReviews(withFeedback(state.postings), new Set());
    expect(reviews.some((r) => [r.a.id, r.b.id].includes(32))).toBe(false);
  });

  it("rolls back on source claim conflicts owned by non-discarded postings without weakening concurrent protection", async () => {
    const concurrentOwnerUrl = "https://jobs.lever.co/acme/concurrent-1";
    // Simulate a concurrent import that claims the canonical URL after initial read
    // and after isFuzzyDuplicate, right before the transaction commits.
    state.search.mockResolvedValue([
      candidate({
        sourceJobId: "concurrent-1",
        title: "Senior Product Manager",
        company: "Acme",
        url: concurrentOwnerUrl,
      }),
    ]);

    vi.stubGlobal("fetch", vi.fn(async () => {
      if (!state.postingSources.some((s) => s.canonicalUrl === concurrentOwnerUrl)) {
        state.postingSources.push({
          id: 99, userId: USER_ID, jobPostingId: 50, provider: "brave:1", sourceJobId: "concurrent-1",
          url: concurrentOwnerUrl, canonicalUrl: concurrentOwnerUrl, isPrimary: true,
        });
      }
      return htmlResponse(`<main><h1>Senior Product Manager</h1><p>Apply now. ${"Lead enterprise roadmap in San Francisco, CA. ".repeat(6)}</p></main>`);
    }));

    const result = await runOnlineDiscovery(USER_ID);
    expect(result.imported).toBe(0);
    expect(result.report?.alreadySaved).toBe(1);
    // Transaction rolled back the newly inserted posting; concurrent owner 50 retains the source claim.
    expect(state.postings).toHaveLength(0);
    expect(state.postingSources.find((s) => s.canonicalUrl === concurrentOwnerUrl)?.jobPostingId).toBe(50);
  });

  it("does not let a LinkedIn login gate replace a good candidate description", async () => {
    const goodDescription = "Lead AI platform roadmap, partner with engineering teams, and define enterprise launch milestones across North America. ".repeat(3).trim();
    const linkedInUrl = "https://www.linkedin.com/jobs/view/999888777/";

    state.search.mockResolvedValue([
      candidate({
        sourceJobId: "li-new",
        title: "Senior Product Manager",
        company: "Signal Labs",
        url: linkedInUrl,
        description: goodDescription,
      }),
    ]);

    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(LOGIN_GATE_HTML)));

    const result = await runOnlineDiscovery(USER_ID);
    expect(result.imported).toBe(1);
    expect(state.postings).toHaveLength(1);
    expect(state.postings[0].fullDescription).toBe(goodDescription);
    expect(state.postings[0].fullDescription).not.toMatch(/Sign in with a passkey|LinkedIn Login/i);
    expect(state.postings[0].jobIdentity).toMatchObject({ status: "uncertain" });
  });
});
