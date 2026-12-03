import { beforeEach, describe, expect, it, vi } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
const mocks = vi.hoisted(() => ({ select: vi.fn(), transaction: vi.fn(), notify: vi.fn() }));
vi.mock("@workspace/db", () => ({
  db: { select: mocks.select, transaction: mocks.transaction },
  userProfilesTable: { userId: "profile.userId" }, jobPostingsTable: { userId: "posting.userId" },
}));
vi.mock("drizzle-orm", () => ({ eq: (field: unknown, value: unknown) => ({ field, value }) }));
vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => { req.userId = "test-owner"; next(); },
}));
vi.mock("../../lib/roleLearningService", () => ({
  notifyRoleLearning: mocks.notify, roleLearningConfig: () => ({ minimumExamples: 3, confidence: 0.85, maxAdjustment: 6 }),
}));
import router from "../roleLearning";
const app = express(); app.use(express.json()); app.use(router);
let current: { enabled: boolean; resetAt: string | null } | null;
const updates: { table: unknown; values: Record<string, unknown>; where: unknown }[] = [];
beforeEach(() => {
  vi.clearAllMocks(); updates.length = 0;
  current = { enabled: true, resetAt: null };
  const select = () => ({ from: () => ({ where: () => ({
    for: () => Promise.resolve(current ? [{ settings: current }] : []),
    then: (resolve: (v: unknown[]) => unknown) => Promise.resolve(current ? [{ settings: current }] : []).then(resolve),
  }) }) });
  mocks.select.mockImplementation(select);
  mocks.transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) => callback({
    select, update: (table: unknown) => ({ set: (values: Record<string, unknown>) => ({
      where: (where: unknown) => { updates.push({ table, values, where }); return Promise.resolve(); },
    }) }),
  }));
});
describe("scope/domain learning settings", () => {
  it("returns defaults and configured thresholds", async () => {
    const response = await request(app).get("/role-learning");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ enabled: true, resetAt: null, minimumExamples: 3, confidence: 0.85 });
  });
  it("disables scope/domain adjustments immediately without altering filters or history", async () => {
    const response = await request(app).put("/role-learning").send({ enabled: false });
    expect(response.status).toBe(200);
    expect(response.body.enabled).toBe(false);
    expect(updates.map(u => Object.keys(u.values))).toEqual([["roleLearningSettings"], ["rolePreference"]]);
    expect(updates[1].values).toMatchObject({ rolePreference: { adjustment: 0, status: "disabled" } });
    expect(updates.every(u => (u.where as { value: string }).value === "test-owner")).toBe(true);
    expect(mocks.notify).toHaveBeenCalledWith("test-owner");
  });
  it("resets only this learning cutoff and clears its ranking effect", async () => {
    const before = Date.now();
    const response = await request(app).put("/role-learning").send({ reset: true });
    expect(response.status).toBe(200);
    expect(Date.parse(response.body.resetAt)).toBeGreaterThanOrEqual(before);
    expect(response.body.enabled).toBe(true);
    expect(updates[1].values).toMatchObject({ rolePreference: { adjustment: 0, status: "pending" } });
  });
  it("preserves the reset cutoff when re-enabling", async () => {
    current = { enabled: false, resetAt: "2026-11-01T00:00:00.000Z" };
    const response = await request(app).put("/role-learning").send({ enabled: true });
    expect(response.body).toMatchObject({ enabled: true, resetAt: current.resetAt });
  });
  it("rejects invalid input and missing profiles without changing anything", async () => {
    expect((await request(app).put("/role-learning").send({ enabled: "yes" })).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
    current = null;
    expect((await request(app).put("/role-learning").send({ reset: true })).status).toBe(404);
    expect(updates).toEqual([]);
  });
});
