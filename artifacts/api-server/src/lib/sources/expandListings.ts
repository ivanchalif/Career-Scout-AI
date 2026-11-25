import type { OnlineJobCandidate } from "./arbeitnow";
import { jobLinkKind } from "./jobLinks";
import { canonicalizeJobUrl } from "../dedup";

type FetchListing = (url: string, provider: string) => Promise<OnlineJobCandidate[]>;

/** Expand known category/company boards once, never import the board as a job. */
export async function expandSearchListings(
  candidates: OnlineJobCandidate[],
  fetchListing: FetchListing,
  warn: (message: string) => void,
  options: { run?: number; onDeferred?: (pages: number) => void } = {},
): Promise<OnlineJobCandidate[]> {
  const result: OnlineJobCandidate[] = [];
  const visited = new Set<string>();
  const boards = [...new Set(candidates.filter(candidate => jobLinkKind(candidate.url) === "listing")
    .map(candidate => canonicalizeJobUrl(candidate.url)))];
  const start = boards.length ? ((options.run ?? 0) * 3) % boards.length : 0;
  const selected = new Set(Array.from({ length: Math.min(3, boards.length) },
    (_, offset) => boards[(start + offset) % boards.length]!));
  // A deliberate request budget is not a source failure. Rotate the selected
  // boards so stable search results do not permanently starve later pages.
  if (boards.length > selected.size) options.onDeferred?.(boards.length - selected.size);
  for (const candidate of candidates) {
    if (jobLinkKind(candidate.url) !== "listing") {
      result.push(candidate);
      continue;
    }
    const key = canonicalizeJobUrl(candidate.url);
    if (visited.has(key)) continue;
    visited.add(key);
    if (!selected.has(key)) continue;
    try {
      const jobs = await fetchListing(candidate.url, candidate.provider);
      result.push(...jobs.filter(job => jobLinkKind(job.url) !== "listing").slice(0, 120));
    } catch (error) {
      warn(`Could not extract jobs from ${candidate.url}: ${error instanceof Error ? error.message : "page request failed"}`);
    }
  }
  return result;
}
