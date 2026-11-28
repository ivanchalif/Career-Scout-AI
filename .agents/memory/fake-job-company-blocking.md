---
name: Fake Job company blocking
description: Product rule and reversibility of company blocking after a Fake Job dismissal.
---

A Fake Job dismissal blocks other current and future jobs from the same company, independently of job title. Keep other jobs recoverable in Filtered and preserve applied/deleted records and manually configured company filters.

**Why:** The user explicitly requested that dismissing a Fake Job should also block its company; switching the existing include/exclude mode would overwrite unrelated preferences.

**How to apply:** Treat current Fake Job dismissals as company-block evidence. Undo, restoration, or changing the reason removes that dismissal's block, but another remaining Fake Job dismissal at that company still blocks it. Use conservative company-name equality rather than substring matching to avoid blocking similarly named unrelated companies.
