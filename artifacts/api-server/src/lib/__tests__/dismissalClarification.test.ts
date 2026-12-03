import { describe, expect, it } from "vitest";
import { needsDismissalClarification, buildClarificationQuestion, currentClarification, clarificationFingerprint } from "../dismissalClarification";
import { unknownEvidence, evidenceFingerprint } from "../roleEvidence";
const posting = { title: "Senior Product Manager", fullDescription: "Full posting text ".repeat(60), link: "https://jobs.example/1" };
const fact = (value: string) => ({ value, confidence: 0.95, excerpt: "Own the product strategy and roadmap." });
function clearPosting() {
  const evidence = unknownEvidence(evidenceFingerprint(posting.title, posting.fullDescription, posting.link), "full");
  evidence.domains = { function: [fact("product management")], product: [fact("healthcare")], industry: [] };
  evidence.scope.ownership = fact("product");
  evidence.scope.strategy = fact("strategy");
  return { ...posting, roleEvidence: evidence };
}
describe("clarification questions are grounded in uncertainty", () => {
  it("asks for missing or mixed domain evidence, but not for a clear supported domain", () => {
    expect(needsDismissalClarification(posting, "wrong_domain")).toBe(true);
    const clear = clearPosting();
    expect(needsDismissalClarification(clear, "wrong_domain")).toBe(false);
    clear.roleEvidence.domains.product.push({ ...fact("ai"), confidence: 0.6 });
    expect(needsDismissalClarification(clear, "wrong_domain")).toBe(true);
  });
  it("does not treat experience alone as clear responsibility scope", () => {
    const p = clearPosting();
    p.roleEvidence.scope.strategy.value = null!;
    p.roleEvidence.scope.experience = fact("5 years");
    expect(needsDismissalClarification(p, "too_junior")).toBe(true);
  });
  it("never interrupts duplicate, closure, ATS or fake-job shortcuts", () => {
    for (const kind of ["duplicate", "already_closed", "workday", "fake_job"]) {
      expect(buildClarificationQuestion(posting, { kind, createdAt: new Date() })).toBeNull();
    }
  });
  it("asks for generic role and ambiguous location reasons", () => {
    expect(needsDismissalClarification(clearPosting(), "not_my_role")).toBe(true);
    expect(needsDismissalClarification({ ...posting, location: "Remote" }, "wrong_location")).toBe(true);
    expect(needsDismissalClarification({ ...posting, location: "Boston, MA" }, "wrong_location")).toBe(false);
  });
  it("rejects previously answered clarification after the input, feedback version or reason changed", () => {
    const createdAt = new Date("2026-12-01T12:00:00Z");
    const feedback = { kind: "wrong_domain", createdAt, clarification: {
      status: "answered" as const, reason: "wrong_domain", choice: "domain:ai",
      feedbackAt: createdAt.toISOString(), fingerprint: clarificationFingerprint(posting),
    } };
    expect(currentClarification(posting, feedback)).not.toBeNull();
    expect(currentClarification({ ...posting, link: "https://jobs.example/2" }, feedback)).toBeNull();
    expect(currentClarification(posting, { ...feedback, kind: "too_junior" })).toBeNull();
    expect(currentClarification(posting, { ...feedback, createdAt: new Date() })).toBeNull();
  });
});
