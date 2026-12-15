import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const llmModelConfigTable = pgTable("llm_model_config", {
  taskKey: text("task_key").primaryKey(),
  activeModel: text("active_model").notNull(),
  previousModel: text("previous_model"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastSwitchedAt: timestamp("last_switched_at", { withTimezone: true }),
  lastStatus: text("last_status").notNull().default("unchecked"),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertLlmModelConfigSchema = createInsertSchema(llmModelConfigTable);
export type LlmModelConfig = typeof llmModelConfigTable.$inferSelect;
export type InsertLlmModelConfig = z.infer<typeof insertLlmModelConfigSchema>;
