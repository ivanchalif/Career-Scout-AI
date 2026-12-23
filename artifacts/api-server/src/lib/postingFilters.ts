import { bayAreaFilterReason } from "./bayAreaFilter";
import { isHiddenByWorkday } from "./workdayFilter";

export type PostingVisibility = {
  fakeJobCompanies?: string[];
  workdayCompanies?: string[];
  companyFilterSettings?: { mode: string; companies: string[]; excludeWorkday?: boolean; bayAreaNonRemoteOnly?: boolean } | null;
  titleExcludeKeywords?: string[] | null;
};
export function companyBlockKey(company: string): string {
  return company.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
export function fakeJobCompanyMatch(company: string, blocked: string[] = []): string | undefined {
  const key = companyBlockKey(company);
  return key ? blocked.find(entry => companyBlockKey(entry) === key) : undefined;
}
export function fakeJobCompanies(postings: Array<{ company: string; deletedAt?: unknown; dismissalReason?: string | null }>): string[] {
  return [...new Set(postings.filter(p => p.deletedAt && p.dismissalReason === "fake_job" && companyBlockKey(p.company))
    .map(p => p.company))];
}
export function workdayCompanies(postings: Array<{ company: string; deletedAt?: unknown; dismissalReason?: string | null }>): string[] {
  return [...new Set(postings.filter(p => p.deletedAt && p.dismissalReason === "workday" && companyBlockKey(p.company))
    .map(p => p.company))];
}
export type DuplicateFilterMatch = { id: number; title: string; company: string; status: "applied" | "dismissed" | "active" };
export function postingFilterReason(
  posting: { title: string; company: string; link?: string | null; location?: string | null; remoteType?: string | null; fullDescription?: string | null; deletedBy?: string | null;
    jobIdentity?: { finalUrl?: string | null; originalUrl?: string | null } | null },
  profile?: PostingVisibility | null,
  duplicateMatches: DuplicateFilterMatch[] = [],
) {
  const settings = profile?.companyFilterSettings;
  const fakeCompany = fakeJobCompanyMatch(posting.company, profile?.fakeJobCompanies);
  const workdayCompany = fakeJobCompanyMatch(posting.company, profile?.workdayCompanies);
  const matchedCompany = settings?.companies.find((entry) =>
    posting.company.toLowerCase().includes(entry.toLowerCase()) || entry.toLowerCase().includes(posting.company.toLowerCase()));
  const companyReason = fakeCompany ? `Company blocked by Fake Job dismissal: "${fakeCompany}"`
    : workdayCompany ? `Company blocked by Workday dismissal: "${workdayCompany}"`
    : settings?.mode === "include" && !matchedCompany ? "Not in allowlist"
    : settings?.mode === "exclude" && matchedCompany ? `Excluded: "${matchedCompany}"` : null;
  const titleReasons = (profile?.titleExcludeKeywords ?? []).filter((keyword) => posting.title.toLowerCase().includes(keyword.toLowerCase()));
  const locationReason = bayAreaFilterReason(posting, settings);
  const byAts = isHiddenByWorkday(posting, settings);
  if (!companyReason && !titleReasons.length && !locationReason && !byAts && !duplicateMatches.length) return null;
  return {
    byDuplicate: duplicateMatches.length > 0, duplicateMatches,
    byLocation: !!locationReason, locationReason, byAts,
    byCompany: !!companyReason, companyReason, byTitle: !!titleReasons.length, titleReasons,
  };
}
