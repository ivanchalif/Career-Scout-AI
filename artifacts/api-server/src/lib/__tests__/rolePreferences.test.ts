import { describe, expect, it } from "vitest";
import type { RoleEvidence, RoleFact } from "@workspace/db";
import { evaluateRolePreferences, type RoleExample } from "../rolePreferences";
import { evidenceFingerprint, unknownEvidence, validateRoleAnalysis } from "../roleEvidence";

const now = Date.parse("2026-12-01T12:00:00Z");
const fact = (value: string | null, confidence = 0.95, excerpt = "Own the roadmap for a single product.") : RoleFact => ({ value, confidence, excerpt: value ? excerpt : "" });
function evidence(overrides: Partial<RoleEvidence> = {}): RoleEvidence {
  return {
    ...unknownEvidence("fingerprint"), completeness: "full",
    scope: { leadership: fact("individual contributor"), peopleManagement: fact(null), ownership: fact("product"), strategy: fact("execution"), experience: fact("5 years") },
    domains: { function: [fact("product management")], product: [fact("healthcare")], industry: [fact("enterprise software")] },
    ...overrides,
  };
}
function example(kind: string, index: number, roleEvidence = evidence()): RoleExample {
  return { kind, title: "Senior Product Manager", company: `Employer ${index}`, location: null,
    link: `https://jobs.example/role/${index}`, at: "2026-11-30T12:00:00Z", roleEvidence };
}
const run = (ev = evidence(), rows = [1, 2, 3].map(i => example("too_junior", i))) => evaluateRolePreferences(ev, rows, undefined, undefined, now);
describe("full-posting role preference learning", () => {
  const clarified = (row: RoleExample, choice: string): RoleExample => ({ ...row, clarification: { status: "answered", reason: row.kind, choice } });
  it("uses a user's specific domain answer to resolve mixed training examples, without hiding mixed candidates", () => {
    const mixed = evidence({ domains: { ...evidence().domains, product: [fact("healthcare"), fact("ai")] } });
    const history = [1, 2, 3].map(i => clarified(example("wrong_domain", i, mixed), "domain:ai"));
    const ai = evidence({ domains: { ...evidence().domains, product: [fact("ai")] } });
    expect(run(ai, history).adjustment).toBe(-6);
    expect(run(evidence(), history).adjustment).toBe(0);
    expect(run(mixed, history).adjustment).toBe(0);
  });
  it("keeps unanswered, skipped, other and only-this-job clarification neutral", () => {
    for (const value of [
      { status: "pending" as const }, { status: "skipped" as const },
      { status: "answered" as const, choice: "only_this_job" }, { status: "answered" as const, choice: "other" },
    ]) {
      const history = [1, 2, 3].map(i => ({ ...example("too_junior", i), clarification: { ...value, reason: "too_junior" } }));
      expect(run(evidence(), history).adjustment).toBe(0);
    }
  });
  it("learns a clarified scope dimension only with matching supported facts and function", () => {
    const uncertain = evidence({ scope: { ...evidence().scope, leadership: fact("ic leadership", 0.7) } });
    const history = [1, 2, 3].map(i => clarified(example("too_junior", i, uncertain), "scope:ownership"));
    expect(run(evidence(), history).adjustment).toBe(-6);
    expect(run(evidence({ scope: { ...evidence().scope, ownership: fact(null) } }), history).adjustment).toBe(0);
    expect(run(evidence({ domains: { ...evidence().domains, function: [fact("engineering")] } }), history).adjustment).toBe(0);
  });
  it("does not combine different clarified issues to meet the repeated-pattern threshold", () => {
    const history = ["scope:ownership", "scope:strategy", "scope:leadership"].map((choice, i) => clarified(example("too_junior", i), choice));
    expect(run(evidence(), history).adjustment).toBe(0);
  });
  it("applied counterexamples veto the clarified dimension even with a different leadership scope", () => {
    const history = [1, 2, 3].map(i => clarified(example("too_junior", i), "scope:ownership"));
    const positive = example("applied", 9, evidence({ scope: { ...evidence().scope, leadership: fact("people manager") } }));
    expect(run(evidence(), [...history, positive]).adjustment).toBeGreaterThanOrEqual(0);
  });
  it("supports clarified function feedback as ranking, not title or domain exclusion", () => {
    const history = [1, 2, 3].map(i => clarified(example("not_my_role", i), "function:product management"));
    expect(run(evidence(), history).adjustment).toBe(-6);
    expect(run(evidence({ domains: { ...evidence().domains, function: [fact("engineering")] } }), history).adjustment).toBe(0);
    expect(run(evidence(), history)).not.toHaveProperty("suppress");
  });
  it("learns limited responsibility scope even when titles say Senior", () => {
    const result = run();
    expect(result.adjustment).toBe(-6);
    expect(result.reasons.join(" ")).toContain("3 independent Too junior");
    expect(result).not.toHaveProperty("suppress");
  });
  it("requires three independent recent examples", () => {
    expect(run(evidence(), [example("too_junior", 1)]).adjustment).toBe(0);
    expect(run(evidence(), [example("too_junior", 1), example("too_junior", 2)]).adjustment).toBe(0);
  });
  it("counts mirrored titles/companies and canonical URL matches once", () => {
    const one = example("too_junior", 1);
    expect(run(evidence(), [one, { ...one, link: "https://mirror.example/jobs/a" }, { ...one, link: "https://mirror.example/jobs/b" }]).adjustment).toBe(0);
  });
  it("does not turn seniority feedback into a domain preference", () => {
    const leader = evidence({ scope: { ...evidence().scope, ownership: fact("company"), strategy: fact("strategy") } });
    expect(run(leader).adjustment).toBe(0);
  });
  it("keeps non-manager IC leadership distinct from limited execution", () => {
    const icLeader = evidence({ scope: { ...evidence().scope, leadership: fact("ic leadership"), ownership: fact("portfolio"), strategy: fact("strategy") } });
    expect(run(icLeader).adjustment).toBe(0);
  });
  it("uses wrong domain independently of ownership and employer industry", () => {
    const history = [1, 2, 3].map(i => example("wrong_domain", i));
    const broadScope = evidence({ scope: { ...evidence().scope, ownership: fact("company") } });
    expect(run(broadScope, history).adjustment).toBe(-6);
    const differentDomain = evidence({ domains: { ...evidence().domains, product: [fact("ai")] } });
    expect(run(differentDomain, history).adjustment).toBe(0);
  });
  it("leaves mixed domains, mixed functions and unknown product domains neutral", () => {
    const mixed = evidence({ domains: { ...evidence().domains, product: [fact("healthcare"), fact("ai")] } });
    expect(run(mixed, [1, 2, 3].map(i => example("wrong_domain", i))).adjustment).toBe(0);
    expect(run(evidence(), [1, 2, 3].map(i => example("wrong_domain", i, mixed))).adjustment).toBe(0);
    const unknown = evidence({ domains: { function: [], product: [], industry: [fact("healthcare")] } });
    expect(run(unknown, [1, 2, 3].map(i => example("wrong_domain", i))).adjustment).toBe(0);
  });
  it.each(["low product", "low function", "other product", "other function", "unknown product"])("preserves %s ambiguity on both candidates and training responses", kind => {
    const mixed = evidence();
    if (kind === "low product") mixed.domains.product.push(fact("ai", 0.8));
    if (kind === "low function") mixed.domains.function.push(fact("engineering", 0.8));
    if (kind === "other product") mixed.domains.product.push(fact("other"));
    if (kind === "other function") mixed.domains.function.push(fact("other"));
    if (kind === "unknown product") mixed.domains.product.push(fact(null, 0));
    expect(run(mixed, [1, 2, 3].map(i => example("wrong_domain", i))).adjustment).toBe(0);
    expect(run(evidence(), [1, 2, 3].map(i => example("wrong_domain", i, mixed))).adjustment).toBe(0);
  });
  it("does not discard a tentative scope conflict before inferring seniority", () => {
    const uncertain = evidence({ scope: { ...evidence().scope, leadership: fact("ic leadership", 0.8) } });
    expect(run(uncertain).adjustment).toBe(0);
    expect(run(evidence(), [1, 2, 3].map(i => example("too_junior", i, uncertain))).adjustment).toBe(0);
  });
  it("ages a once-supported pattern to neutral without changing its response records", () => {
    const history = [1, 2, 3].map(i => ({ ...example("too_junior", i), at: new Date(now - 180 * 86_400_000).toISOString() }));
    expect(run(evidence(), history).adjustment).toBeLessThan(0);
    expect(evaluateRolePreferences(evidence(), history, undefined, undefined, now + 4 * 86_400_000).adjustment).toBe(0);
  });
  it("does not penalize low confidence, partial, blocked or missing evidence", () => {
    const low = evidence({ scope: { ...evidence().scope, ownership: fact("product", 0.6) } });
    expect(run(low).adjustment).toBe(0);
    for (const completeness of ["partial", "unavailable"] as const) {
      expect(run(evidence({ completeness }))).toMatchObject({ adjustment: 0, status: "uncertain" });
    }
    expect(evaluateRolePreferences(null, [example("too_junior", 1)])).toMatchObject({ adjustment: 0, status: "pending" });
    expect(run(evidence(), [1, 2, 3].map(i => example("too_junior", i, low))).adjustment).toBe(0);
  });
  it.each(["applied", "more_like_this"])("positive %s counterexamples veto matching negative generalizations", kind => {
    const result = run(evidence(), [...[1, 2, 3].map(i => example("too_junior", i)), example(kind, 4)]);
    // Domain can receive a modest positive, but scope must not be negative.
    expect(result.adjustment).toBeGreaterThanOrEqual(0);
    expect(result.reasons.join(" ")).toContain("scope: mixed feedback");
  });
  it("weights explicit likes above applications without doubling a mirrored job", () => {
    const applied = run(evidence(), [example("applied", 1)]).adjustment;
    const liked = run(evidence(), [example("more_like_this", 1)]).adjustment;
    expect(liked).toBeGreaterThan(applied);
    expect(run(evidence(), [example("more_like_this", 1), example("applied", 1)]).adjustment).toBe(liked);
  });
  it.each(["dismissed", "duplicate", "already_closed", "fake_job", "workday", "not_my_role"])("does not infer scope or domain from %s", kind => {
    expect(run(evidence(), [1, 2, 3].map(i => example(kind, i))).adjustment).toBe(0);
  });
  it("responds to Undo, reason changes, reset, disable and old feedback", () => {
    const rows = [1, 2, 3].map(i => example("too_junior", i));
    expect(run(evidence(), rows.slice(1)).adjustment).toBe(0);
    expect(run(evidence(), [rows[0], rows[1], { ...rows[2], kind: "wrong_location" }]).adjustment).toBe(0);
    expect(evaluateRolePreferences(evidence(), rows, { enabled: false, resetAt: null })).toMatchObject({ adjustment: 0, status: "disabled" });
    expect(evaluateRolePreferences(evidence(), rows, { enabled: true, resetAt: "2026-12-01T00:00:00Z" }, undefined, now).adjustment).toBe(0);
    expect(run(evidence(), rows.map(e => ({ ...e, at: "2020-01-01" }))).adjustment).toBe(0);
  });
  it("bounds combined influence and reports confidence, counts and exact evidence", () => {
    const rows = [...[1, 2, 3].map(i => example("too_junior", i)), ...[4, 5, 6].map(i => example("wrong_domain", i))];
    const result = run(evidence(), rows);
    expect(result.adjustment).toBe(-6);
    expect(result.reasons.join(" ")).toContain("95%");
    expect(result.reasons.join(" ")).toContain("Own the roadmap");
  });
});

