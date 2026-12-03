import { createHash } from "node:crypto";
import type { RoleEvidence, RoleFact, FeedbackClarification } from "@workspace/db";
import { evidenceFingerprint, ROLE_DOMAINS, ROLE_EVIDENCE_VERSION } from "./roleEvidence";

type Posting = { title?: string; fullDescription?: string; link?: string | null; location?: string | null; remoteType?: string | null; roleEvidence?: RoleEvidence | null };
type Feedback = { kind: string; createdAt: Date | string; clarification?: FeedbackClarification | null };
export type ClarificationQuestion = { contextKey: string; prompt: string; choices: { value: string; label: string }[] };
const functions = ["product management", "program management", "project management", "engineering", "sales", "marketing", "legal", "finance", "operations", "design"] as const;
const confident = (fact: RoleFact) => !!fact.value && fact.value !== "other" && fact.confidence >= 0.85 && !!fact.excerpt;
const common = [{ value: "only_this_job", label: "Only this job; don't generalize" }, { value: "other", label: "Something else" }];
export const clarificationFingerprint = (posting: Posting) => createHash("sha256")
  .update(JSON.stringify([posting.title ?? "", posting.fullDescription ?? "", posting.link ?? ""])).digest("hex");

export function needsDismissalClarification(posting: Posting, reason: string, confidence = 0.85): boolean {
  const reliable = (fact: RoleFact) => confident(fact) && fact.confidence >= confidence;
  const unique = (facts: RoleFact[]) => facts.length === 1 && reliable(facts[0]);
  const evidence = posting.roleEvidence;
  const full = evidence?.version === ROLE_EVIDENCE_VERSION
    && evidence.fingerprint === evidenceFingerprint(posting.title ?? "", posting.fullDescription ?? "", posting.link)
    && evidence.completeness === "full";
  if (reason === "wrong_domain") return !full || !unique(evidence.domains.product) || !unique(evidence.domains.function);
  if (reason === "too_junior") return !full || !reliable(evidence.scope.ownership)
    || !unique(evidence.domains.function)
    || [evidence.scope.ownership, evidence.scope.strategy, evidence.scope.peopleManagement, evidence.scope.leadership].filter(reliable).length < 2
    || Object.values(evidence.scope).some(f => f.value && !reliable(f));
  if (reason === "not_my_role") return true;
  if (reason === "wrong_location") return !posting.location?.trim()
    || /\b(remote|hybrid|unknown|anywhere|unspecified)\b/i.test(posting.location)
    || /\b(remote|hybrid)\b/i.test(posting.remoteType ?? "");
  return false; // Duplicates, closure, Workday and fake reports have explicit separate semantics.
}

export function pendingClarification(posting: Posting, reason: string, confidence = 0.85): FeedbackClarification | null {
  return needsDismissalClarification(posting, reason, confidence) ? { status: "pending", reason } : null;
}

export function buildClarificationQuestion(posting: Posting, feedback: Feedback, confidence = 0.85): ClarificationQuestion | null {
  // Saved answers can be reviewed/edited even after enrichment makes the posting clearer.
  if (!needsDismissalClarification(posting, feedback.kind, confidence) && !feedback.clarification) return null;
  let prompt: string;
  let choices: ClarificationQuestion["choices"];
  if (feedback.kind === "wrong_domain") {
    prompt = "Which domain or type of work was the mismatch?";
    choices = [
      ...ROLE_DOMAINS.filter(d => d !== "other").map(d => ({ value: `domain:${d}`, label: `Product/customer domain: ${d}` })),
      ...functions.map(f => ({ value: `function:${f}`, label: `Type of work: ${f}` })),
      ...common,
    ];
  } else if (feedback.kind === "too_junior") {
    prompt = "What made this role too junior?";
    choices = [
      { value: "scope:ownership", label: "Too little product or business ownership" },
      { value: "scope:strategy", label: "Too much execution; not enough strategy" },
      { value: "scope:peopleManagement", label: "Not enough people-management scope" },
      { value: "scope:leadership", label: "Not enough leadership responsibility" },
      { value: "scope:experience", label: "The experience requirements were too low" },
      ...common,
    ];
  } else if (feedback.kind === "not_my_role") {
    prompt = "Which type of work did not fit what you want?";
    choices = [...functions.map(f => ({ value: `function:${f}`, label: f })), ...common];
  } else if (feedback.kind === "wrong_location") {
    prompt = "Which location detail ruled this job out?";
    choices = [
      { value: "location:commute", label: "The office location or commute" },
      { value: "location:remote", label: "The remote-work eligibility" },
      { value: "location:timezone", label: "Time-zone requirements" }, ...common,
    ];
  } else return null;
  const contextKey = createHash("sha256").update(JSON.stringify([feedback.kind, new Date(feedback.createdAt).toISOString(),
    clarificationFingerprint(posting), choices])).digest("hex");
  return { contextKey, prompt, choices };
}

export function currentClarification(posting: Posting, feedback: Feedback): FeedbackClarification | null {
  const saved = feedback.clarification;
  if (!saved || saved.reason !== feedback.kind) return null;
  if (saved.status === "pending") return saved;
  return saved.feedbackAt === new Date(feedback.createdAt).toISOString() && saved.fingerprint === clarificationFingerprint(posting) ? saved : null;
}
