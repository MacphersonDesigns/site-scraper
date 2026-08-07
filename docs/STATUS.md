# Status — resume point

Last updated: 2026-08-07. Update this file whenever a phase lands.

---

## Where things stand

| Phase | State | Branch |
|---|---|---|
| Electron desktop shell | **Committed** (was 6 months uncommitted) | `main` @ `b25de36` |
| 1 — Fix DOM extraction | **Done, merged, pushed** | `main` @ `49851de` |
| 4 — Analysis layer port | **Done, merged, pushed** (built by Codex) | `main` @ `8757445` |
| 2 — Canonicalization | **~85% done, committed, not merged** | `phase-2-canonicalization` @ `4b88e2b` |
| 5 — WP companion plugin | Spec written, prompt handed to Codex | not started |
| 3, 6, 7 | Not started | — |

`main` is pushed and clean. 196 tests pass on `phase-2-canonicalization`.

---

## The one thing left in Phase 2

Wire `gatherAssets()` into the crawl so it actually runs.

**Current state:** the whole pipeline exists, is tested, and is verified against
live data — but nothing calls it yet. Downloads still happen per-page through
the old path.

**What to change:**

- [`src/project-manager.ts`](../src/project-manager.ts) — `downloadPageAssets()` (~line 674)
  currently downloads each page's images inline during the crawl. Replace with a
  single post-crawl pass: collect all `PageData`, call `candidatesFromPages()`,
  then `gatherAssets()`, then `store.writeManifest()`.
- [`src/crawler.ts`](../src/crawler.ts) — `downloadPageAssets()` (~line 275) needs the
  same treatment for the CLI path.

**Why post-crawl and not per-page:** variants of the same image appear on
different pages. Grouping only works if every candidate is in hand before
ranking. This is the whole reason 440 candidates collapse to 76 assets.

**Consequences to handle:**
- On-disk layout changes from `pages/<slug>/images/` to flat `assets/` +
  `manifest.json`. `pages/<slug>/data.json` should reference assets by hash.
- Progress reporting shifts from per-page to a single bulk phase — the SSE/IPC
  callbacks in `project-manager.ts` need a sensible message for it.
- Inline SVGs (Phase 1) currently write per-page; fold them into the store.

**Verify with a real crawl**, not just tests. Then merge to `main`.

---

## Phase 2 results, measured

Verified by running the pipeline against the *previous* providencehouse.net
scrape's `report.json` — deliberately feeding it the old, pre-Phase-1 discovery
output so Phase 2 is exercised alone:

```
440 raw candidates  ->  76 stored assets
51 MB               ->  8.4 MB
38 resize-suffixed  ->  0
32 originals recovered by probing
```

`ProvidenceHouseMinot-Entrance.jpg`: **150x150 → 1024x683 (140,979 bytes)**,
byte-identical in size to wp_dumpper's copy. This was the headline acceptance
criterion.

The 7 remaining download failures are genuine broken images on the client site —
those URLs appear verbatim in the page markup and the server returns 404.

---

## What was built, and why it is shaped that way

### `src/assets/` (Phase 1 + 2)

| File | Role |
|---|---|
| `discovery.ts` | srcset parsing, dimension inference, candidate selection (Phase 1) |
| `canonicalize.ts` | Identity, grouping, ranking |
| `probe.ts` | HEAD probing for originals the page never links |
| `dimensions.ts` | Intrinsic dimensions from file headers |
| `store.ts` | SHA-256 content addressing, flat layout, manifest |
| `pipeline.ts` | Orchestration: group → probe → download → store |

### Non-obvious decisions — do not undo these without reading why

**Identity is `key` + `scope`, not one string.** Elementor writes optimized
copies to `/uploads/elementor/thumbs/` while sources live under
`/uploads/YYYY/MM/`. Matching on basename alone merges two unrelated `logo.png`
uploads from different months; matching on full path never collapses those
thumbs. Derivative paths get scope `*`; everything else is directory-scoped.

**A trailing `-{n}` is deliberately NOT stripped.** `Bonnie-Hughes-1.webp` may
be a genuinely different upload from `Bonnie-Hughes.webp`. Only a content hash
can tell, so they stay separate until the bytes prove otherwise.

**Downloads walk a ranked fallback chain.** Sites reference originals that were
deleted while derivatives survive. Ranking correctly prefers the original, it
404s, and without a fallback the asset is lost entirely. A smaller variant beats
nothing.

**Tracking beacons are filtered by host before any request.**
`bat.bing.com/action/0?...` has no file extension, so URL-shape heuristics pass
it. Content-Type is also checked on arrival.

**`ImageInfo.src` holds the best candidate, not what the browser rendered.**
That is why existing download call sites improved without modification.
`renderedSrc` preserves the browser's pick so the change stays auditable.

---

## Corrections already made to the plan

- Phase 1's acceptance criterion (`ProvidenceHouseMinot-Entrance.jpg` at
  1024×683) was **mis-assigned** — that element has `srcset: null`, so no markup
  parsing can reach it. Moved to Phase 2, where it now passes.
- Phase 4 was reordered below the asset work. The assets are the product; SEO
  dashboards are secondary.

---

## Parallel work

**Codex — Phase 4 (analysis layer):** done, verified, merged as `8757445`.
Worktree was at
`~/Documents/Codex/2026-08-07/task-port-the-python-analysis-layer/work/site-scraper-phase4`.

Note for future merges: `git diff --stat main..<codex-branch>` is misleading
when Codex branched from an older `main` — it reports everything `main` gained
as "deleted." Always diff from the merge base instead.

**Codex — Phase 5 (WP plugin):** prompt handed over, work not yet started.
Lands in a new top-level `wordpress-plugin/` directory, so it cannot conflict
with `src/`.

---

## Open decisions

1. **Hosting model** (Phase 7). LAN-with-no-auth is a weekend; real multi-user
   is weeks. Phases 1–6 are identical either way, so it is not blocking.
2. **`waitUntil: 'load'`** — changed from `networkidle` in the Electron commit
   (`b25de36`). `load` fires before lazy images hydrate. `ensureContentVisible()`
   scrolls, which should mitigate it, but this is untested and directly affects
   capture completeness. Measure when Phase 3 network interception lands.
3. **Dependabot** reports 10 vulnerabilities (1 critical, 6 high) on the repo,
   almost certainly from the Electron dev dependencies. Not blocking; worth a
   pass.

---

## Reference

- [README.md](README.md) — index and locked decisions
- [01-findings.md](01-findings.md) — the evidence everything rests on
- [02-architecture.md](02-architecture.md) — four-source pipeline, manifest schema
- [03-roadmap.md](03-roadmap.md) — all seven phases with acceptance criteria
- [04-wp-companion-plugin.md](04-wp-companion-plugin.md) — plugin spec + pairing protocol

Source project being merged from: `/Users/macphersondesigns/Sites/wp_dumpper`
(Python, read-only reference).

Regression fixtures: `scraped-data/` holds 10 real scraped sites. The two
comparison exports live on the Desktop under `Providence House Scrape/`.
