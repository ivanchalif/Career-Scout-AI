import type { RoleEvidence, RoleFact, RoleLearningSettings, RolePreference, FeedbackClarification } from "@workspace/db";
import type { ResponseExample } from "./responseLearning";
import { compareJobs, duplicateMatchKeys } from "./duplicatePolicy";
import { ROLE_EVIDENCE_VERSION } from "./roleEvidence";

export type RoleExample = ResponseExample & { roleEvidence?: RoleEvidence | null };
export type RoleLearningConfig = { minimumExamples: number; confidence: number; maxAdjustment: number };
export const DEFAULT_ROLE_LEARNING_CONFIG: RoleLearningConfig = { minimumExamples: 3, confidence: 0.85, maxAdjustment: 6 };
export const DEFAULT_ROLE_SETTINGS: RoleLearningSettings = { enabled: true, resetAt: null };
const valid = (e?: RoleEvidence | null): e is RoleEvidence => !!e && e.version === ROLE_EVIDENCE_VERSION && e.completeness === "full";

export function prepareRoleExamples(history: RoleExample[], settings = DEFAULT_ROLE_SETTINGS): RoleExample[][] {
  const eligible = history.filter(e => valid(e.roleEvidence)
    && (!e.clarification || (e.clarification.status === "answered" && !["only_this_job", "other"].includes(e.clarification.choice ?? "")))
    && (!settings.resetAt || (e.at && new Date(e.at).getTime() > Date.parse(settings.resetAt))));
  const independent: RoleExample[][] = [];
  const index = new Map<string, Set<RoleExample[]>>();
  for (const example of eligible) {
    const keys = duplicateMatchKeys({ ...example, company: example.company ?? "" });
    const possible = new Set(keys.flatMap(key => [...(index.get(key) ?? [])]));
    const matches = [...possible].filter(rows => rows.length && rows.some(row => compareJobs(
      { ...row, company: row.company ?? "" }, { ...example, company: example.company ?? "" },
    ).kind === "duplicate"));
    const group = matches[0] ?? [];
    if (!matches.length) independent.push(group);
    group.push(example);
    // Join aliases that bridge two already-known copies, keeping every index pointer valid.
    for (const alias of matches.slice(1)) {
      group.push(...alias);
      alias.length = 0;
      for (const groups of index.values()) if (groups.delete(alias)) groups.add(group);
    }
    for (const key of keys) {
      const groups = index.get(key) ?? new Set<RoleExample[]>();
      groups.add(group); index.set(key, groups);
    }
  }
  return independent.filter(group => group.length);
}

