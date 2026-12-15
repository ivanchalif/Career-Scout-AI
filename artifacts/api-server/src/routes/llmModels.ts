import { Router, type IRouter, type Request, type Response } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import { getLlmModelStatus, runLlmModelReview } from "../lib/llmModelRegistry";

const router: IRouter = Router();

router.get("/llm-models/status", requireAuth, async (_req: Request, res: Response): Promise<void> => {
  const status = await getLlmModelStatus();
  res.json(status);
});

router.post("/llm-models/review", requireAuth, async (_req: Request, res: Response): Promise<void> => {
  const results = await runLlmModelReview({ force: true });
  res.json({ results });
});

export default router;
