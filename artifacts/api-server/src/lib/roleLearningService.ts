import { createHash } from "node:crypto";
import { and, eq, desc, isNull, or, isNotNull, sql } from "drizzle-orm";
import { db, jobPostingsTable as p, userProfilesTable as profiles, jobPostingFeedbackTable as f, scoringJobsTable as jobs, type RoleEvidence } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { fetchJobPageContent } from "./pageScraper";
import { evidenceFingerprint, unknownEvidence, validateRoleAnalysis, ROLE_ANALYSIS_INSTRUCTIONS, ROLE_EVIDENCE_VERSION } from "./roleEvidence";
import { DEFAULT_ROLE_SETTINGS, evaluateRolePreferences, prepareRoleExamples, type RoleLearningConfig } from "./rolePreferences";
import { loadResponseHistory } from "./responseHistory";
import { logger } from "./logger";
import { getActiveModel, reportModelError } from "./llmModelRegistry";

function integer(name: string, fallback: number, max: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? Math.min(value, max) : fallback;
}
export const roleLearningConfig = (): RoleLearningConfig => ({
  minimumExamples: Math.max(3, integer("ROLE_LEARNING_MIN_EXAMPLES", 3, 20)),
  confidence: Math.max(0.85, Math.min(0.99, Number(process.env["ROLE_LEARNING_CONFIDENCE"]) || 0.85)),
  maxAdjustment: integer("ROLE_LEARNING_MAX_ADJUSTMENT", 6, 12),
});
export const roleLearningLimits = () => ({
  history: integer("ROLE_LEARNING_HISTORY_LIMIT", 500, 500),
  batch: integer("ROLE_LEARNING_BATCH_SIZE", 5, 20),
  model: getActiveModel("role_learning"),
});