describe("role analysis evidence validation", () => {
  const text = `${"Responsibilities and requirements. ".repeat(30)}Own the roadmap for a single product.`;
  it("rejects invented quotations and unknown categories regardless of confidence", () => {
    const raw = evidence();
    raw.scope.ownership = fact("company", 1, "You own all corporate decisions.");
    raw.domains.product = [fact("company-name-guessed-sector")];
    const result = validateRoleAnalysis(raw, "Senior Product Manager", text);
    expect(result.scope.ownership.value).toBeNull();
    expect(result.domains.product.every(f => f.value === null)).toBe(true);
    expect(result.fingerprint).toBe(evidenceFingerprint("Senior Product Manager", text));
  });
  it("cannot treat a short snippet as a full posting", () => {
    expect(validateRoleAnalysis(evidence(), "VP", "Own the roadmap for a single product.").completeness).toBe("partial");
  });
  it("does not promote incidental domain keywords or unrelated quotes into domain facts", () => {
    const incidental = "Nice to have familiarity with healthcare and AI.";
    const raw = evidence();
    raw.domains.product = [fact("healthcare", 0.99, incidental), fact("ai", 0.99, "Own the roadmap for a single product.")];
    const result = validateRoleAnalysis(raw, "Product Manager", `${text} ${incidental}`);
    expect(result.domains.product.every(f => f.value === null)).toBe(true);
  });
  it("retains supported other and low-confidence observations through validation", () => {
    const raw = evidence();
    const quote = "Build our healthcare and aerospace product lines for customers.";
    const aiQuote = "Build AI product capabilities for customers.";
    raw.domains.product = [fact("healthcare", 0.95, quote), fact("other", 0.95, quote), fact("ai", 0.8, aiQuote)];
    const result = validateRoleAnalysis(raw, "Product Manager", `${text} ${quote} ${aiQuote}`);
    expect(result.domains.product.map(f => f.value)).toEqual(["healthcare", "other", "ai"]);
    expect(result.domains.product[2].confidence).toBe(0.8);
    expect(run(evidence(), [1, 2, 3].map(i => example("wrong_domain", i, result))).adjustment).toBe(0);
  });
  it("invalidates analysis on content, title or version fingerprint changes", () => {
    expect(evidenceFingerprint("PM", text)).not.toBe(evidenceFingerprint("PM", text + " changed"));
    expect(evidenceFingerprint("PM", text)).not.toBe(evidenceFingerprint("VP", text));
  });
});
