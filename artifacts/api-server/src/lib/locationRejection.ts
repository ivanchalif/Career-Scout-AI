import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, jobPostingsTable as p, jobPostingFeedbackTable as f, userProfilesTable as u } from "@workspace/db";
import { bayAreaFilterReason } from "./bayAreaFilter";
import { logger } from "./logger";

/**
 * Dismisses unapplied jobs that break the location rule, with reason "location".
 * deletedBy "location_rule" keeps these out of preference learning.
 */
export async function rejectOutOfAreaPostings(): Promise<number> {
  const rows = await db.select({
    id: p.id, userId: p.userId, title: p.title, location: p.location, remoteType: p.remoteType,
    fullDescription: p.fullDescription, deletedBy: p.deletedBy, settings: u.companyFilterSettings,
  }).from(p).leftJoin(u, eq(u.userId, p.userId)).where(and(
    isNull(p.deletedAt), isNull(p.closedAt), isNull(p.appliedAt), isNotNull(p.location),
    sql`${p.deletedBy} is distinct from 'location_override'`,
  ));
  let rejected = 0;
  for (const row of rows) {
    if (!bayAreaFilterReason(row, row.settings)) continue;
    await db.transaction(async (tx) => {
      const owned = and(eq(f.userId, row.userId), eq(f.jobPostingId, row.id));
      const [updated] = await tx.update(p)
        .set({ deletedAt: new Date(), deletedBy: "location_rule", dismissalUndoToken: null, dismissalPreviousFeedback: null })
        .where(and(eq(p.id, row.id), eq(p.userId, row.userId), isNull(p.deletedAt), isNull(p.appliedAt),
          sql`${p.deletedBy} is distinct from 'location_override'`))
        .returning({ id: p.id });
      if (!updated) return;
      const [previous] = await tx.select().from(f).where(owned);
      if (previous) {
        await tx.update(p).set({ dismissalPreviousFeedback: {
          kind: previous.kind, createdAt: previous.createdAt.toISOString(),
          ...(previous.clarification ? { clarification: previous.clarification } : {}),
        } }).where(eq(p.id, row.id));
      }
      await tx.insert(f).values({ userId: row.userId, jobPostingId: row.id, kind: "wrong_location" })
        .onConflictDoUpdate({ target: [f.userId, f.jobPostingId], set: { kind: "wrong_location", createdAt: new Date(), clarification: null } });
      rejected++;
    });
  }
  return rejected;
}

export function startLocationRejectionScheduler(): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const rejected = await rejectOutOfAreaPostings();
      if (rejected) logger.info({ rejected }, "locationRejection: rejected out-of-area postings");
    } catch (err) {
      logger.error({ err }, "locationRejection: sweep failed");
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(run, 30_000).unref();
}
