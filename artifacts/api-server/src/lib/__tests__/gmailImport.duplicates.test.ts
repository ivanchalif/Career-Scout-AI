import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  nextId: 100,
  postings: [] as any[],
  postingSources: [] as any[],
  feedback: [] as any[],
  exceptions: [] as any[],
  filteredEmails: [] as any[],
  seenKeys: [] as any[],
  syncLogs: [] as any[],
  syncEvents: [] as any[],
  postingUpdates: [] as Record<string, unknown>[],
  postingDeletes: 0,
}));

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("@workspace/db", () => {
  const table = (name: string) => ({
    name, id: `${name}.id`, userId: `${name}.userId`, gmailKey: `${name}.gmailKey`,
    jobPostingId: `${name}.jobPostingId`, kind: `${name}.kind`,
    deletedAt: `${name}.deletedAt`, closedAt: `${name}.closedAt`, appliedAt: `${name}.appliedAt`,
    dismissalUndoToken: `${name}.dismissalUndoToken`,
    postingIdLow: `${name}.postingIdLow`, postingIdHigh: `${name}.postingIdHigh`,
  });
  const gmailConnectionsTable = table("gmailConnections");
  const jobPostingsTable = table("jobPostings");
  const jobPostingSourcesTable = table("jobPostingSources");
  const jobPostingFeedbackTable = table("jobPostingFeedback");
  const jobDuplicateExceptionsTable = table("jobDuplicateExceptions");
  const userProfilesTable = table("userProfiles");
  const gmailSeenKeysTable = table("gmailSeenKeys");
  const filteredEmailsTable = table("filteredEmails");
  const emailSyncLogTable = table("emailSyncLog");
  const syncEventsTable = table("syncEvents");

  return {
    gmailConnectionsTable, jobPostingsTable, jobPostingSourcesTable, jobPostingFeedbackTable,
    jobDuplicateExceptionsTable, userProfilesTable, gmailSeenKeysTable, filteredEmailsTable,
    emailSyncLogTable, syncEventsTable,
    db: {
      select: vi.fn(() => ({
        from: (t: any) => ({
          where: vi.fn(async () => {
            if (t === jobPostingsTable) return state.postings;
            if (t === jobPostingFeedbackTable) return state.feedback.filter((f) => f.kind === "duplicate");
            if (t === jobDuplicateExceptionsTable) return state.exceptions;
            if (t === gmailSeenKeysTable) return state.seenKeys;
            if (t === userProfilesTable) return [];
            return [];
          }),
        }),
      })),
      insert: vi.fn((t: any) => ({
        values: (values: Record<string, unknown>) => {
          let inserted: any = null;
          if (t === jobPostingsTable) {
            inserted = {
              id: ++state.nextId,
              appliedAt: null, deletedAt: null, closedAt: null, deletedBy: null, dismissalUndoToken: null,
              ...values,
            };
            state.postings.push(inserted);
          } else if (t === jobPostingSourcesTable) {
            state.postingSources.push(values);
          } else if (t === filteredEmailsTable) {
            state.filteredEmails.push(values);
          } else if (t === gmailSeenKeysTable) {
            state.seenKeys.push(values);
          } else if (t === emailSyncLogTable) {
            state.syncLogs.push(values);
          } else if (t === syncEventsTable) {
            state.syncEvents.push(values);
          }
          const chain: any = {
            onConflictDoNothing: () => chain,
            onConflictDoUpdate: () => chain,
            returning: async () => (inserted ? [inserted] : []),
            then: (resolve: (value: unknown) => unknown, reject: (err: unknown) => unknown) =>
              Promise.resolve().then(resolve, reject),
          };
          return chain;
        },
      })),
      update: vi.fn((t: any) => ({
        set: (values: Record<string, unknown>) => ({
          where: async () => {
            if (t === jobPostingsTable) state.postingUpdates.push(values);
            return [];
          },
        }),
      })),
      delete: vi.fn((t: any) => ({
        where: async () => {
          if (t === jobPostingsTable) state.postingDeletes++;
        },
      })),
    },
  };
});
vi.mock("../gmailClient", () => ({
  fetchJobEmails: vi.fn(),
  estimateEmailCount: vi.fn(),
  markEmailAsRead: vi.fn(),
  DEFAULT_EMAIL_FILTER_CRITERIA: {},
}));
vi.mock("../scoringService", () => ({
  extractJobListings: vi.fn(),
  scorePostingBackground: vi.fn(),
  sweepUnscoredPostings: vi.fn(),
}));
vi.mock("../responseHistory", () => ({ loadResponseHistory: vi.fn() }));
vi.mock("../logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import type { gmailConnectionsTable } from "@workspace/db";
import { fetchJobEmails, markEmailAsRead, type JobEmail } from "../gmailClient";
import { extractJobListings, scorePostingBackground, sweepUnscoredPostings } from "../scoringService";
import { loadResponseHistory } from "../responseHistory";
import { syncUser } from "../gmailScheduler";
import { historicalDuplicateMatches } from "../duplicateVisibility";
import { findDuplicateReviews } from "../duplicateReview";
import { previewConfirmedDuplicates } from "../dedup";

const conn = {
  userId: "gmail-dup-user",
  accessToken: "mock-access",
  refreshToken: "mock-refresh",
  email: null,
  lastSyncedAt: null,
  createdAt: new Date("2026-11-01T00:00:00Z"),
  updatedAt: new Date("2026-11-01T00:00:00Z"),
} satisfies typeof gmailConnectionsTable.$inferSelect;

const email = (messageId: string, overrides: Partial<JobEmail> = {}): JobEmail => ({
  messageId,
  subject: "New job matches",
  body: "Curated role alert",
  sender: "Jobs <jobs@example.test>",
  ...overrides,
});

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

function withFeedback(postings: any[]) {
  const feedbackByPosting = new Map(state.feedback.map((f) => [f.jobPostingId, f.kind]));
  return postings.map((p) => ({ ...p, dismissalReason: feedbackByPosting.get(p.id) ?? null }));
}

beforeEach(() => {
  vi.resetAllMocks();
  state.nextId = 100;
  state.postings = [];
  state.postingSources = [];
  state.feedback = [];
  state.exceptions = [];
  state.filteredEmails = [];
  state.seenKeys = [];
  state.syncLogs = [];
  state.syncEvents = [];
  state.postingUpdates = [];
  state.postingDeletes = 0;

  vi.mocked(lookup).mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);
  vi.mocked(loadResponseHistory).mockResolvedValue([]);
  vi.mocked(markEmailAsRead).mockResolvedValue(undefined);
  vi.mocked(sweepUnscoredPostings).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Gmail import duplicate pipeline regressions", () => {
  it("blocks confirmed copies of previously applied and dismissed listings across wrappers without mutating history", async () => {
    const appliedLinkedIn = {
      id: 1, userId: conn.userId, title: "Staff Product Manager", company: "Beta Corp",
      link: "https://www.linkedin.com/jobs/view/4481984881/",
      location: "San Francisco, CA",
      fullDescription: "Original applied LinkedIn description. ".repeat(10),
      appliedAt: new Date("2026-11-01T00:00:00Z"), deletedAt: null, closedAt: null, deletedBy: null,
    };
    const dismissedJobright = {
      id: 2, userId: conn.userId, title: "Product Manager", company: "Example Corp",
      link: "https://jobright.ai/jobs/info/6a51172c02522b5b722e74fc?imp_id=old",
      location: "San Francisco, CA",
      fullDescription: "Drive market strategy and field enablement across enterprise accounts. ".repeat(10),
      appliedAt: null, deletedAt: new Date("2026-11-02T00:00:00Z"), closedAt: null, deletedBy: "user",
    };
    const appliedGreenhouse = {
      id: 3, userId: conn.userId, title: "Senior Product Manager", company: "Acme",
      link: "https://boards.greenhouse.io/acme/jobs/91001",
      location: "Remote",
      fullDescription: "Original Greenhouse applied posting. ".repeat(10),
      appliedAt: new Date("2026-11-03T00:00:00Z"), deletedAt: null, closedAt: null, deletedBy: null,
    };
    state.postings = [appliedLinkedIn, dismissedJobright, appliedGreenhouse];
    const historySnapshot = structuredClone(state.postings);

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("linkedin.com")) return htmlResponse(LOGIN_GATE_HTML);
      if (url.includes("jobright.ai")) return htmlResponse(JOBRIGHT_REFRESHED_HTML);
      if (url.includes("lensa.com/job/acme/product-manager/copy-a")) return htmlResponse(LENSA_REQ_1_HTML);
      return htmlResponse("Not found", 404);
    }));

    vi.mocked(fetchJobEmails).mockResolvedValue([email("msg-wrappers")]);
    vi.mocked(extractJobListings).mockResolvedValue({
      hadError: false,
      listings: [
        {
          title: "Staff Product Manager", company: "Beta Corp",
          description: "Email excerpt for LinkedIn comm wrapper.",
          url: "https://www.linkedin.com/comm/jobs/view/4481984881/?midToken=private&trackingId=email",
        },
        {
          title: "Staff Product Manager", company: "Beta Corp",
          description: "Email excerpt for LinkedIn login redirect wrapper.",
          url: "https://www.linkedin.com/uas/login?session_redirect=%2Fjobs%2Fview%2F4481984881%2F",
        },
        {
          title: "Product Manager", company: "Example Corp",
          description: "Refreshed Jobright email excerpt.",
          url: "https://jobright.ai/jobs/info/6a51172c02522b5b722e74fc?imp_id=new&utm_source=email",
        },
        {
          title: "Senior Product Manager - Platform", company: "Acme",
          description: "Lensa partner alert pointing to Greenhouse 91001.",
          url: "https://lensa.com/job/acme/product-manager/copy-a",
        },
      ],
    });

    const result = await syncUser(conn);

    expect(result.synced).toBe(0);
    expect(state.postings).toEqual(historySnapshot);
    expect(state.postingDeletes).toBe(0);
    // Only verified identity provenance backfill is allowed; historical actions and descriptions are untouched.
    expect(state.postingUpdates.every((u) => Object.keys(u).every((k) => k === "jobIdentity"))).toBe(true);
    expect(scorePostingBackground).not.toHaveBeenCalled();
    expect(state.filteredEmails.map((entry) => entry.reason)).toEqual([
      "duplicate_applied",
      "duplicate_applied",
      "duplicate_dismissed",
      "duplicate_applied",
    ]);
    expect(state.postingSources.map((src) => src.jobPostingId)).toEqual([1, 1, 2, 3]);
  });

  it("keeps conflicting verified requisition IDs and active-active comparisons reviewable", async () => {
    state.postings = [
      {
        id: 10, userId: conn.userId, title: "Senior Product Manager", company: "Acme",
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
        id: 20, userId: conn.userId, title: "Senior Product Manager (AI)", company: "Nova Technologies, Inc.",
        link: "https://nova.example/jobs/ai-1",
        location: "San Francisco, CA",
        fullDescription: "Build AI developer tools and agent workflows. ".repeat(10),
        appliedAt: null, deletedAt: null, closedAt: null, deletedBy: null,
      },
    ];

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("lensa.com/job/acme/req-2")) return htmlResponse(LENSA_REQ_2_HTML);
      return htmlResponse(`<main><h1>Senior Product Manager (AI)</h1><p>Apply now. ${"Build AI developer tools and agent workflows. ".repeat(10)}</p></main>`);
    }));

    vi.mocked(fetchJobEmails).mockResolvedValue([email("msg-reviewable")]);
    vi.mocked(extractJobListings).mockResolvedValue({
      hadError: false,
      listings: [
        {
          title: "Senior Product Manager", company: "Acme",
          description: "Distinct Greenhouse requisition 91002 via Lensa.",
          url: "https://lensa.com/job/acme/req-2",
        },
        {
          title: "Senior Product Manager (AI)", company: "Nova Technologies",
          description: "Second active copy with legal suffix difference.",
          url: "https://partner.example/jobs/ai-2",
        },
      ],
    });

    const result = await syncUser(conn);
    expect(result.synced).toBe(2);
    expect(state.postings).toHaveLength(4);

    // Neither active posting is auto-hidden by historical visibility filtering.
    expect(historicalDuplicateMatches(withFeedback(state.postings), new Set()).size).toBe(0);

    // Both pairs remain reviewable in duplicate review.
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

  it("ensures discarded duplicate copies do not become rejection or cleanup anchors", async () => {
    const discardedByReason = {
      id: 30, userId: conn.userId, title: "Director of Product", company: "Orbit",
      link: "https://jobs.lever.co/orbit/req-1",
      fullDescription: "Lead Orbit product org. ".repeat(10),
      appliedAt: null, deletedAt: new Date("2026-11-05T00:00:00Z"), closedAt: null, deletedBy: "user",
    };
    const retainedActive = {
      id: 31, userId: conn.userId, title: "Staff Product Manager", company: "Pulse",
      link: "https://jobs.lever.co/pulse/req-7",
      fullDescription: "Lead Pulse core platform. ".repeat(10),
      appliedAt: null, deletedAt: null, closedAt: null, deletedBy: null,
    };
    const legacyDiscardedDuplicate = {
      id: 32, userId: conn.userId, title: "Staff Product Manager", company: "Pulse",
      link: "https://jobs.lever.co/pulse/req-7?utm_source=email",
      fullDescription: "Lead Pulse core platform. ".repeat(10),
      appliedAt: null, deletedAt: new Date("2026-11-05T00:00:00Z"), closedAt: null, deletedBy: "duplicate",
    };
    state.postings = [discardedByReason, retainedActive, legacyDiscardedDuplicate];
    state.feedback = [{ jobPostingId: 30, kind: "duplicate" }];

    vi.stubGlobal("fetch", vi.fn(async () =>
      htmlResponse(`<main><h1>Director of Product</h1><p>Apply now. ${"Lead Orbit product org and enterprise roadmap. ".repeat(8)}</p></main>`),
    ));

    vi.mocked(fetchJobEmails).mockResolvedValue([email("msg-discarded-anchor")]);
    vi.mocked(extractJobListings).mockResolvedValue({
      hadError: false,
      listings: [
        {
          title: "Director of Product", company: "Orbit",
          description: "Lead Orbit product org and enterprise roadmap.",
          url: "https://jobs.lever.co/orbit/req-1",
        },
      ],
    });

    const result = await syncUser(conn);
    expect(result.synced).toBe(1);
    expect(state.filteredEmails).toHaveLength(0);

    // Retained active copy stays visible and out of cleanup preview despite legacy discarded duplicate.
    const hidden = historicalDuplicateMatches(withFeedback(state.postings), new Set());
    expect(hidden.has(31)).toBe(false);
    expect(await previewConfirmedDuplicates(conn.userId)).toEqual([]);
    const reviews = await findDuplicateReviews(withFeedback(state.postings), new Set());
    expect(reviews.some((r) => [r.a.id, r.b.id].includes(32))).toBe(false);
  });

  it("does not let a LinkedIn login gate replace a good email description", async () => {
    const goodEmailExcerpt = "Lead AI platform roadmap, partner with engineering teams, and define enterprise launch milestones across North America. ".repeat(3).trim();
    const commUrl = "https://www.linkedin.com/comm/jobs/view/999888777/?midToken=private&trackingId=alert";

    vi.stubGlobal("fetch", vi.fn(async () => htmlResponse(LOGIN_GATE_HTML)));
    vi.mocked(fetchJobEmails).mockResolvedValue([email("msg-login-gate")]);
    vi.mocked(extractJobListings).mockResolvedValue({
      hadError: false,
      listings: [
        {
          title: "Principal Product Manager",
          company: "Signal Labs",
          description: goodEmailExcerpt,
          url: commUrl,
        },
      ],
    });

    const result = await syncUser(conn);
    expect(result.synced).toBe(1);
    expect(state.postings).toHaveLength(1);
    expect(state.postings[0].fullDescription).toBe(goodEmailExcerpt);
    expect(state.postings[0].fullDescription).not.toMatch(/Sign in with a passkey|LinkedIn Login/i);
    expect(state.postings[0].link).toBe(commUrl);
    expect(state.postings[0].jobIdentity).toMatchObject({ status: "uncertain" });
  });
});
