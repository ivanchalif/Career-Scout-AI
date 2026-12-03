import type { JobPosting } from "@workspace/api-client-react";

export function preferenceAdjustment(posting: Pick<JobPosting, "preferenceAdjustment" | "rolePreference">): number {
  return Math.max(-20, Math.min(12, (posting.preferenceAdjustment ?? 0) + (posting.rolePreference?.adjustment ?? 0)));
}
