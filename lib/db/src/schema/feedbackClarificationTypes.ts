export type FeedbackClarification = {
  status: "pending" | "answered" | "skipped";
  reason: string;
  choice?: string;
  note?: string | null;
  answeredAt?: string;
  feedbackAt?: string;
  /** Input identity, not an assertion that the model analysis was correct. */
  fingerprint?: string;
};
