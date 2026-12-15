import { Router, type IRouter } from "express";
import healthRouter from "./health";
import profileRouter from "./profile";
import postingsRouter from "./postings";
import dismissalsRouter from "./dismissals";
import matchReportsRouter from "./matchReports";
import dashboardRouter from "./dashboard";
import storageRouter from "./storage";
import gmailRouter from "./gmail";
import imapRouter from "./imap";
import filterStatsRouter from "./filterStats";
import filteredEmailsRouter from "./filteredEmails";
import emailSyncLogRouter from "./emailSyncLog";
import onlineDiscoveryRouter from "./onlineDiscovery";
import roleLearningRouter from "./roleLearning";
import dismissalClarificationRouter from "./dismissalClarification";
import llmModelsRouter from "./llmModels";
import { notifyRoleLearning } from "../lib/roleLearningService";

const router: IRouter = Router();

// Successful decisions only mark work dirty; no model call or refresh blocks the response.
router.use((req, res, next) => {
  if (req.method !== "GET" && /^\/postings(?:\/|$)/.test(req.path)) {
    res.once("finish", () => { if (res.statusCode < 400 && req.userId) notifyRoleLearning(req.userId); });
  }
  next();
});

router.use(healthRouter);
router.use(storageRouter);
router.use(profileRouter);
router.use(roleLearningRouter);
router.use(dismissalClarificationRouter);
router.use(dismissalsRouter);
router.use(postingsRouter);
router.use(matchReportsRouter);
router.use(dashboardRouter);
router.use(gmailRouter);
router.use(imapRouter);
router.use(filterStatsRouter);
router.use(filteredEmailsRouter);
router.use(emailSyncLogRouter);
router.use(onlineDiscoveryRouter);
router.use(llmModelsRouter);

export default router;
