import { db, llmModelConfigTable, type LlmModelConfig } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { logger } from "./logger";

export const LLM_TASKS = ["scoring", "role_learning", "resume_parsing"] as const;
export type LlmTaskKey = (typeof LLM_TASKS)[number];

/**
 * Ordered list of affordable, high-volume OpenAI models supported via the
 * Replit AI Integrations proxy, with general-purpose models as last-resort fallbacks.
 */
export const DEFAULT_AFFORDABLE_MODELS = [
  "gpt-6-luna",
  "gpt-5.4-mini",
  "gpt-5.6-luna",
  "gpt-6.1-sol",
  "gpt-6-sol",
] as const;

export const REVIEW_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SCHEDULER_CHECK_MS = 60 * 60 * 1000;
const REACTIVE_COOLDOWN_MS = 5 * 60 * 1000;

const TASK_ENV_VARS: Record<LlmTaskKey, string> = {
  scoring: "SCORING_MODEL",
  role_learning: "ROLE_LEARNING_MODEL",
  resume_parsing: "RESUME_MODEL",
};

type ProbeClient = {
  chat: {
    completions: {
      create: (
        params: {
          model: string;
          max_completion_tokens: number;
          messages: Array<{ role: "user"; content: string }>;
        },
        options?: { timeout?: number },
      ) => Promise<unknown>;
    };
  };
};

type ProbeOutcome =
  | { ok: true }
  | { ok: false; unsupported: boolean; error: string };

export type LlmTaskReviewResult = {
  taskKey: LlmTaskKey;
  activeModel: string;
  previousModel: string | null;
  status: "ok" | "switched" | "unavailable" | "error" | "skipped";
  error: string | null;
  checkedAt: string | null;
  switchedAt: string | null;
};

const inMemoryModels = new Map<LlmTaskKey, string>();
const rejectedEnvModels = new Map<LlmTaskKey, string>();
let reviewInFlight: Promise<LlmTaskReviewResult[]> | null = null;
let lastReactiveReviewAt = 0;
let schedulerStarted = false;

export function getAffordableCandidates(): string[] {
  const custom = (process.env["LLM_FALLBACK_MODELS"] ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return [...new Set([...custom, ...DEFAULT_AFFORDABLE_MODELS])];
}

export function getDefaultModelForTask(task: LlmTaskKey): string {
  const envValue = process.env[TASK_ENV_VARS[task]]?.trim();
  if (envValue && rejectedEnvModels.get(task) !== envValue) {
    return envValue;
  }
  return getAffordableCandidates()[0] ?? "gpt-6-luna";
}

export function getActiveModel(task: LlmTaskKey): string {
  const envValue = process.env[TASK_ENV_VARS[task]]?.trim();
  if (envValue && rejectedEnvModels.get(task) !== envValue) {
    return envValue;
  }
  return inMemoryModels.get(task) ?? getDefaultModelForTask(task);
}

export function isUnsupportedModelError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    status?: number;
    code?: string;
    message?: string;
    error?: { code?: string; message?: string };
  };
  const code = (e.code ?? e.error?.code ?? "").toString();
  if (code === "UNSUPPORTED_MODEL" || code === "model_not_found") return true;
  const message = `${e.message ?? ""} ${e.error?.message ?? ""}`;
  if (e.status === 400 || e.status === 404) {
    return /not supported|model.*not found|does not exist|deprecated|no longer available|unsupported.*model/i.test(
      message,
    );
  }
  return false;
}

export async function probeModel(
  model: string,
  client: ProbeClient = openai,
): Promise<ProbeOutcome> {
  try {
    await client.chat.completions.create(
      {
        model,
        max_completion_tokens: 16,
        messages: [{ role: "user", content: "Reply OK" }],
      },
      { timeout: 15_000 },
    );
    return { ok: true };
  } catch (err) {
    const unsupported = isUnsupportedModelError(err);
    const e = err as { message?: string; error?: { message?: string } };
    const error = e?.error?.message ?? e?.message ?? String(err);
    return { ok: false, unsupported, error };
  }
}

async function persistTaskRow(row: {
  taskKey: LlmTaskKey;
  activeModel: string;
  previousModel: string | null;
  lastCheckedAt: Date;
  lastSwitchedAt: Date | null;
  lastStatus: string;
  lastError: string | null;
}): Promise<void> {
  const now = new Date();
  await db
    .insert(llmModelConfigTable)
    .values({ ...row, updatedAt: now })
    .onConflictDoUpdate({
      target: llmModelConfigTable.taskKey,
      set: {
        activeModel: row.activeModel,
        previousModel: row.previousModel,
        lastCheckedAt: row.lastCheckedAt,
        lastSwitchedAt: row.lastSwitchedAt,
        lastStatus: row.lastStatus,
        lastError: row.lastError,
        updatedAt: now,
      },
    });
}

