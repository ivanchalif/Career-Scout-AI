---
name: Concurrent Vite dependency caches
description: Why preview and fixture servers require independent Vite optimization caches.
---

Use independent dependency caches for Vite servers with different configurations, even when they serve the same application root.

**Why:** Concurrent regression and preview servers overwrote a shared dependency cache. The preview then crashed in Radix's tooltip context with a null React hook dispatcher despite React deduplication already being enabled.

**How to apply:** Preserve cache isolation when adding or changing test, mock, and preview configurations. An invalid hook call during simultaneous runs can be a cache collision, not necessarily a component hook violation or incompatible installed React versions.