/** This evaluator cannot suppress a job or modify its profile fit. */
export function evaluateRolePreferences(
  candidate: RoleEvidence | null | undefined, history: RoleExample[],
  settings = DEFAULT_ROLE_SETTINGS, config = DEFAULT_ROLE_LEARNING_CONFIG, now = Date.now(),
  prepared?: RoleExample[][],
): RolePreference {
  const result: RolePreference = {
    status: !settings.enabled ? "disabled" : !candidate ? "pending" : valid(candidate) ? "current" : "uncertain",
    adjustment: 0, reasons: [], updatedAt: new Date(now).toISOString(),
  };
  if (!settings.enabled || !valid(candidate)) return result;
  const confident = (f: RoleFact) => !!f.value && f.value !== "other" && f.confidence >= config.confidence && !!f.excerpt;
  const independent = prepared ?? prepareRoleExamples(history, settings);
  const scopeKeys = ["leadership", "peopleManagement", "ownership", "strategy"] as const;
  const scopeSignature = (e: RoleEvidence) => scopeKeys.filter(k => confident(e.scope[k])).map(k => `${k}:${e.scope[k].value}`);
  const singleFunction = (e: RoleEvidence): string | null => e.domains.function.length === 1 && confident(e.domains.function[0]) ? e.domains.function[0].value : null;
  const scopeMatch = (e: RoleEvidence, clarification?: FeedbackClarification, _positive = false) => {
    if (clarification?.choice?.startsWith("scope:")) {
      const key = clarification.choice.slice(6) as keyof RoleEvidence["scope"];
      if (!["ownership", "strategy", "peopleManagement", "leadership", "experience"].includes(key)) return false;
      return !!singleFunction(candidate) && singleFunction(candidate) === singleFunction(e)
        && confident(candidate.scope[key]) && confident(e.scope[key]) && candidate.scope[key].value === e.scope[key].value;
    }
    // Ownership plus a second responsibility dimension required; years/titles never proxy for scope.
    if (!confident(candidate.scope.ownership) || !confident(e.scope.ownership) || candidate.scope.ownership.value !== e.scope.ownership.value) return false;
    if (scopeKeys.some(k => (candidate.scope[k].value && !confident(candidate.scope[k])) || (e.scope[k].value && !confident(e.scope[k])))) return false;
    const first = scopeSignature(candidate), second = scopeSignature(e);
    const conflicts = scopeKeys.some(k => confident(candidate.scope[k]) && confident(e.scope[k]) && candidate.scope[k].value !== e.scope[k].value);
    return !conflicts && first.filter(v => second.includes(v)).length >= 2;
  };
  // Require uniqueness BEFORE applying confidence checks. A low-confidence second
  // observation or an "other"/unknown entry is ambiguity, not permission to discard it.
  const unambiguous = (facts: RoleFact[]): string[] =>
    facts.length === 1 && confident(facts[0]) ? [facts[0].value!] : [];
  const functions = (e: RoleEvidence) => unambiguous(e.domains.function);
  const products = (e: RoleEvidence) => unambiguous(e.domains.product);
  const functionMatch = (e: RoleEvidence, clarification?: FeedbackClarification, positive = false) => {
    const selected = clarification?.choice?.startsWith("function:") ? clarification.choice.slice(9) : null;
    return !!singleFunction(candidate) && (selected
      ? singleFunction(candidate) === selected && (!positive || singleFunction(e) === selected)
      : singleFunction(candidate) === singleFunction(e));
  };
  const domainMatch = (e: RoleEvidence, clarification?: FeedbackClarification, positive = false) => {
    if (clarification?.choice?.startsWith("function:")) return functionMatch(e, clarification, positive);
    if (clarification?.choice?.startsWith("domain:")) {
      const selected = clarification.choice.slice(7);
      return products(candidate)[0] === selected && !!singleFunction(candidate) && singleFunction(candidate) === singleFunction(e)
        && (!positive || products(e)[0] === selected);
    }
    // A mixed-domain rejection cannot tell us which domain the user disliked.
    const a = products(candidate), b = products(e), af = functions(candidate), bf = functions(e);
    return a.length === 1 && b.length === 1 && a[0] === b[0] && af.length === 1 && bf.length === 1 && af[0] === bf[0];
  };
  const recent = (e: RoleExample) => {
    const age = e.at ? (now - new Date(e.at).getTime()) / 86_400_000 : Infinity;
    return Number.isFinite(age) ? Math.max(0.25, Math.min(1, 1 - Math.max(0, age) / 365)) : 0.25;
  };
  for (const [kind, dimension, matches] of [
    ["too_junior", "scope", scopeMatch], ["wrong_domain", "domain", domainMatch], ["not_my_role", "function", functionMatch],
  ] as const) {
    const selectors = independent.flat().filter(e => e.kind === kind && e.clarification?.status === "answered").map(e => e.clarification!);
    const positives = independent.filter(rows => rows.some(e => ["applied", "more_like_this"].includes(e.kind)
      && (selectors.length ? selectors.some(selector => matches(e.roleEvidence!, selector, true)) : matches(e.roleEvidence!))));
    const patterns = new Map<string, RoleExample[][]>();
    for (const rows of independent) {
      if (rows.some(e => ["applied", "more_like_this"].includes(e.kind))) continue;
      const matching = rows.filter(e => e.kind === kind && (kind !== "not_my_role" || e.clarification?.choice?.startsWith("function:"))
        && recent(e) >= 0.5 && matches(e.roleEvidence!, e.clarification ?? undefined));
      for (const key of new Set(matching.map(e => e.clarification?.choice ?? "unclarified"))) {
        patterns.set(key, [...(patterns.get(key) ?? []), rows]);
      }
    }
    // Three different clarified problems must not become three votes for one pattern.
    const negatives = [...patterns.values()].sort((a, b) => b.length - a.length)[0] ?? [];
    if (positives.length && negatives.length) {
      result.reasons.push(`${dimension}: mixed feedback (${negatives.length} independent dismissals, ${positives.length} positive responses); no negative adjustment.`);
      continue;
    }
    if (negatives.length >= config.minimumExamples) {
      const weight = negatives.reduce((sum, rows) => sum + Math.max(...rows.filter(e => e.kind === kind).map(recent)), 0) / negatives.length;
      result.adjustment -= Math.max(1, Math.round(config.maxAdjustment * weight));
      const facts = dimension === "scope" ? [candidate.scope.ownership, candidate.scope.strategy] : dimension === "function" ? candidate.domains.function : candidate.domains.product;
      const evidence = facts.find(confident);
      result.reasons.push(`${dimension}: ${negatives.length} independent ${kind === "too_junior" ? "Too junior" : kind === "not_my_role" ? "Not my role" : "Wrong domain"} responses${selectors.length ? " with user clarification" : ""}; high-confidence matching evidence${evidence ? ` (${Math.round(evidence.confidence * 100)}%): “${evidence.excerpt}”` : ""}. Ranking only; remains visible.`);
    } else if (positives.length && kind !== "not_my_role") {
      const explicit = positives.some(rows => rows.some(e => e.kind === "more_like_this" && matches(e.roleEvidence!)));
      result.adjustment += explicit ? 3 : 1;
      result.reasons.push(`${dimension}: ${positives.length} independent positive responses with high-confidence matching responsibilities; ${explicit ? "explicit likes are stronger than applications" : "applications are a modest signal"}.`);
    }
  }
  if (!scopeMatch(candidate) && !domainMatch(candidate)) result.status = "uncertain";
  const describe = (f: RoleFact) => f.value ? `${f.value} (${Math.round(f.confidence * 100)}%${confident(f) ? "" : ", uncertain"})` : "unknown";
  result.reasons.push(`Scope evidence — leadership: ${describe(candidate.scope.leadership)}; people management: ${describe(candidate.scope.peopleManagement)}; ownership: ${describe(candidate.scope.ownership)}; strategy: ${describe(candidate.scope.strategy)}; required experience: ${describe(candidate.scope.experience)}.`);
  result.reasons.push(`Domain evidence — function: ${candidate.domains.function.map(describe).join(", ") || "unknown"}; product/customer domain: ${candidate.domains.product.map(describe).join(", ") || "unknown"}; employer industry: ${candidate.domains.industry.map(describe).join(", ") || "unknown"}. Employer industry alone is not a negative preference.`);
  const excerpts = [candidate.scope.ownership, candidate.scope.leadership, ...candidate.domains.product].filter(confident).slice(0, 2);
  for (const excerpt of excerpts) result.reasons.push(`Posting evidence: “${excerpt.excerpt}”`);
  if (!result.adjustment) result.reasons.push("No negative inference without repeated, unambiguous evidence. Uncertain dimensions remain neutral.");
  result.adjustment = Math.max(-config.maxAdjustment, Math.min(config.maxAdjustment, result.adjustment));
  return result;
}