export async function hydrateLlmModels(): Promise<LlmModelConfig[]> {
  const rows = await db.select().from(llmModelConfigTable);
  for (const row of rows) {
    if (LLM_TASKS.includes(row.taskKey as LlmTaskKey)) {
      const task = row.taskKey as LlmTaskKey;
      inMemoryModels.set(task, row.activeModel);
      const envValue = process.env[TASK_ENV_VARS[task]]?.trim();
      if (envValue && row.previousModel === envValue && row.activeModel !== envValue) {
        rejectedEnvModels.set(task, envValue);
      }
    }
  }
  return rows;
}

export async function getLlmModelStatus(): Promise<{
  candidates: string[];
  reviewIntervalHours: number;
  tasks: Array<{
    taskKey: LlmTaskKey;
    activeModel: string;
    previousModel: string | null;
    lastStatus: string;
    lastError: string | null;
    lastCheckedAt: string | null;
    lastSwitchedAt: string | null;
  }>;
}> {
  const rows = await db.select().from(llmModelConfigTable);
  const byTask = new Map(rows.map((r) => [r.taskKey, r]));
  return {
    candidates: getAffordableCandidates(),
    reviewIntervalHours: REVIEW_INTERVAL_MS / (60 * 60 * 1000),
    tasks: LLM_TASKS.map((taskKey) => {
      const row = byTask.get(taskKey);
      return {
        taskKey,
        activeModel: getActiveModel(taskKey),
        previousModel: row?.previousModel ?? null,
        lastStatus: row?.lastStatus ?? "unchecked",
        lastError: row?.lastError ?? null,
        lastCheckedAt: row?.lastCheckedAt?.toISOString() ?? null,
        lastSwitchedAt: row?.lastSwitchedAt?.toISOString() ?? null,
      };
    }),
  };
}

export async function runLlmModelReview(options?: {
  force?: boolean;
  now?: Date;
  client?: ProbeClient;
}): Promise<LlmTaskReviewResult[]> {
  if (reviewInFlight) return reviewInFlight;
  const work = _runLlmModelReviewInner(options).finally(() => {
    reviewInFlight = null;
  });
  reviewInFlight = work;
  return work;
}

