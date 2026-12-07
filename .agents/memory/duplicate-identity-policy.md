---
name: Duplicate identity policy
description: Evidence required for duplicate handling and the distinction between similar roles and the same opening.
---

Identical titles and companies qualify for automatic dashboard duplicate classification only against an applied or dismissed record. Two active jobs must stay visible and be offered for user review, even if identical.

**Why:** On 2026-11-09 the user narrowed the earlier automatic-duplicate rule: automatic flags require applied/dismissed history, not merely two matching active dashboard jobs. The earlier rejection of the Uber/Cultura comparison still prohibits cross-employer fuzzy matches.

**How to apply:** Equality ignores case and whitespace, not specialty, seniority, or punctuation. Preserve known location, requisition, and substantial description discrepancies for review. Only applied/dismissed records anchor recoverable automatic flags in Filtered; undoing that anchor restores active visibility. Honor pair exceptions, never alter saved history, and do not suppress active-active review merely because the matching evidence is exact.

Discarding an extra copy as “duplicate” must leave the retained active copy visible, not turn the discarded copy into a dismissal anchor.

**Why:** On 2026-11-09 the user clarified that resolving active-only duplicates must retain the other active opening.

**How to apply:** Duplicate-reason dismissals and legacy duplicate flags do not anchor automatic visibility filtering or repeated reviews. Separate applied or genuinely rejected history still takes precedence. Keep this consistent across lists, counts, and review suggestions without rewriting history.

“Not a duplicate” applies to the specific unordered pair and must persist per user; it must not suppress all comparisons involving either job.

**Why:** The user approved persistent pair-specific feedback rather than temporary page-state dismissal.

**How to apply:** Check pair exceptions in suggestions and cleanup, save only owned pairs, and show successful persistence only after the server confirms it.

Do not retroactively restore or remove historical jobs as part of deploying duplicate-policy improvements.

**Why:** The approved implementation explicitly excluded automatic historical restoration or deletion.

**How to apply:** Do not trigger a historical cleanup on page load or scheduled sync. Historical auditing/restoration requires a separate user decision; explicit cleanup and action-triggered matching must still require listing identity and preserve content.

Hide confirmed copies of applied/dismissed jobs through reversible visibility filtering rather than automatically changing the copies' saved lifecycle.

**Why:** The user explicitly approved fixing duplicate-filtering gaps “without changing history.” Secondary auto-deletions also make undoing the original action incomplete.

**How to apply:** Keep the applied/dismissed records and their copies intact. Expose hidden copies and their evidence in Filtered; pair-specific exceptions or undoing the anchor action restore visibility. Only an explicit cleanup selection may change additional records.

Aggregator metadata identifiers are not automatically employer requisitions. Treat a bare JSON-LD identifier as uncertain unless its issuer and employer scope are established.

**Why:** Aggregators can assign their own IDs, and unrelated employers can reuse the same requisition number. A matching identifier value alone would silently discard distinct openings.

**How to apply:** Prefer checked individual-posting redirects, recognized employer-scoped ATS URLs, or original-posting metadata tied to an explicit hiring-organization website. Conflicting metadata and blocked pages must not promote a redirect destination into verified identity. Keep provider provenance and prior verified evidence without rewriting lifecycle history.

Positive listing identity takes precedence over differing scraped text or formatted locations; conflicting verified requisitions still require review. Login documents are missing description evidence, not proof of a role-scope discrepancy or similarity.

**Why:** A same-URL historical copy remained visible because its refreshed page wording differed. LinkedIn authentication documents also looked like differing job descriptions, and email-specific posting URLs obscured shared identities.

**How to apply:** Normalize known provider-specific email links safely, compare identity before textual discrepancies, and reject authentication text both during fetching and when evaluating legacy descriptions. Preserve active-active review, pair exceptions, and immutable action history.
