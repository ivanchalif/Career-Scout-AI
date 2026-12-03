import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, jobPostingsTable as p, jobPostingFeedbackTable as f, type FeedbackClarification } from "@workspace/db";
import { GetDismissalClarificationParams, GetDismissalClarificationResponse, SaveDismissalClarificationBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { buildClarificationQuestion, currentClarification, clarificationFingerprint } from "../lib/dismissalClarification";
import { notifyRoleLearning, roleLearningConfig } from "../lib/roleLearningService";

const router: IRouter = Router();
function state(posting: typeof p.$inferSelect, feedback: typeof f.$inferSelect) {
  return GetDismissalClarificationResponse.parse({
    id: posting.id, reason: feedback.kind, feedbackAt: feedback.createdAt.toISOString(),
    question: buildClarificationQuestion(posting, feedback, roleLearningConfig().confidence),
    answer: currentClarification(posting, feedback),
  });
}
router.get("/postings/:id/dismissal-clarification", requireAuth, async (req, res) => {
  const parsed = GetDismissalClarificationParams.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid posting" }); return; }
  const [posting] = await db.select().from(p).where(and(eq(p.id, parsed.data.id), eq(p.userId, req.userId)));
  if (!posting?.deletedAt || posting.closedAt) { res.status(404).json({ error: "Dismissed job not found" }); return; }
  const [feedback] = await db.select().from(f).where(and(eq(f.jobPostingId, posting.id), eq(f.userId, req.userId)));
  if (!feedback) { res.status(404).json({ error: "No dismissal reason saved" }); return; }
  res.json(state(posting, feedback));
});
router.put("/postings/:id/dismissal-clarification", requireAuth, async (req, res) => {
  const params = GetDismissalClarificationParams.safeParse(req.params);
  const body = SaveDismissalClarificationBody.safeParse(req.body);
  if (!params.success || !body.success || (body.data.skip === true ? !!body.data.choice : !body.data.choice)) {
    res.status(400).json({ error: "Choose an answer or skip the question" }); return;
  }
  const result = await db.transaction(async tx => {
    const [posting] = await tx.select().from(p).where(and(eq(p.id, params.data.id), eq(p.userId, req.userId))).for("update");
    if (!posting) return { status: 404 as const };
    if (!posting.deletedAt || posting.closedAt) return { status: 409 as const };
    const [feedback] = await tx.select().from(f).where(and(eq(f.jobPostingId, posting.id), eq(f.userId, req.userId))).for("update");
    if (!feedback) return { status: 409 as const };
    const question = buildClarificationQuestion(posting, feedback, roleLearningConfig().confidence);
    if (!question || question.contextKey !== body.data.contextKey || feedback.createdAt.toISOString() !== new Date(body.data.feedbackAt).toISOString()) return { status: 409 as const };
    if (!body.data.skip && !question.choices.some(choice => choice.value === body.data.choice)) return { status: 400 as const };
    const clarification: FeedbackClarification = {
      status: body.data.skip ? "skipped" : "answered", reason: feedback.kind,
      ...(body.data.skip ? {} : { choice: body.data.choice, note: body.data.note?.trim() || null }),
      answeredAt: new Date().toISOString(), feedbackAt: feedback.createdAt.toISOString(), fingerprint: clarificationFingerprint(posting),
    };
    // Both rows are locked. Do not compare a JS millisecond timestamp to a
    // PostgreSQL microsecond timestamp in SQL: that can silently update no rows.
    await tx.update(f).set({ clarification }).where(and(eq(f.userId, req.userId), eq(f.jobPostingId, posting.id)));
    return { status: 200 as const, data: state(posting, { ...feedback, clarification }) };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.status === 409 ? "This job or reason changed. Review the refreshed question and try again." : "Could not save this answer" }); return;
  }
  notifyRoleLearning(req.userId);
  res.json(result.data);
});
export default router;