async function _runLlmModelReviewInner(options?: {
  force?: boolean;
  now?: Date;
  client?: ProbeClient;
}): Promise<LlmTaskReviewResult[]> {
  const now = options?.now ?? new Date();
  const client = options?.client ?? openai;
  const rows = await hydrateLlmModels();
  const byTask = new Map(rows.map((r) => [r.taskKey, r]));

  const dueTasks = LLM_TASKS.filter((task) => {
    if (options?.force) return true;
    const row = byTask.get(task);
    if (!row?.lastCheckedAt) return true;
    return now.getTime() - row.lastCheckedAt.getTime() >= REVIEW_INTERVAL_MS;
  });

  if (dueTasks.length === 0) {
    return LLM_TASKS.map((taskKey) => {
      const row = byTask.get(taskKey);
      return {
        taskKey,
        activeModel: getActiveModel(taskKey),
        previousModel: row?.previousModel ?? null,
        status: "skipped",
        error: row?.lastError ?? null,
        checkedAt: row?.lastCheckedAt?.toISOString() ?? null,
        switchedAt: row?.lastSwitchedAt?.toISOString() ?? null,
      };
    });
  }

  const probeCache = new Map<string, ProbeOutcome>();
  const probeOnce = async (model: string): Promise<ProbeOutcome> => {
    const cached = probeCache.get(model);
    if (cached) return cached;
    const result = await probeModel(model, client);
    probeCache.set(model, result);
    return result;
  };

  const candidates = getAffordableCandidates();
  const results: LlmTaskReviewResult[] = [];

  for (const taskKey of LLM_TASKS) {
    const existing = byTask.get(taskKey);
    const currentModel = getActiveModel(taskKey);
    if (!dueTasks.includes(taskKey)) {
      results.push({
        taskKey,
        activeModel: currentModel,
        previousModel: existing?.previousModel ?? null,
        status: "skipped",
        error: existing?.lastError ?? null,
        checkedAt: existing?.lastCheckedAt?.toISOString() ?? null,
        switchedAt: existing?.lastSwitchedAt?.toISOString() ?? null,
      });
      continue;
    }

    const outcome = await probeOnce(currentModel);
    if (outcome.ok) {
      inMemoryModels.set(taskKey, currentModel);
      await persistTaskRow({
        taskKey,
        activeModel: currentModel,
        previousModel: existing?.previousModel ?? null,
        lastCheckedAt: now,
        lastSwitchedAt: existing?.lastSwitchedAt ?? null,
        lastStatus: "ok",
        lastError: null,
      });
      results.push({
        taskKey,
        activeModel: currentModel,
        previousModel: existing?.previousModel ?? null,
        status: "ok",
        error: null,
        checkedAt: now.toISOString(),
        switchedAt: existing?.lastSwitchedAt?.toISOString() ?? null,
      });
      continue;
    }

    if (!outcome.unsupported) {
      logger.warn(
        { taskKey, model: currentModel, error: outcome.error },
        "llmModelReview: transient probe error; keeping current model",
      );
      await persistTaskRow({
        taskKey,
        activeModel: currentModel,
        previousModel: existing?.previousModel ?? null,
        lastCheckedAt: now,
        lastSwitchedAt: existing?.lastSwitchedAt ?? null,
        lastStatus: "error",
        lastError: outcome.error,
      });
      results.push({
        taskKey,
        activeModel: currentModel,
        previousModel: existing?.previousModel ?? null,
        status: "error",
        error: outcome.error,
        checkedAt: now.toISOString(),
        switchedAt: existing?.lastSwitchedAt?.toISOString() ?? null,
      });
      continue;
    }

    // Current model is unsupported/unavailable — find the first supported affordable model.
    let replacement: string | null = null;
    for (const candidate of candidates) {
      if (candidate === currentModel) continue;
      const candidateOutcome = await probeOnce(candidate);
      if (candidateOutcome.ok) {
        replacement = candidate;
        break;
      }
    }

    if (replacement) {
      const envValue = process.env[TASK_ENV_VARS[taskKey]]?.trim();
      if (envValue === currentModel) {
        rejectedEnvModels.set(taskKey, currentModel);
      }
      inMemoryModels.set(taskKey, replacement);
      logger.warn(
        { taskKey, previousModel: currentModel, newModel: replacement, reason: outcome.error },
        "llmModelReview: active model unsupported; switched to affordable replacement",
      );
      await persistTaskRow({
        taskKey,
        activeModel: replacement,
        previousModel: currentModel,
        lastCheckedAt: now,
        lastSwitchedAt: now,
        lastStatus: "switched",
        lastError: outcome.error,
      });
      results.push({
        taskKey,
        activeModel: replacement,
        previousModel: currentModel,
        status: "switched",
        error: outcome.error,
        checkedAt: now.toISOString(),
        switchedAt: now.toISOString(),
      });
    } else {
      logger.error(
        { taskKey, model: currentModel, candidates, reason: outcome.error },
        "llmModelReview: active model unsupported and no affordable fallback succeeded",
      );
      await persistTaskRow({
        taskKey,
        activeModel: currentModel,
        previousModel: existing?.previousModel ?? null,
        lastCheckedAt: now,
        lastSwitchedAt: existing?.lastSwitchedAt ?? null,
        lastStatus: "unavailable",
        lastError: outcome.error,
      });
      results.push({
        taskKey,
        activeModel: currentModel,
        previousModel: existing?.previousModel ?? null,
        status: "unavailable",
        error: outcome.error,
        checkedAt: now.toISOString(),
        switchedAt: existing?.lastSwitchedAt?.toISOString() ?? null,
      });
    }
  }

  return results;
}

/**
 * Reactive recovery hook: if any runtime LLM call hits UNSUPPORTED_MODEL
 * between daily reviews, trigger an immediate debounced review and switch.
 */
export function reportModelError(task: LlmTaskKey, err: unknown): void {
  if (!isUnsupportedModelError(err)) return;
  const now = Date.now();
  if (now - lastReactiveReviewAt < REACTIVE_COOLDOWN_MS) return;
  lastReactiveReviewAt = now;
  logger.warn({ task }, "llmModelReview: runtime unsupported-model error detected; triggering immediate review");
  void runLlmModelReview({ force: true }).catch((reviewErr) => {
    logger.error({ err: reviewErr }, "llmModelReview: reactive review failed");
  });
}

export function startLlmModelReviewScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  logger.info("LLM model daily review scheduler: starting");

  void hydrateLlmModels()
    .then(() => runLlmModelReview({ force: false }))
    .then((results) => {
      const summary = results.map((r) => `${r.taskKey}=${r.activeModel}(${r.status})`).join(", ");
      logger.info({ summary }, "LLM model daily review: initial check complete");
    })
    .catch((err) => {
      logger.warn({ err }, "LLM model daily review: initial check deferred");
    });

  setInterval(() => {
    void runLlmModelReview({ force: false }).catch((err) => {
      logger.error({ err }, "LLM model daily review: scheduled check failed");
    });
  }, SCHEDULER_CHECK_MS).unref();
}

export function _resetLlmModelRegistryForTests(): void {
  inMemoryModels.clear();
  rejectedEnvModels.clear();
  reviewInFlight = null;
  lastReactiveReviewAt = 0;
  schedulerStarted = false;
}
