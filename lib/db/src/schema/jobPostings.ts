import { pgTable, text, integer, timestamp, serial, unique, jsonb, real, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import type { RoleEvidence, RolePreference } from "./roleLearningTypes";
import type { FeedbackClarification } from "./feedbackClarificationTypes";

export type JobIdentityEvidence = {
  version: 1;
  status: "verified" | "uncertain";
  reason: string;
  observedAt: string;
  inputUrl: string;
  finalUrl: string;
  redirectChain: string[];
  originalUrl?: string;
  signals: string[];
};

export const jobPostingsTable = pgTable("job_postings", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
  company: text("company").notNull(),
  link: text("link"),
  jobIdentity: jsonb("job_identity").$type<JobIdentityEvidence>(),
  fullDescription: text("full_description").notNull(),
  extractedSkills: text("extracted_skills").array().notNull().default([]),
  requiredSkills: text("required_skills").array().notNull().default([]),
  niceToHaveSkills: text("nice_to_have_skills").array().notNull().default([]),
  minYearsExperience: integer("min_years_experience"),
  location: text("location"),
  remoteType: text("remote_type"),
  salaryMin: integer("salary_min"),
  salaryMax: integer("salary_max"),
  source: text("source").notNull().default("manual"),
  sourcePostedAt: timestamp("source_posted_at", { withTimezone: true }),
  availabilityStatus: text("availability_status"),
  availabilityCheckedAt: timestamp("availability_checked_at", { withTimezone: true }),
  availabilityReason: text("availability_reason"),
  availabilityConfidence: real("availability_confidence"),
  availabilityEvidence: jsonb("availability_evidence").$type<string[]>(),
  fieldEvidence: jsonb("field_evidence").$type<Record<string, { source: string; confidence: number }>>(),
  preferenceAdjustment: integer("preference_adjustment").notNull().default(0),
  preferenceReasons: text("preference_reasons").array().notNull().default([]),
  roleEvidence: jsonb("role_evidence").$type<RoleEvidence>(),
  rolePreference: jsonb("role_preference").$type<RolePreference>(),
  senderName: text("sender_name"),
  gmailMessageId: text("gmail_message_id"),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /** "user" = dismissal, "duplicate" = user-reported duplicate, "sweep" = automatic deduplication. */
  deletedBy: text("deleted_by"),
  dismissalUndoToken: text("dismissal_undo_token"),
  dismissalPreviousFeedback: jsonb("dismissal_previous_feedback").$type<{ kind: string; createdAt: string; clarification?: FeedbackClarification | null }>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("job_postings_user_gmail_key").on(table.userId, table.gmailMessageId),
  index("job_postings_user_lifecycle_created").on(table.userId, table.deletedAt, table.closedAt, table.createdAt),
  index("job_postings_user_applied").on(table.userId, table.appliedAt),
]);

export const insertJobPostingSchema = createInsertSchema(jobPostingsTable).omit({ id: true, createdAt: true });
export type InsertJobPosting = z.infer<typeof insertJobPostingSchema>;
export type JobPosting = typeof jobPostingsTable.$inferSelect;
