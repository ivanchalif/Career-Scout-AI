import { randomUUID } from "node:crypto";
import { test as base, expect } from "@playwright/test";
import type { DashboardSummary, GmailStatus, OnlineDiscoveryStatus, PostingFeedback, PostingWithReport } from "@workspace/api-client-react";

type Action = "dismiss" | "dismissal-reason" | "undo-dismissal";
type Mutation = { action: Action; body: Record<string, unknown> };

export const test = base.extend<{ dismissal: DismissalFixture }>({
  dismissal: async ({ page }, use) => {
    const fixture = new DismissalFixture();
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.addInitScript(account => {
      window.__dismissalTestAccount = account;
    }, fixture.account);
    // No external services or real accounts. An unhandled request cannot reach
    // the real API (and fails the test at teardown rather than returning {}).
    const unhandled: string[] = [];
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== "http://127.0.0.1:5189") return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const response = await fixture.respond(url.pathname, request.method(), request.postDataJSON(),
        request.headers().authorization, url.searchParams);
      if (!response) {
        unhandled.push(`${request.method()} ${url.pathname}`);
        return route.fulfill({ status: 501, json: { error: "Unhandled test API request" } });
      }
      await route.fulfill(response);
    });
    try {
      await use(fixture);
    } finally {
      // Release any held network request even when an assertion fails.
      fixture.release();
      expect(pageErrors, "The real app must render without uncaught errors").toEqual([]);
      expect(unhandled, "All API calls must be explicitly fixture-owned").toEqual([]);
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  },
});

export { expect };

class DismissalFixture {
  clarificationAnswer: Record<string, unknown> | null = null;
  failClarificationSave = false;
  readonly clarificationSaves: Record<string, unknown>[] = [];
  get clarification() {
    const reason = this.item.feedback?.kind ?? "";
    const choices = reason === "wrong_domain"
      ? [{ value: "domain:healthcare", label: "Product/customer domain: healthcare" }, { value: "domain:ai", label: "Product/customer domain: ai" }]
      : reason === "too_junior" ? [{ value: "scope:ownership", label: "Too little ownership" }]
      : reason === "not_my_role" ? [{ value: "function:engineering", label: "engineering" }]
      : [{ value: "location:commute", label: "The office location or commute" }];
    return {
      id: this.id, reason, feedbackAt: this.item.feedback?.createdAt,
      question: { contextKey: `${reason}:${this.item.feedback?.createdAt}`, prompt: "Which part of this role was the mismatch?",
        choices: [...choices, { value: "only_this_job", label: "Only this job; don't generalize" }, { value: "other", label: "Something else" }] },
      answer: this.clarificationAnswer ?? { status: "pending", reason },
    };
  }
  roleLearning = { enabled: true, resetAt: null as string | null, minimumExamples: 3, confidence: 0.85, maxAdjustment: 6 };
  readonly roleLearningSaves: Record<string, unknown>[] = [];
  gmailConnected = false;
  profile = {
    skills: [], experienceHistory: [], education: "", remotePreference: "remote",
    syncScheduleHours: 6 as number | null,
  };
  failProfileSave = false;
  readonly profileSaves: Record<string, unknown>[] = [];
  readonly discoverySaves: Record<string, unknown>[] = [];
  discovery: OnlineDiscoveryStatus = {
    source: "test-only", scheduleHours: null as number | null, minimumMatchScore: 60,
    freshnessWindow: "past_week", searchProvider: "auto", lastFound: 0, lastImported: 0, lastDuplicates: 0,
    criteria: { roleTitles: [], skills: [], locations: [], remotePreferences: [] },
  };
  duplicatePair: Record<string, unknown> | null = null;
  pairSaved = false;
  failPairSave = false;
  failDuplicateReview = false;
  duplicateReviewIds: string | null = null;
  readonly account = { id: `dismissal-test-${randomUUID()}`, email: `dismissal-${randomUUID()}@example.test` };
  readonly id = 61001;
  readonly originalFeedback: PostingFeedback = { kind: "more_like_this", createdAt: "2024-11-10T11:12:13.000Z" };
  readonly item: PostingWithReport = {
    posting: {
      id: this.id, userId: this.account.id, title: "Isolated dismissal regression job",
      company: "Test-owned company", fullDescription: "A test-owned TypeScript role.",
      extractedSkills: ["TypeScript"], source: "manual", createdAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null, deletedBy: null, dismissalUndoToken: null, closedAt: null,
      appliedAt: null, availabilityStatus: null, preferenceAdjustment: 0, preferenceReasons: [],
    },
    report: {
      id: 61002, jobPostingId: this.id, userId: this.account.id, fitScore: 80,
      matchedSkills: ["TypeScript"], missingSkills: [], reasoning: "Test fit.",
      createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    },
    scoreStatus: "current", feedback: null, sourceName: null, onlineMatchScore: null,
  };
  readonly mutations: Mutation[] = [];
  private previousFeedback: PostingFeedback | null = null;
  private failure: { action: Action; status: number } | null = null;
  private held: { action: Action; promise: Promise<void> } | null = null;
  release = () => {};
  rotateReasonToken = false;

