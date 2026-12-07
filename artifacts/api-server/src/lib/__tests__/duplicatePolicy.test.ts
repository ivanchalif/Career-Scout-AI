import { describe, expect, it } from "vitest";
import { atsIdentity, canonicalizeJobUrl, compareJobs, individualJobUrl, normalizeEmployer, normalizeTitle, pairKey } from "../duplicatePolicy";

const a = { title: "Senior Product Manager (AI)", company: "Acme Technologies, Inc.", link: "https://jobs.lever.co/acme/req-1", location: "San Francisco, CA" };
describe("duplicate evidence", () => {
  const loginPage = "LinkedIn Login, Sign in | LinkedIn\nSign in\nPassword\nForgot password?\nSign in with a passkey\n".repeat(5);
  it("normalizes LinkedIn email comm links to the same public posting without retaining tracking", () => {
    const email = "https://www.linkedin.com/comm/jobs/view/4481984881/?midToken=private&trackingId=email";
    const wrapped = "https://www.linkedin.com/uas/login?session_redirect=%2Fjobs%2Fview%2F4481984881%2F";
    expect(canonicalizeJobUrl(email)).toBe("https://linkedin.com/jobs/view/4481984881");
    expect(compareJobs({ ...a, link: email }, { ...a, link: wrapped }).kind).toBe("duplicate");
  });
  it("shared listing identity outranks refreshed page text and location formatting", () => {
    const link = "https://jobright.ai/jobs/info/6a51172c02522b5b722e74fc";
    expect(compareJobs(
      { ...a, link: `${link}?imp_id=new`, fullDescription: "Build platform capabilities and commercial systems. ".repeat(12) },
      { ...a, link: `${link}?imp_id=old`, location: "San Francisco Bay Area", fullDescription: "Drive market strategy and field enablement. ".repeat(12) },
    ).kind).toBe("duplicate");
  });
  it("does not treat a login document as contradictory job scope for identical titles and employers", () => {
    expect(compareJobs(
      { ...a, link: null, fullDescription: loginPage },
      { ...a, link: null, fullDescription: "Lead product strategy and a portfolio of internal technology systems. ".repeat(10) },
    ).kind).toBe("duplicate");
  });
  it("never uses identical login documents to support fuzzy generic-title review", () => {
    expect(compareJobs(
      { ...a, title: "Product Manager", company: "Acme Inc.", link: null, fullDescription: loginPage },
      { ...a, title: "Product Manager", company: "Acme", link: null, fullDescription: loginPage },
    ).kind).toBe("distinct");
  });
  it("shared aggregator URLs cannot override different verified employer requisitions", () => {
    const identity = (id: string) => ({
      version: 1 as const, status: "verified" as const, originalUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
      signals: [], inputUrl: "https://jobright.ai/jobs/info/shared",
      finalUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
      reason: "validated_redirect", observedAt: "2026-12-04T00:00:00Z", redirectChain: [],
    });
    for (const title of [a.title, "Different title"]) {
      const result = compareJobs(
        { ...a, link: "https://jobright.ai/jobs/info/shared", jobIdentity: identity("123") },
        { ...a, title, link: "https://jobright.ai/jobs/info/shared", jobIdentity: identity("456") },
      );
      expect(result.kind).not.toBe("duplicate");
    }
  });
  it("unwraps LinkedIn login redirects and ignores email tracking", () => {
    const publicUrl = "https://www.linkedin.com/jobs/view/4485526932/";
    const wrapper = `https://www.linkedin.com/uas/login?session_redirect=${encodeURIComponent(`${publicUrl}?trackingId=first`)}&skipRedirect=true`;
    const other = `https://www.linkedin.com/ssr-login/passwordless-email-login?session_redirect=${encodeURIComponent(`${publicUrl}?trackingId=second`)}&otpToken=not-a-real-token`;
    expect(canonicalizeJobUrl(wrapper)).toBe("https://linkedin.com/jobs/view/4485526932");
    expect(compareJobs({ ...a, link: wrapper }, { ...a, link: other }).kind).toBe("duplicate");
    expect(compareJobs({ ...a, link: wrapper }, { ...a, link: publicUrl }).kind).toBe("duplicate");
  });
  it.each([
    "https://evil.example/jobs/view/4485526932",
    "https://linkedin.com.evil.example/jobs/view/4485526932",
    "https://user:pass@linkedin.com/jobs/view/4485526932",
    "javascript:alert(1)",
  ])("does not trust unsafe or foreign LinkedIn redirect targets: %s", (target) => {
    const link = `https://www.linkedin.com/uas/login?session_redirect=${encodeURIComponent(target)}`;
    expect(individualJobUrl(link)).toBeNull();
  });
  it("recognizes stable Jobright IDs despite changing impression IDs", () => {
    const link = "https://jobright.ai/jobs/info/6ac43d34064da25272e12265";
    expect(compareJobs({ ...a, link: `${link}?imp_id=first&utm_source=email` },
      { ...a, link: `${link}?imp_id=second&utm_source=another` }).kind).toBe("duplicate");
  });
  it.each([
    ["https://linkedin.com/jobs/view/123", "https://linkedin.com/jobs/view/456"],
    ["https://jobright.ai/jobs/info/abc", "https://jobright.ai/jobs/info/def"],
  ])("offers review for the discrepancy of distinct provider IDs despite matching text", (first, second) => {
    expect(compareJobs({ ...a, link: first }, { ...a, link: second }).kind).toBe("review");
  });
  it("preserves functional job identifiers on unknown providers", () => {
    expect(canonicalizeJobUrl("https://example.org/jobs?jobId=123"))
      .not.toBe(canonicalizeJobUrl("https://example.org/jobs?jobId=456"));
  });
  it("rejects the real Uber/Cultura false positive", () => {
    expect(compareJobs(
      { title: "Sr Product Manager - Uber Parcel", company: "Uber Technologies, Inc." },
      { title: "Product Manager", company: "Cultura Technologies" },
    ).kind).toBe("distinct");
  });
  it("keeps meaningful employer words and parenthetical title details", () => {
    expect(normalizeEmployer("Cultura Technologies, Inc.")).toBe("cultura technologies");
    expect(normalizeEmployer("Uber Technologies, Inc.")).toBe("uber technologies");
    expect(normalizeTitle(a.title)).toContain("ai");
  });
  it("recognizes exact individual URLs despite tracking", () => {
    expect(compareJobs(a, { ...a, title: "Different source wording", link: `${a.link}?utm_source=mail` }).kind).toBe("duplicate");
  });
  it("recognizes the same employer-scoped requisition across apply URLs", () => {
    expect(compareJobs(a, { ...a, link: `${a.link}/apply` }).kind).toBe("duplicate");
  });
  it("does not confuse IDs at different employers", () => {
    expect(compareJobs(a, { ...a, company: "Different Employer", link: "https://jobs.lever.co/other/req-1" }).kind).toBe("distinct");
  });
  it("different requisition IDs require review for otherwise identical jobs", () => {
    expect(compareJobs(a, { ...a, link: "https://jobs.lever.co/acme/req-2" }).kind).toBe("review");
  });
  it.each(["https://example.com", "https://example.com/careers", "https://jobs.lever.co/acme", "https://example.com/jobs/search", "https://example.com/jobs?department=product"])("does not equate collection URLs: %s", (link) => {
    expect(individualJobUrl(link)).toBeNull();
    expect(compareJobs({ ...a, title: "Product Manager", link }, { ...a, title: "Software Engineer", link }).kind).not.toBe("duplicate");
  });
  it("automatically classifies identical titles and companies without requiring a link or review", () => {
    expect(compareJobs({ ...a, title: "Product Manager", link: null }, { ...a, title: " product  manager ", link: null }).kind).toBe("duplicate");
  });
  it("same employer/title/specialty offers review, never automatic removal", () => {
    const result = compareJobs({ ...a, link: null }, { ...a, company: "Acme Technologies", link: null });
    expect(result.kind).toBe("review");
    expect(result.evidence).toContain("Matching specialty or team terms in both titles");
  });
  it.each([
    { title: "Junior Product Manager (AI)" },
    { title: "Senior Product Manager (Security)" },
    { company: "Other Technologies" },
  ])("meaningful role or employer differences prevent review: %j", (change) => {
    expect(compareJobs({ ...a, link: null }, { ...a, link: null, ...change }).kind).toBe("distinct");
  });
  it("retains review for a location or scope discrepancy despite identical titles", () => {
    expect(compareJobs({ ...a, link: null }, { ...a, link: null, location: "Alpharetta, GA" }).kind).toBe("review");
    expect(compareJobs({ ...a, link: null, fullDescription: "Build AI models and research machine learning systems. ".repeat(10) },
      { ...a, link: null, fullDescription: "Manage retail inventory freight shipping and logistics warehouses. ".repeat(10) }).kind).toBe("review");
  });
  it.each(["", "Unknown", "Not specified"])("does not automatically equate missing employer identity: %s", (company) => {
    expect(compareJobs({ title: "Product Manager", company }, { title: "Product Manager", company }).kind).not.toBe("duplicate");
  });
  it("only substantially matching descriptions support generic-title review", () => {
    const description = "Lead cross functional product strategy, roadmap delivery and customer research across the platform. ".repeat(4);
    expect(compareJobs({ ...a, title: "Product Manager", link: null, fullDescription: description },
      { ...a, title: "Product Manager", link: null, fullDescription: description }).kind).toBe("duplicate");
  });
  it("scopes ATS IDs to both vendor and employer", () => {
    expect(atsIdentity(a.link)).toEqual({ scope: "lever:acme", id: "req-1" });
    expect(pairKey(10, 2)).toBe("2:10");
  });
});
