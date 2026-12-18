import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db, jobPostingsTable as postings, jobPostingFeedbackTable as feedback } from "@workspace/db";

/** Derive blocks from current feedback, so Undo/change-reason releases only its
 * own block and never overwrites manual include/exclude settings. No history cap. */
export async function loadDismissalBlockedCompanies(userId: string): Promise<{
  fakeJobCompanies: string[];
  workdayCompanies: string[];
}> {
  const rows = await db
    .select({ company: postings.company, kind: feedback.kind })
    .from(postings)
    .leftJoin(feedback, and(eq(feedback.jobPostingId, postings.id), eq(feedback.userId, userId)))
    .where(and(
      eq(postings.userId, userId),
      isNotNull(postings.deletedAt),
      inArray(feedback.kind, ["fake_job", "workday"]),
    ));

  const fakeJobCompanies = [...new Set(
    rows.filter((row) => row.kind === "fake_job").map((row) => row.company).filter((company) => company.trim()),
  )];
  const workdayCompanies = [...new Set(
    rows.filter((row) => row.kind === "workday").map((row) => row.company).filter((company) => company.trim()),
  )];
  return { fakeJobCompanies, workdayCompanies };
}

export async function loadFakeJobCompanies(userId: string): Promise<string[]> {
  return (await loadDismissalBlockedCompanies(userId)).fakeJobCompanies;
}