  failNext(action: Action, status = 500) {
    this.failure = { action, status };
  }

  holdNext(action: Action) {
    const promise = new Promise<void>(resolve => { this.release = resolve; });
    this.held = { action, promise };
  }

  async respond(path: string, method: string, body: Record<string, unknown> | null, authorization?: string, searchParams?: URLSearchParams) {
    const json = (value: unknown, status = 200) => ({
      status, json: structuredClone(value),
    });
    if (authorization !== `Bearer ${this.account.id}`) {
      return json({ error: "Test-owned account required" }, 401);
    }
    if (method === "GET") {
      switch (path) {
        case "/api/role-learning": return json(this.roleLearning);
        case `/api/postings/${this.id}/dismissal-clarification`: return json(this.clarification);
        case "/api/postings/page": {
          const minFit = Number(searchParams?.get("minFitScore") ?? 0);
          const items = (searchParams?.get("archived") === "true"
            ? (this.item.posting.deletedAt ? [this.item] : [])
            : (this.item.posting.deletedAt ? [] : [this.item]))
            .filter(item => (item.report?.fitScore ?? 0) >= minFit);
          return json({ items, total: items.length });
        }
        case "/api/postings": return json(searchParams?.get("archived") === "true"
          ? (this.item.posting.deletedAt ? [this.item] : [])
          : (this.item.posting.deletedAt ? [] : [this.item]));
        case "/api/postings/deleted": return json(this.item.posting.deletedAt ? [this.item] : []);
        case `/api/postings/${this.id}`: return json(this.item);
        case "/api/dashboard/summary": return json({
          totalPostings: this.item.posting.deletedAt ? 0 : 1,
          appliedPostings: 0, archivedPostings: this.item.posting.deletedAt ? 1 : 0, avgFitScore: 80,
          topMatches: this.item.posting.deletedAt ? [] : [this.item], strongMatches: 1,
          hasProfile: true, gmailConnected: false,
        } satisfies DashboardSummary);
        case "/api/profile": return json(this.profile);
        case "/api/imap/status": return json({ connected: false });
        case "/api/filtered-emails": return json([]);
        case "/api/email-sync-log": return json([]);
        case "/api/gmail/status": return json({
          connected: this.gmailConnected, syncing: false, progress: null, postingCount: 0,
        } satisfies GmailStatus);
        case "/api/company-filter-settings": return json({ mode: "off", companies: [] });
        case "/api/title-exclude-settings": return json({ keywords: [] });
        case "/api/online-discovery/status": return json(this.discovery satisfies OnlineDiscoveryStatus);
        case "/api/online-discovery/sources": return json({ sources: [], availableSources: [] });
        case "/api/postings/near-duplicates": {
          this.duplicateReviewIds = searchParams?.get("postingIds") ?? null;
          if (this.failDuplicateReview) {
            this.failDuplicateReview = false;
            return json({ error: "Simulated duplicate-check failure" }, 500);
          }
          return json(this.duplicatePair && !this.pairSaved ? [this.duplicatePair] : []);
        }
        default: return null;
      }
    }
    if (method === "PUT" && path === "/api/role-learning") {
      this.roleLearningSaves.push(structuredClone(body ?? {}));
      if (typeof body?.enabled === "boolean") this.roleLearning.enabled = body.enabled;
      if (body?.reset) this.roleLearning.resetAt = new Date().toISOString();
      this.item.posting.rolePreference = {
        status: this.roleLearning.enabled ? "pending" : "disabled",
        adjustment: 0, reasons: [], updatedAt: new Date().toISOString(),
      };
      return json(this.roleLearning);
    }
    if (method === "PUT" && path === "/api/profile") {
      this.profileSaves.push(structuredClone(body ?? {}));
      if (this.failProfileSave) {
        this.failProfileSave = false;
        return json({ error: "Simulated profile save failure" }, 500);
      }
      Object.assign(this.profile, body);
      return json(this.profile);
    }
    if (method === "PUT" && path === "/api/online-discovery/settings") {
      this.discoverySaves.push(structuredClone(body ?? {}));
      Object.assign(this.discovery, body);
      return json(this.discovery);
    }
    if (method === "POST" && path === "/api/postings/dedup-sweep") {
      return json({ removed: 0, remaining: this.item.posting.deletedAt ? 0 : 1 });
    }
    if (method === "POST" && path === "/api/postings/not-duplicates") {
      if (this.failPairSave) { this.failPairSave = false; return json({ error: "Simulated save failure" }, 500); }
      if (body?.postingId !== this.id || body?.otherPostingId !== this.id + 1) return json({ error: "Unexpected pair" }, 400);
      this.pairSaved = true;
      return { status: 204 };
    }
    if (method === "PUT" && path === `/api/postings/${this.id}/dismissal-clarification`) {
      if (this.failClarificationSave) { this.failClarificationSave = false; return json({ error: "Test save failed" }, 500); }
      if (!body || !this.item.posting.deletedAt || body.feedbackAt !== this.clarification.feedbackAt || body.contextKey !== this.clarification.question.contextKey) return json({ error: "Stale answer" }, 409);
      this.clarificationSaves.push(body);
      this.clarificationAnswer = { status: body.skip ? "skipped" : "answered", reason: this.item.feedback?.kind,
        ...(body.skip ? {} : { choice: body.choice, note: body.note ?? null }), answeredAt: new Date().toISOString() };
      return json(this.clarification);
    }
    const action = path.replace(`/api/postings/${this.id}/`, "") as Action;
    if (!["dismiss", "dismissal-reason", "undo-dismissal"].includes(action)) return null;
    if (method !== (action === "dismissal-reason" ? "PUT" : "POST")) return null;
    this.clarificationAnswer = null;
    this.mutations.push({ action, body: structuredClone(body ?? {}) });
    if (this.held?.action === action) {
      const { promise } = this.held;
      this.held = null;
      await promise;
    }
    if (this.failure?.action === action) {
      const { status } = this.failure;
      this.failure = null;
      return json({ error: "Injected test failure" }, status);
    }
    if (action === "dismiss") {
      this.previousFeedback = structuredClone(this.item.feedback ?? null);
      this.item.posting.deletedAt = new Date().toISOString();
      this.item.posting.deletedBy = "user";
      this.item.posting.dismissalUndoToken = randomUUID();
    } else if (!this.item.posting.deletedAt || body?.undoToken !== this.item.posting.dismissalUndoToken) {
      return json({ error: "Dismissal token is stale" }, 409);
    }
    if (action === "undo-dismissal") {
      this.item.posting.deletedAt = null;
      this.item.posting.deletedBy = null;
      this.item.posting.dismissalUndoToken = null;
      this.item.feedback = structuredClone(this.previousFeedback);
      return json(this.item);
    }
    if (body?.reason) {
      this.item.feedback = { kind: body.reason as PostingFeedback["kind"], createdAt: new Date().toISOString() };
    }
    if (action === "dismissal-reason" && this.rotateReasonToken) {
      this.item.posting.dismissalUndoToken = randomUUID();
    }
    return json({ id: this.id, undoToken: this.item.posting.dismissalUndoToken, feedback: this.item.feedback });
  }
}
