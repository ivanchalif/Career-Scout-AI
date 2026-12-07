import { jobLinkKind } from "./sources/jobLinks";
import type { JobIdentityEvidence } from "@workspace/db";
import { hasComparableJobDescription } from "./jobContentQuality";

export type DuplicateCandidate = {
  id?: number; title: string; company: string; link?: string | null;
  location?: string | null; fullDescription?: string | null;
  jobIdentity?: JobIdentityEvidence | null;
};
export type DuplicateDecision = { kind: "distinct" | "review" | "duplicate"; evidence: string[] };

/** Exact text only: do not erase specialty, punctuation or seniority differences. */
export function exactTitleCompanyKey(posting: DuplicateCandidate): string | null {
  const clean = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
  const title = clean(posting.title), company = clean(posting.company);
  if (!title || !company || /^(unknown|not specified|not provided|n\/a)$/.test(company)) return null;
  return `text:${JSON.stringify([title, company])}`;
}

export function duplicateMatchKeys(posting: DuplicateCandidate): string[] {
  const exact = exactTitleCompanyKey(posting);
  return [...jobIdentityKeys(posting), ...(exact ? [exact] : [])];
}

export function canonicalizeJobUrl(rawUrl: string): string {
  try {
    let url = new URL(rawUrl.trim());
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return "";
    const isLinkedIn = (candidate: URL) => /^(?:www\.|m\.)?linkedin\.com$/i.test(candidate.hostname)
      && ["http:", "https:"].includes(candidate.protocol) && !candidate.username && !candidate.password;
    // Email links may wrap a public posting in a login URL. Never follow arbitrary
    // redirects or retain login tokens in the identity of an individual job.
    if (isLinkedIn(url)) {
      for (let depth = 0; depth < 3; depth++) {
        const id = url.pathname.match(/^\/(?:comm\/)?jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1];
        if (id) return `https://linkedin.com/jobs/view/${id}`;
        const redirect = url.searchParams.get("session_redirect");
        if (!redirect) break;
        const target = new URL(redirect, "https://linkedin.com");
        if (!isLinkedIn(target)) break;
        url = target;
      }
    }
    if (/^(?:www\.)?jobright\.ai$/i.test(url.hostname)) {
      const id = url.pathname.match(/^\/jobs\/info\/([a-z0-9-]+)\/?$/i)?.[1];
      if (id) return `https://jobright.ai/jobs/info/${id}`;
    }
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|ref$|source$|src$|gclid$|fbclid$|trk$)/i.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    url.searchParams.sort();
    return url.toString();
  } catch { return ""; }
}

