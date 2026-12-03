import { beforeEach, describe, expect, it, vi } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
const mocks = vi.hoisted(() => ({ select: vi.fn(), transaction: vi.fn(), notify: vi.fn() }));
vi.mock("@workspace/db", () => ({
  db: { select: mocks.select, transaction: mocks.transaction },
  jobPostingsTable: { id: "p.id", userId: "p.userId" }, jobPostingFeedbackTable: { userId: "f.userId", jobPostingId: "f.postingId" },
}));
vi.mock("drizzle-orm", () => ({ eq: (field: unknown, value: unknown) => ({ field, value }), and: (...parts: unknown[]) => parts }));
vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => { req.userId = "test-owner"; next(); },
}));
vi.mock("../../lib/roleLearningService", () => ({ notifyRoleLearning: mocks.notify, roleLearningConfig: () => ({ confidence: 0.85 }) }));
import router from "../dismissalClarification";
const app = express(); app.use(express.json()); app.use(router);
let posting: Record<string, unknown>, feedback: Record<string, unknown>;
const writes: Record<string, unknown>[] = [];
const scopes: unknown[] = [];
beforeEach(() => {
  vi.clearAllMocks(); writes.length = 0; scopes.length = 0;
  posting = { id: 7, userId: "test-owner", title: "Product Manager", fullDescription: "Incomplete posting", deletedAt: new Date(), closedAt: null };
  feedback = { kind: "wrong_domain", createdAt: new Date("2026-12-01T12:00:00Z"), clarification: { status: "pending", reason: "wrong_domain" } };
  const select = () => ({ from: () => ({ where: (where: { field: string; value: unknown }[]) => {
    scopes.push(where);
    const isPosting = where.some(part => part.field === "p.id");
    const rows = isPosting
      ? (posting.userId === where.find(p => p.field === "p.userId")?.value ? [posting] : [])
      : [feedback];
    return { for: () => Promise.resolve(rows), then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve(rows).then(resolve) };
  } }) });
  mocks.select.mockImplementation(select);
  mocks.transaction.mockImplementation(async callback => callback({
    select, update: () => ({ set: (values: Record<string, unknown>) => ({ where: (where: unknown) => {
      scopes.push(where); writes.push(values); Object.assign(feedback, values); return Promise.resolve();
    } }) }),
  }));
});
const url = "/postings/7/dismissal-clarification";
async function input() {
  const response = await request(app).get(url);
  return { contextKey: response.body.question.contextKey, feedbackAt: response.body.feedbackAt };
}
describe("optional dismissal clarification", () => {
  it("asks about an uncertain reason and persists a validated answer across reads without changing the dismissal", async () => {
    const data = await input();
    const deletedAt = posting.deletedAt;
    const createdAt = feedback.createdAt;
    const response = await request(app).put(url).send({ ...data, choice: "domain:healthcare", note: "  Prefer other products.  " });
    expect(response.status).toBe(200);
    expect(response.body.answer).toMatchObject({ status: "answered", choice: "domain:healthcare", note: "Prefer other products." });
    expect((await request(app).get(url)).body.answer).toEqual(response.body.answer);
    expect(posting.deletedAt).toBe(deletedAt);
    expect(feedback.createdAt).toBe(createdAt);
    expect(Object.keys(writes[0])).toEqual(["clarification"]);
    expect(mocks.notify).toHaveBeenCalledWith("test-owner");
  });
  it("saves skipping explicitly without carrying an old preference or note", async () => {
    const data = await input();
    expect((await request(app).put(url).send({ ...data, choice: "domain:ai", note: "Old answer" })).status).toBe(200);
    const skipped = await request(app).put(url).send({ ...data, skip: true });
    expect(skipped.body.answer).toMatchObject({ status: "skipped" });
    expect(skipped.body.answer).not.toHaveProperty("choice");
    expect(skipped.body.answer).not.toHaveProperty("note");
  });
  it.each(["undo", "reason", "posting"])("rejects an answer after %s changes its context", async change => {
    const data = await input();
    if (change === "undo") posting.deletedAt = null;
    if (change === "reason") feedback.kind = "too_junior";
    if (change === "posting") posting.fullDescription = "Changed posting";
    expect((await request(app).put(url).send({ ...data, choice: "domain:ai" })).status).toBe(409);
    expect(writes).toEqual([]);
  });
  it("validates choices, lengths and skip-versus-answer ambiguity", async () => {
    const data = await input();
    for (const body of [{ choice: "invented" }, { choice: "domain:ai", note: "x".repeat(501) }, { skip: true, choice: "domain:ai" }, {}]) {
      expect((await request(app).put(url).send({ ...data, ...body })).status).toBe(400);
    }
    expect(writes).toEqual([]);
  });
  it("keeps reads and writes owner-scoped and refuses foreign jobs", async () => {
    const data = await input();
    posting.userId = "another-owner";
    expect((await request(app).get(url)).status).toBe(404);
    expect((await request(app).put(url).send({ ...data, choice: "domain:ai" })).status).toBe(404);
    expect(scopes.flat()).toContainEqual({ field: "p.userId", value: "test-owner" });
    expect(writes).toEqual([]);
  });
});
