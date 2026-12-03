# Full-posting preference learning

This feature adds a separate, reversible seniority/domain ranking component.
It never hides a job, rewrites Profile fit, or changes job lifecycle status.
Existing explicit filters and other response-learning rules remain independent.

## Evidence and conservative inference

- The background scoring worker extracts quoted scope and domain facts. Snippets
  are enriched only through the existing public-page scraper and a verified
  individual listing. Gated or ambiguous pages stay unknown.
- Evidence is cached by stored content/title fingerprint and analysis version.
  Unsupported quotes, categories, and incidental domain references are rejected.
- Three independent recent negative examples are required by default.
  Duplicate mirrors count once. Matching applications or explicit likes veto a
  broad negative inference; explicit likes have greater positive weight.
- Scope needs matching ownership and at least one other responsibility dimension
  without conflicting scope evidence. Years or senior titles alone do not qualify.
- Wrong-domain patterns require a single supported product/customer domain and
  role function. Mixed domains and employer industry alone are not penalized.
  Low-confidence alternatives, unknown observations, and supported `other`
  categories are retained; dropping them must not create artificial uniqueness.
- Current feedback is reread, including Undo and unapply. Reset establishes a
  server-owned cutoff for these dimensions only; historical job actions stay saved.

## Background limits

### Optional dismissal clarification

Unclear Wrong domain, Too junior, Not my role, and ambiguous Wrong location
reasons can show a short follow-up in the existing dismissal dialog. The question
is also accessible under **Clarify dismissal reason** in Deleted, including older
dismissals. Questions use cached evidence and the configured confidence threshold;
they do not call an AI model on the dismissal path.

Answers are structured, optional, and editable. Drafts survive automatic closing
within the same browser session. Saving pauses auto-dismiss; closing does not
change the dismissal. Skipping, Something else, and Only this job remain neutral
for broader learning. Exact-repeat protections still apply to the dismissed job.
Free-text context is saved for review, not converted into an inferred exclusion.

A selected domain or function can disambiguate a training example, but future
candidates must still have clear full-posting evidence. A selected scope concern
needs matching supported scope facts and function. Different selected concerns
are not combined to meet the three-independent-example threshold. Matching
applications/likes veto a negative generalization for that selected dimension.
These answers affect ranking only, never visibility or Profile fit.

Answers are bound to the reason, feedback timestamp, owner, and posting input.
Changing the reason clears the answer, stale submissions are rejected, and Undo
restores the prior clarification along with the previous feedback. Answer time
participates in recency/reset cutoffs. Enrichment/model-version changes do not
invalidate explicit answers when the posting input has not changed.

The existing durable scoring queue runs evidence-only jobs without rescoring
historical fit reports. Normal scoring takes priority. Failed analysis retries
with the queue's bounded backoff; terminal failures remain uncertain and can be
retried using the existing re-analysis action.

The scheduler checks for changes every 15 seconds, refreshes up to 100 stale
ranking records per user per pass, and yields between updates. The dashboard's
existing refresh interval makes the updated metadata visible without reloading.
The persisted revision includes a daily epoch so recency is recomputed even
without new feedback; the same bounded batches process that daily refresh.
No model call is made from a dashboard read or a dismissal request.

The following optional environment settings are read by the API server; change
them through the workspace environment settings and restart the server:

| Setting | Default | Bounds |
| --- | --- | --- |
| `ROLE_LEARNING_MODEL` | `gpt-4o-mini` | Existing OpenAI-compatible integration |
| `ROLE_LEARNING_MIN_EXAMPLES` | `3` | 3–20 |
| `ROLE_LEARNING_CONFIDENCE` | `0.85` | 0.85–0.99 |
| `ROLE_LEARNING_MAX_ADJUSTMENT` | `6` | 1–12 points |
| `ROLE_LEARNING_HISTORY_LIMIT` | `500` | 1–500 response-bearing postings |
| `ROLE_LEARNING_BATCH_SIZE` | `5` | 1–20 queued enrichment jobs per user/pass |

Recent response-bearing examples are prioritized ahead of the 500 most recent
upcoming candidates. The final combined response adjustment remains bounded
between -20 and +12. Old import-time general-choice explanations remain historical;
the new full-posting component refreshes separately.

## Controls and contract

Dashboard → How ranking works → Learn seniority and domain from your choices.
The user can disable learning or confirm a reset without a destructive modal.

`GET /api/role-learning` reads settings and thresholds.
`PUT /api/role-learning` accepts optional `enabled` and `reset` booleans.
Authenticated ownership is server-derived. Settings updates clear only this
feature's ranking metadata, not saved jobs, applications, feedback, or filters.

## Verification

Deterministic API tests cover scope/domain evidence, confidence, mixed domains,
positive counterexamples, mirrors, reset/Undo, isolation, cache behavior and
background-only updates. The isolated dropdown browser fixture covers explanation,
disable persistence, reset confirmation and history preservation with no real
account, email, database write, or AI request.