/** Legal suffixes only; meaningful employer words are never discarded. */
export function normalizeEmployer(value: string): string {
  return value.normalize("NFKC").toLowerCase()
    .replace(/[.,]/g, "")
    .replace(/\b(?:incorporated|inc|llc|ltd|limited|corporation|corp|plc|gmbh)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

export function normalizeTitle(value: string): string {
  return value.toLowerCase().replace(/\bmgmt\b/g, "management").replace(/\bmgr\b/g, "manager")
    .replace(/\bsvp\b/g, "senior vice president").replace(/\bevp\b/g, "executive vice president")
    .replace(/\bvp\b/g, "vice president").replace(/\bdir\b/g, "director")
    .replace(/\bsr\b/g, "senior").replace(/\bjr\b/g, "junior")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

/** Unknown collection/tracking URLs are not evidence of one specific opening. */
export function individualJobUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const canonical = canonicalizeJobUrl(raw);
    if (!canonical) return null;
    const url = new URL(canonical);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    if (/\/(?:login|signin|sign-in|signup|sign-up|auth|oauth|search|apply)(?:\/|$)/i.test(url.pathname)
      && !atsIdentityForApply(url)) return null;
    if (jobLinkKind(canonical) === "listing") return null;
    if (jobLinkKind(canonical) === "job") return canonical;
    if (/\b(?:search|category|department|team|board|all-jobs)\b/i.test(url.pathname)) return null;
    const jobId = ["jobId", "job_id", "jid", "gh_jid", "requisitionId"].find((key) => url.searchParams.get(key));
    if (jobId || /\/(?:jobs?|careers?|positions?|openings?|requisitions?)\/.+/i.test(url.pathname)) return canonical;
    return null;
  } catch { return null; }
}

function atsIdentityForApply(url: URL): boolean {
  return /^jobs(?:\.eu)?\.lever\.co$/.test(url.hostname) && /^\/[^/]+\/[^/]+\/apply\/?$/.test(url.pathname);
}

/** Indexable proof of identity, shared by import, dashboard and review paths. */
export function jobIdentityKeys(posting: DuplicateCandidate): string[] {
  const url = individualJobUrl(posting.link);
  const ats = atsIdentity(posting.link);
  return [
    ...(url ? [`url:${url}`] : []),
    ...(ats ? [`ats:${ats.scope}:${ats.id}`] : []),
    ...verifiedIdentityKeys(posting.jobIdentity),
  ];
}

function verifiedIdentityKeys(evidence?: JobIdentityEvidence | null): string[] {
  if (evidence?.version !== 1 || evidence.status !== "verified") return [];
  const url = individualJobUrl(evidence.originalUrl);
  const ats = atsIdentity(url);
  return [...(url ? [`url:${url}`] : []), ...(ats ? [`ats:${ats.scope}:${ats.id}`] : [])];
}

/** ATS IDs include employer scope; provider-wide job IDs include provider scope. */
export function atsIdentity(raw?: string | null): { scope: string; id: string } | null {
  if (!raw) return null;
  try {
    const url = new URL(canonicalizeJobUrl(raw));
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const parts = url.pathname.split("/").filter(Boolean);
    if (host === "linkedin.com" && /^\/jobs\/view\/\d+$/.test(url.pathname))
      return { scope: "linkedin", id: parts[2] };
    if (host === "jobright.ai" && /^\/jobs\/info\/[^/]+$/.test(url.pathname))
      return { scope: "jobright", id: parts[2] };
    if (/^jobs(?:\.eu)?\.lever\.co$/.test(host) && jobLinkKind(url.href) === "job" && parts[0] && parts[1] && !["search", "apply"].includes(parts[1]))
      return { scope: `lever:${parts[0].toLowerCase()}`, id: parts[1] };
    if (/^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/.test(host) && parts[0] !== "embed") {
      const id = url.pathname.match(/\/jobs\/(\d+)/)?.[1] ?? url.searchParams.get("gh_jid");
      if (parts[0] && id) return { scope: `greenhouse:${parts[0].toLowerCase()}`, id };
    }
    if (host === "jobs.ashbyhq.com" && jobLinkKind(url.href) === "job" && parts[0] && parts[1])
      return { scope: `ashby:${parts[0].toLowerCase()}`, id: parts[1] };
    if (host.endsWith(".myworkdayjobs.com")) {
      const id = url.pathname.match(/_([^/_]+)\/?$/)?.[1];
      if (id) return { scope: `workday:${host.split(".")[0]}`, id };
    }
    return null;
  } catch { return null; }
}

const words = (value: string) => new Set(normalizeTitle(value).split(" ").filter(Boolean));
function overlap(a: Set<string>, b: Set<string>): number {
  return a.size && b.size ? [...a].filter((word) => b.has(word)).length / Math.max(a.size, b.size) : 0;
}
const GENERIC_TITLE = new Set("senior junior principal staff lead head director vice president executive assistant associate manager management product products engineering engineer software of the and for ii iii iv".split(" "));
function level(title: string): string {
  const normalized = normalizeTitle(title);
  return ["vice president", "head", "director", "principal", "staff", "senior", "junior", "associate"].find((word) => new RegExp(`\\b${word}\\b`).test(normalized)) ?? "unspecified";
}

export function compareJobs(a: DuplicateCandidate, b: DuplicateCandidate): DuplicateDecision {
  return compareJobEvidence(a, b, false);
}

/** Necessary metadata prerequisites, not a duplicate decision. Assume descriptions
 * could match so missing evidence can never prune a legitimate review candidate.
 * Keep this on the same policy path as the final evidence-based comparison.
 */
export function mayMatchJobs(a: DuplicateCandidate, b: DuplicateCandidate): boolean {
  return compareJobEvidence(a, b, true).kind !== "distinct";
}

function compareJobEvidence(a: DuplicateCandidate, b: DuplicateCandidate, assumeDescriptionMatch: boolean): DuplicateDecision {
  const distinct: DuplicateDecision = { kind: "distinct", evidence: [] };
  const aOriginal = atsIdentity(a.jobIdentity?.status === "verified" ? a.jobIdentity.originalUrl : a.link);
  const bOriginal = atsIdentity(b.jobIdentity?.status === "verified" ? b.jobIdentity.originalUrl : b.link);
  const conflictingIdentity = aOriginal && bOriginal && aOriginal.scope === bOriginal.scope && aOriginal.id !== bOriginal.id;
  const bIdentityKeys = new Set(jobIdentityKeys(b));
  // Identity outranks mutable source text and location formatting. A matching
  // entry URL must still not override conflicting verified requisitions.
  if (!conflictingIdentity && jobIdentityKeys(a).some(key => bIdentityKeys.has(key))) {
    return { kind: "duplicate", evidence: ["Same individual posting or employer-scoped requisition"] };
  }
  const exact = exactTitleCompanyKey(a);
  if (exact && exact === exactTitleCompanyKey(b)) {
    const aId = atsIdentity(a.jobIdentity?.status === "verified" ? a.jobIdentity.originalUrl : a.link);
    const bId = atsIdentity(b.jobIdentity?.status === "verified" ? b.jobIdentity.originalUrl : b.link);
    const conflictingId = aId && bId && aId.scope === bId.scope && aId.id !== bId.id;
    const locationA = normalizeTitle(a.location ?? ""), locationB = normalizeTitle(b.location ?? "");
    const conflictingLocation = locationA && locationB && locationA !== locationB;
    const conflictingScope = !assumeDescriptionMatch && hasComparableJobDescription(a.fullDescription) && hasComparableJobDescription(b.fullDescription)
      && overlap(words(a.fullDescription!), words(b.fullDescription!)) < 0.85;
    const discrepancies = [
      ...(conflictingId ? ["Different known requisition IDs"] : []),
      ...(conflictingLocation ? ["Different stated locations"] : []),
      ...(conflictingScope ? ["Substantially different role descriptions"] : []),
    ];
    return discrepancies.length
      ? { kind: "review", evidence: ["Identical job title and company", ...discrepancies, "Review the discrepancy before marking duplicate"] }
      : { kind: "duplicate", evidence: ["Identical job title and company (case and whitespace normalized)"] };
  }
  if (conflictingIdentity && (a.jobIdentity?.status === "verified" || b.jobIdentity?.status === "verified")) return distinct;
  if (a.jobIdentity?.status === "verified" || b.jobIdentity?.status === "verified") {
    const bKeys = new Set(jobIdentityKeys(b));
    if (jobIdentityKeys(a).some((key) => bKeys.has(key)))
      return { kind: "duplicate", evidence: ["Same verified original posting or employer-scoped ATS requisition", ...[
        a.jobIdentity, b.jobIdentity,
      ].filter((item) => item?.status === "verified").flatMap((item) => item!.signals)] };
    const aOriginal = atsIdentity(a.jobIdentity?.status === "verified" ? a.jobIdentity.originalUrl : a.link);
    const bOriginal = atsIdentity(b.jobIdentity?.status === "verified" ? b.jobIdentity.originalUrl : b.link);
    if (aOriginal && bOriginal && aOriginal.scope === bOriginal.scope && aOriginal.id !== bOriginal.id) return distinct;
  }
  const aUrl = individualJobUrl(a.link), bUrl = individualJobUrl(b.link);
  if (aUrl && aUrl === bUrl) return { kind: "duplicate", evidence: ["Same individual-job URL after removing tracking parameters"] };
  const aId = atsIdentity(a.link), bId = atsIdentity(b.link);
  if (aId && bId && aId.scope === bId.scope) {
    if (aId.id !== bId.id) return distinct;
    return { kind: "duplicate", evidence: ["Same employer-scoped ATS requisition ID"] };
  }
  const employer = normalizeEmployer(a.company);
  if (!employer || employer !== normalizeEmployer(b.company)) return distinct;
  // A missing seniority marker is not permission to equate senior and generic roles.
  if (level(a.title) !== level(b.title)) return distinct;
  const aWords = words(a.title), bWords = words(b.title);
  if (overlap(aWords, bWords) < 0.75) return distinct;
  const aSpecific = new Set([...aWords].filter((word) => !GENERIC_TITLE.has(word)));
  const bSpecific = new Set([...bWords].filter((word) => !GENERIC_TITLE.has(word)));
  if (aSpecific.size && bSpecific.size && overlap(aSpecific, bSpecific) < 0.75) return distinct;
  const locationA = normalizeTitle(a.location ?? ""), locationB = normalizeTitle(b.location ?? "");
  if (locationA && locationB && locationA !== locationB) return distinct;
  const descriptionMatch = assumeDescriptionMatch || (hasComparableJobDescription(a.fullDescription) && hasComparableJobDescription(b.fullDescription)
    && overlap(words(a.fullDescription!), words(b.fullDescription!)) >= 0.85);
  const domainMatch = aSpecific.size > 0 && bSpecific.size > 0 && overlap(aSpecific, bSpecific) >= 0.9;
  if (!descriptionMatch && !domainMatch) return distinct;
  return { kind: "review", evidence: [
    "Same employer (legal suffixes normalized)", "Matching role title and seniority",
    ...(domainMatch ? ["Matching specialty or team terms in both titles"] : []),
    ...(descriptionMatch ? ["Closely matching job descriptions"] : []),
    ...(locationA && locationB ? ["Same stated location"] : []),
    "Different or unverified listing identities — review required",
  ] };
}

export function pairKey(a: number, b: number): string {
  return `${Math.min(a, b)}:${Math.max(a, b)}`;
}
