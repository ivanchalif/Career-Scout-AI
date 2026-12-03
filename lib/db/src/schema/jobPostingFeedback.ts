import { pgTable, text, integer, timestamp, serial, unique, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import type { FeedbackClarification } from "./feedbackClarificationTypes";

export const jobPostingFeedbackTable = pgTable("job_posting_feedback", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  jobPostingId: integer("job_posting_id").notNull(),
  kind: text("kind").notNull(),
  clarification: jsonb("clarification").$type<FeedbackClarification>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("job_posting_feedback_user_posting_key").on(table.userId, table.jobPostingId),
]);

export const insertJobPostingFeedbackSchema = createInsertSchema(jobPostingFeedbackTable).omit({ id: true, createdAt: true });
export type InsertJobPostingFeedback = z.infer<typeof insertJobPostingFeedbackSchema>;
export type JobPostingFeedback = typeof jobPostingFeedbackTable.$inferSelect;