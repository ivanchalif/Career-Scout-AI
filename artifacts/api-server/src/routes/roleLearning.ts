import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, userProfilesTable, jobPostingsTable } from "@workspace/db";
import { GetRoleLearningResponse, UpdateRoleLearningBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { DEFAULT_ROLE_SETTINGS } from "../lib/rolePreferences";
import { roleLearningConfig, notifyRoleLearning } from "../lib/roleLearningService";

const router: IRouter = Router();
router.get("/role-learning", requireAuth, async (req, res) => {
  const [profile] = await db.select({ settings: userProfilesTable.roleLearningSettings }).from(userProfilesTable).where(eq(userProfilesTable.userId, req.userId));
  res.json(GetRoleLearningResponse.parse({ ...(profile?.settings ?? DEFAULT_ROLE_SETTINGS), ...roleLearningConfig() }));
});
router.put("/role-learning", requireAuth, async (req, res) => {
  const body = UpdateRoleLearningBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Invalid learning settings" }); return; }
  const settings = await db.transaction(async tx => {
    const [profile] = await tx.select({ settings: userProfilesTable.roleLearningSettings }).from(userProfilesTable)
      .where(eq(userProfilesTable.userId, req.userId)).for("update");
    if (!profile) return null;
    const current = profile.settings ?? DEFAULT_ROLE_SETTINGS;
    const next = { enabled: body.data.enabled ?? current.enabled, resetAt: body.data.reset ? new Date().toISOString() : current.resetAt };
    await tx.update(userProfilesTable).set({ roleLearningSettings: next }).where(eq(userProfilesTable.userId, req.userId));
    if (body.data.reset || !next.enabled || !current.enabled) {
      await tx.update(jobPostingsTable).set({ rolePreference: {
        status: next.enabled ? "pending" : "disabled", adjustment: 0, reasons: [], updatedAt: new Date().toISOString(),
      } }).where(eq(jobPostingsTable.userId, req.userId));
    }
    return next;
  });
  if (!settings) { res.status(404).json({ error: "Save your profile before changing learning settings" }); return; }
  notifyRoleLearning(req.userId);
  res.json(GetRoleLearningResponse.parse({ ...settings, ...roleLearningConfig() }));
});
export default router;