/** Called only by the durable worker, never a read or dismissal request. */
export async function enrichRoleEvidence(postingId: number, userId: string): Promise<void> {
  const [posting] = await db.select().from(p).where(and(eq(p.id, postingId), eq(p.userId, userId)));
  const [profile] = await db.select({ settings: profiles.roleLearningSettings }).from(profiles).where(eq(profiles.userId, userId));
  if (!posting || posting.closedAt || profile?.settings?.enabled === false) return;
  const fingerprint = evidenceFingerprint(posting.title, posting.fullDescription, posting.link);
  if (posting.roleEvidence?.fingerprint === fingerprint && posting.roleEvidence.version === ROLE_EVIDENCE_VERSION
    && posting.roleEvidence.completeness !== "unavailable") return;
  let text = posting.fullDescription;
  // Digest snippets are not full postings. Safe scraper enforces public hosts, redirects, gates and listing identity.
  if (text.trim().length < 700 && posting.link) {
    const page = await fetchJobPageContent(posting.link);
    if (page?.contentUsable && page.jobIdentity?.status === "verified" && page.availability.status !== "closed") text = page.content;
    else if (!page || ["fetch_failed", "rate_limited", "server_error"].includes(page.availability.reason)) {
      throw new Error("Role evidence retrieval temporarily unavailable");
    }
  }
  let evidence: RoleEvidence;
  if (text.trim().length < 700) evidence = unknownEvidence(fingerprint, "partial");
  else {
    let response;
    try {
      response = await openai.chat.completions.create({
        model: roleLearningLimits().model, max_completion_tokens: 8192,
        messages: [{ role: "system", content: ROLE_ANALYSIS_INSTRUCTIONS },
          { role: "user", content: JSON.stringify({ title: posting.title, posting: text.slice(0, 16000) }) }],
      }, { timeout: 60_000 });
    } catch (err) {
      reportModelError("role_learning", err);
      throw err;
    }
    const raw = response.choices[0]?.message?.content ?? "";
    evidence = validateRoleAnalysis(JSON.parse(raw.replace(/```(?:json)?/g, "").trim()), posting.title, text);
    evidence.sourceFingerprint = evidence.fingerprint;
    // Key against stored input, even if the safe destination provided richer text.
    evidence.fingerprint = fingerprint;
  }
  // Do not attach an obsolete response after a concurrent edit.
  await db.update(p).set({ roleEvidence: evidence }).where(and(eq(p.id, postingId), eq(p.userId, userId),
    eq(p.title, posting.title), eq(p.fullDescription, posting.fullDescription),
    posting.link ? eq(p.link, posting.link) : isNull(p.link)));
  notifyRoleLearning(userId);
}

/** Queue evidence-only work without rescore, fit-report writes or lease stealing. */
export async function enqueueRoleEvidence(userId: string, postingId: number, retry = false): Promise<void> {
  await db.insert(jobs).values({ userId, postingId, learningOnly: true })
    .onConflictDoUpdate({
      target: [jobs.userId, jobs.postingId],
      set: { status: "queued", learningOnly: true, attempts: 0, runAfter: new Date(), requestedAt: new Date() },
      setWhere: retry ? or(eq(jobs.status, "completed"), eq(jobs.status, "failed")) : eq(jobs.status, "completed"),
    });
}

export async function retryRoleEvidence(postingId: number, userId: string): Promise<void> {
  await db.update(p).set({ roleEvidence: null, rolePreference: null }).where(and(eq(p.id, postingId), eq(p.userId, userId)));
  await enqueueRoleEvidence(userId, postingId, true);
  notifyRoleLearning(userId);
}

export async function markRoleEvidenceUnavailable(postingId: number, userId: string): Promise<void> {
  const [posting] = await db.select({ title: p.title, fullDescription: p.fullDescription, link: p.link }).from(p)
    .where(and(eq(p.id, postingId), eq(p.userId, userId)));
  if (!posting) return;
  await db.update(p).set({ roleEvidence: unknownEvidence(evidenceFingerprint(posting.title, posting.fullDescription, posting.link)) })
    .where(and(eq(p.id, postingId), eq(p.userId, userId), eq(p.title, posting.title), eq(p.fullDescription, posting.fullDescription),
      posting.link ? eq(p.link, posting.link) : isNull(p.link)));
  notifyRoleLearning(userId);
}
const dirtyUsers = new Set<string>();
const running = new Set<string>();
let started = false;
export function notifyRoleLearning(userId: string): void { dirtyUsers.add(userId); }

export function roleLearningRevision(history: unknown, settings: unknown, config: RoleLearningConfig, now = Date.now()): string {
  // Persisted recommendations must age even when there have been no new actions.
  // A daily epoch bounds the refresh work while limiting stale recency to one day.
  return createHash("sha256").update(JSON.stringify([ROLE_EVIDENCE_VERSION, config, settings, history, Math.floor(now / 86_400_000)])).digest("hex");
}

export async function refreshRoleLearning(userId: string): Promise<void> {
  if (running.has(userId)) return;
  running.add(userId);
  try {
    const [profile] = await db.select({ settings: profiles.roleLearningSettings }).from(profiles).where(eq(profiles.userId, userId));
    if (!profile) return;
    const settings = profile.settings ?? DEFAULT_ROLE_SETTINGS;
    const limits = roleLearningLimits();
    const history = (await loadResponseHistory(userId)).slice(0, limits.history);
    const config = roleLearningConfig();
    const revision = roleLearningRevision(history, settings, config);
    // Metadata only. Page through stale revisions on subsequent ticks, not the request path.
    const candidates = await db.select().from(p).where(and(eq(p.userId, userId), isNull(p.deletedAt), isNull(p.closedAt),
      or(sql`coalesce(${p.rolePreference}->>'revision', '') <> ${revision}`,
        sql`coalesce(${p.rolePreference}->>'evidenceAt', '') <> coalesce(${p.roleEvidence}->>'analyzedAt', '')`))).orderBy(desc(p.createdAt)).limit(100);
    const prepared = candidates.length && settings.enabled ? prepareRoleExamples(history, settings) : [];
    for (const candidate of candidates) {
      const currentEvidence = candidate.roleEvidence?.fingerprint === evidenceFingerprint(candidate.title, candidate.fullDescription, candidate.link) ? candidate.roleEvidence : null;
      const preference = evaluateRolePreferences(currentEvidence, history, settings, config, Date.now(),
        prepared.map(group => group.filter(e => !(e.company === candidate.company && e.title === candidate.title))).filter(group => group.length));
      // Settings can change while analysis is running: never publish an older reset/enable state.
      await db.update(p).set({ rolePreference: { ...preference, revision, evidenceAt: candidate.roleEvidence?.analyzedAt ?? null } }).where(and(eq(p.id, candidate.id), eq(p.userId, userId),
        sql`exists (select 1 from user_profiles u where u.user_id = ${userId} and u.role_learning_settings = ${JSON.stringify(settings)}::jsonb)`));
      // Yield between metadata writes; background refresh must not monopolize the API event loop.
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    if (!settings.enabled) return;
    // Only recent response-bearing history plus recent upcoming candidates; no unlimited historical backfill.
    const examples = await db.select({ id: p.id, title: p.title, link: p.link, fullDescription: p.fullDescription, roleEvidence: p.roleEvidence,
      at: sql`greatest(${p.appliedAt}, ${f.createdAt}, (${f.clarification}->>'answeredAt')::timestamptz, ${p.deletedAt})` })
      .from(p).leftJoin(f, and(eq(f.userId, userId), eq(f.jobPostingId, p.id)))
      .where(and(eq(p.userId, userId), isNull(p.closedAt),
        sql`coalesce(${p.deletedBy}, '') not in ('duplicate', 'sweep', 'location_rule')`,
        or(isNotNull(p.appliedAt), sql`${f.kind} in ('too_junior', 'wrong_domain', 'more_like_this')`,
          sql`${f.kind} = 'not_my_role' and ${f.clarification}->>'status' = 'answered'`)))
      .orderBy(desc(sql`greatest(${p.appliedAt}, ${f.createdAt}, (${f.clarification}->>'answeredAt')::timestamptz, ${p.deletedAt})`)).limit(limits.history);
    const upcoming = await db.select({ id: p.id, title: p.title, link: p.link, fullDescription: p.fullDescription, roleEvidence: p.roleEvidence })
      .from(p).where(and(eq(p.userId, userId), isNull(p.deletedAt), isNull(p.closedAt))).orderBy(desc(p.createdAt)).limit(500);
    const eligibleExamples = examples.filter(e => !settings.resetAt || (e.at && new Date(String(e.at)).getTime() > Date.parse(settings.resetAt)));
    let queued = 0;
    for (const candidate of [...eligibleExamples, ...upcoming]) {
      if (queued >= limits.batch) break;
      if (candidate.roleEvidence?.version === ROLE_EVIDENCE_VERSION && candidate.roleEvidence.fingerprint === evidenceFingerprint(candidate.title, candidate.fullDescription, candidate.link)) continue;
      // Failed work keeps its durable retry limit; do not reset attempts every tick.
      const inserted = await db.select({ status: jobs.status, learningOnly: jobs.learningOnly }).from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.postingId, candidate.id)));
      if (inserted[0] && inserted[0].status !== "completed") continue;
      await enqueueRoleEvidence(userId, candidate.id);
      queued++;
    }
  } finally { running.delete(userId); }
}

export function startRoleLearningScheduler(): void {
  if (started) return;
  started = true;
  let ticking = false;
  let cursor = "";
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      const users = await db.select({ userId: profiles.userId }).from(profiles)
        .where(sql`${profiles.userId} > ${cursor}`).orderBy(profiles.userId).limit(10);
      cursor = users.length === 10 ? users.at(-1)!.userId : "";
      const selected = [...new Set([...dirtyUsers].slice(0, 10).concat(users.map(u => u.userId)))];
      for (const userId of selected) {
        dirtyUsers.delete(userId);
        await refreshRoleLearning(userId).catch(err => logger.warn({ err }, "Role preference refresh deferred"));
      }
    } finally { ticking = false; }
  };
  setInterval(() => { void tick().catch(err => logger.error({ err }, "Role learning scheduler failed")); }, 15_000).unref();
}
