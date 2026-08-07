# Analysis module

This module ports the useful SEO and content-analysis rules from the legacy
Python project into typed, deterministic TypeScript.

## Boundaries

- Inputs are already-scraped `PageData` objects or plain text.
- Production functions perform no network requests, browser work, or file I/O.
- `src/types.ts` and `SiteReport` remain unchanged; a later integration branch
  owns report wiring.
- Each analysis file can be tested independently.

## Public flow

1. `analyzeSeoAudit(page)` builds structured per-page SEO facts.
2. `analyzeContentAudit(pages)` aggregates text and contact facts site-wide.
3. The scoring module adds diagnostic scores without mutating either audit.

## Verification

```bash
npx tsc --noEmit
npx vitest run tests/analysis.test.ts
npx vitest run
```

The real-site regression cases use the git-ignored `scraped-data/*/report.json`
fixtures when that local dataset is available.
