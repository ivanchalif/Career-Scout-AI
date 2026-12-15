import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
}));

vi.mock("@workspace/db", () => ({
  llmModelConfigTable: { taskKey: "task_key" },
  db: {
    select: () => ({
      from: () => Promise.resolve([...state.rows.values()]),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => ({
        onConflictDoUpdate: ({ set }: { set: Record<string, unknown> }) => {
          const existing = state.rows.get(String(row.taskKey)) ?? {};
          state.rows.set(String(row.taskKey), { ...existing, ...row, ...set });
          return Promise.resolve([]);
        },
      }),
    }),
  },
}));

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: { chat: { completions: { create: vi.fn() } } },
}));

vi.mock("../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  _resetLlmModelRegistryForTests,
  getActiveModel,
  isUnsupportedModelError,
  runLlmModelReview,
  REVIEW_INTERVAL_MS,
} from "../llmModelRegistry";

function unsupportedErr(model: string) {
  return Object.assign(new Error(`400 Model '${model}' is not supported.`), {
    status: 400,
    code: "UNSUPPORTED_MODEL",
    error: { code: "UNSUPPORTED_MODEL", message: `Model '${model}' is not supported.` },
  });
}

describe("llmModelRegistry daily review", () => {
  beforeEach(() => {
    state.rows.clear();
    _resetLlmModelRegistryForTests();
    delete process.env["SCORING_MODEL"];
    delete process.env["ROLE_LEARNING_MODEL"];
    delete process.env["RESUME_MODEL"];
    delete process.env["LLM_FALLBACK_MODELS"];
  });

  it("deduplicates probes across tasks sharing the same healthy model", async () => {
    const create = vi.fn().mockResolvedValue({ choices: [{ message: { content: "OK" } }] });
    const results = await runLlmModelReview({
      force: true,
      client: { chat: { completions: { create } } },
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gpt-6-luna" }),
      expect.any(Object),
    );
    expect(results.every((r) => r.status === "ok" && r.activeModel === "gpt-6-luna")).toBe(true);
    expect(state.rows.size).toBe(3);
  });

  it("switches an unsupported model to the first working affordable high-volume fallback", async () => {
    state.rows.set("scoring", {
      taskKey: "scoring",
      activeModel: "gpt-4o-mini",
      previousModel: null,
      lastCheckedAt: null,
      lastSwitchedAt: null,
      lastStatus: "unchecked",
      lastError: null,
    });
    state.rows.set("resume_parsing", {
      taskKey: "resume_parsing",
      activeModel: "gpt-5-mini",
      previousModel: null,
      lastCheckedAt: null,
      lastSwitchedAt: null,
      lastStatus: "unchecked",
      lastError: null,
    });

    const create = vi.fn().mockImplementation(async ({ model }: { model: string }) => {
      if (model === "gpt-4o-mini" || model === "gpt-5-mini" || model === "gpt-6-luna") {
        throw unsupportedErr(model);
      }
      if (model === "gpt-5.4-mini") {
        return { choices: [{ message: { content: "OK" } }] };
      }
      throw unsupportedErr(model);
    });

    const results = await runLlmModelReview({
      force: true,
      client: { chat: { completions: { create } } },
    });

    expect(results.every((r) => r.status === "switched")).toBe(true);
    expect(results.every((r) => r.activeModel === "gpt-5.4-mini")).toBe(true);
    expect(getActiveModel("scoring")).toBe("gpt-5.4-mini");
    expect(getActiveModel("role_learning")).toBe("gpt-5.4-mini");
    expect(getActiveModel("resume_parsing")).toBe("gpt-5.4-mini");
    expect(state.rows.get("scoring")?.previousModel).toBe("gpt-4o-mini");
    expect(state.rows.get("resume_parsing")?.previousModel).toBe("gpt-5-mini");
  });

  it("keeps the current model on transient errors (5xx / 429 / network)", async () => {
    const create = vi.fn().mockRejectedValue(
      Object.assign(new Error("Service temporarily unavailable"), { status: 503 }),
    );

    const results = await runLlmModelReview({
      force: true,
      client: { chat: { completions: { create } } },
    });

    expect(results.every((r) => r.status === "error")).toBe(true);
    expect(getActiveModel("scoring")).toBe("gpt-6-luna");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("skips probing when all tasks were checked within the last 24 hours", async () => {
    const now = new Date("2026-12-15T18:00:00Z");
    const recent = new Date(now.getTime() - REVIEW_INTERVAL_MS + 60_000);
    for (const taskKey of ["scoring", "role_learning", "resume_parsing"]) {
      state.rows.set(taskKey, {
        taskKey,
        activeModel: "gpt-6-luna",
        previousModel: null,
        lastCheckedAt: recent,
        lastSwitchedAt: null,
        lastStatus: "ok",
        lastError: null,
      });
    }

    const create = vi.fn();
    const results = await runLlmModelReview({
      force: false,
      now,
      client: { chat: { completions: { create } } },
    });

    expect(create).not.toHaveBeenCalled();
    expect(results.every((r) => r.status === "skipped")).toBe(true);
  });

  it("overrides a stale env var model when the review confirms it is unsupported", async () => {
    process.env["ROLE_LEARNING_MODEL"] = "gpt-4o-mini";
    const create = vi.fn().mockImplementation(async ({ model }: { model: string }) => {
      if (model === "gpt-4o-mini") throw unsupportedErr(model);
      return { choices: [{ message: { content: "OK" } }] };
    });

    const results = await runLlmModelReview({
      force: true,
      client: { chat: { completions: { create } } },
    });

    const roleLearning = results.find((r) => r.taskKey === "role_learning");
    expect(roleLearning?.status).toBe("switched");
    expect(roleLearning?.activeModel).toBe("gpt-6-luna");
    expect(getActiveModel("role_learning")).toBe("gpt-6-luna");
  });

  it("detects unsupported model errors accurately", () => {
    expect(isUnsupportedModelError(unsupportedErr("gpt-4o-mini"))).toBe(true);
    expect(isUnsupportedModelError({ status: 404, message: "The model does not exist" })).toBe(true);
    expect(isUnsupportedModelError({ status: 429, message: "Rate limit exceeded" })).toBe(false);
    expect(isUnsupportedModelError({ status: 500, message: "Internal error" })).toBe(false);
  });
});
