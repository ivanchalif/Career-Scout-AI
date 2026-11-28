import { and, eq, isNotNull } from "drizzle-orm";
import { db, jobPostingsTable as postings, jobPostingFeedbackTable as feedback } from "@workspace/db";

/** Derive blocks from current feedback, so Undo/change-reason releases only its
 * own block and never overwrites manual include/exclude settings. No history cap. */
export async function loadFakeJobCompanies(userId: string): Promise<string[]> {
  const rows = await db.select({ company: postings.company }).from(postings)
    .leftJoin(feedback, and(eq(feedback.jobPostingId, postings.id), eq(feedback.userId, userId)))
    .where(and(eq(postings.userId, userId), isNotNull(postings.deletedAt), eq(feedback.kind, "fake_job")));
  return [...new Set(rows.map(row => row.company).filter(company => company.trim()))];
}
