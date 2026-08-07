# Implementation Roadmap

Phases are ordered by value against the primary goal — **highest-quality assets from any
site**. Each is independently shippable and leaves the app in a working state.

Phases 1–3 are the product. Everything after is leverage on top.

---

## Phase 1 — Fix DOM extraction

**Why first:** the single highest-value change in the codebase. Removes the defect that
causes 150×150 thumbnails to be collected in place of originals, and it is self-contained.

**Scope**

- Rewrite image discovery in [`extractor.ts:51`](../src/extractor.ts#L51) to parse the full
  `srcset` candidate list and select the highest descriptor.
- Extend discovery beyond `img`: `<picture><source>`, CSS `background-image` (computed
  styles included), `video[poster]`, media `<source>`, inline SVG, favicons, `og:image`.
- Add lazy-load attributes: `data-src`, `data-lazy-src`, `data-srcset`.
- Extend `ImageInfo` in [`types.ts`](../src/types.ts) to carry candidate lists and discovery
  method.

**Acceptance**

- Zero files with a `-{W}x{H}` suffix where a larger candidate appeared in `srcset`.
- Unit tests over srcset parsing, dimension inference, and candidate selection.

**Scope correction (verified during implementation).** The original criterion here —
`ProvidenceHouseMinot-Entrance.jpg` arriving at 1024×683 — **cannot be met by this phase**
and has moved to Phase 2. That element carries `srcset: null`: the page advertises no
variant beyond the 150×150 thumbnail, so nothing in the markup can lead to the larger file.
It is recoverable only by probing the de-suffixed URL (Phase 2) or via REST (Phase 3).

Phase 1 delivers what the markup *does* advertise. Verified live on `providencehouse.net`:

| Rendered by browser | Now selected | Matches wp_dumpper? |
|---|---|---|
| `hero-arnegard-seating-area-1024x512.jpg` | `hero-arnegard-seating-area.jpg` (1500w) | — |
| `Minot-PH-1024x512.jpg` | `Minot-PH.jpg` (1500w) | ✅ 1500×750 |
| `Capitol_Social_Share-1024x386.webp` | `Capitol_Social_Share.webp` (1200w) | ✅ 1200×452 |

**Status: complete.** 17 images across the two sampled pages remain resized because no
larger variant is advertised anywhere in their markup — that is precisely the Phase 2
backlog.

**Risk:** low. Additive, behind existing types.

---

## Phase 2 — Canonicalization and dedupe

**Why second:** without it, adding sources multiplies duplicates rather than improving
quality. This is the layer neither existing tool has.

**Scope**

- New `src/assets/canonicalize.ts` — URL normalization rules from
  [02-architecture.md](02-architecture.md#canonicalization).
- Variant grouping and best-candidate selection (source priority → pixel area → format →
  bytes).
- `HEAD` probing for de-suffixed originals, gated by `probeOriginals: 'auto'|'always'|'never'`,
  default `'auto'`.
- SHA-256 content dedupe.
- Flat `assets/` storage + `manifest.json`; `pages/<slug>/data.json` references assets by
  hash.

**Acceptance**

- `ProvidenceHouseMinot-Entrance.jpg` arrives at **1024×683**, not 150×150 — inherited from
  Phase 1, which cannot reach it. The probe strategy is already verified: that element has
  `srcset: null`, and a `HEAD` on the de-suffixed URL returns **200, 140,979 bytes**,
  matching wp_dumpper's copy exactly.
- Providence House output drops from 370 image files to ~118 unique, at **equal or higher**
  resolution throughout.
- Archive size falls roughly 3× against the current 51 MB.
- `manifest.json` validates against the documented schema; every asset lists its
  `referencedBy` pages.
- Elementor optimizer variants (`-rl3a7qf20olwcdlk…`) collapse into their canonical asset.

**Risk:** medium. The `-{n}` suffix (`Bonnie-Hughes-1.webp`) is genuinely ambiguous — it may
be a distinct upload. Group but never merge without a content-hash check.

---

## Phase 3 — WP REST and network sources

**Why third:** with canonicalization in place, new sources add coverage without adding
duplicates.

**Scope**

- `src/wp/rest-client.ts` — port `/wp/v2/media` pagination, discovery, auth from
  [`wp_rest_dump.py`](../../wp_dumpper/wp_rest_dump.py). Auto-detect via `/wp-json/` probe;
  skip silently on non-WordPress.
- Network interception — Playwright `response` handler capturing `image/*`, `font/*`,
  `video/*`, `application/pdf`.
- Feed both into the Phase 2 canonicalizer.

**Acceptance**

- Providence House yields the **union**: `DSC05214-scaled.jpg` (2560×1707) and
  `Brent-Bio-pic-scaled.png` from REST, *plus* theme assets (`Enerplus-logo.jpg`) and
  external images (`static.legitscript.com/…`) from crawl. Neither tool achieves this alone.
- Non-WordPress sites complete with no errors and no REST attempts.
- Every asset in `manifest.json` records which source won.

**Risk:** low-medium. REST auth needs care on protected endpoints.

---

## Phase 4 — Analysis layer port

**Why fourth:** valuable, but the assets are the product. Purely additive.

**Scope**

- `src/analysis/{seo,readability,content,scoring}.ts` — port ~1,150 lines per the
  disposition table in [01-findings.md](01-findings.md#python-disposition).
- Extend `SiteReport` with `seo` and `analytics`.
- Wire into [`project-manager.ts:486`](../src/project-manager.ts#L486).
- CSV export.

**Acceptance**

- Ported SEO scores match the Python tool within ±2 points across all 10 fixtures in
  `scraped-data/`.
- Readability (Flesch-Kincaid) matches within ±0.5.
- Full unit coverage; no network access in this layer.

**Risk:** low. Pure functions, and the Python output is available as a reference oracle.

---

## Phase 5 — WordPress companion plugin

**Why fifth:** the only route past the 2560px ceiling, but it applies solely to sites you
control. Full spec: [04-wp-companion-plugin.md](04-wp-companion-plugin.md).

**Scope**

- Plugin: pairing protocol, five read-only REST routes, admin screen, path allowlisting,
  chunked streaming.
- Client: source D in the pipeline, highest variant priority, `originalSha256` skip-list.
- Per-project pairing UI.

**Acceptance**

- Paired against a test site, images >2560px arrive at true original resolution with
  `isTrueOriginal: true`.
- Theme assets outside the media library are enumerated and fetched.
- Security: path traversal rejected; `permission_callback` on every data route; `/pair`
  rate-limited; tokens stored only as hashes.
- Unpaired projects still complete normally.

**Risk:** medium-high — this is the one component that runs on production sites. Security
review required before any client install.

---

## Phase 6 — Dashboards and UI

**Why sixth:** by now there is something worth displaying. This is the "good-looking app"
phase.

**Scope**

- Asset gallery — grid, dimensions, source badge, true-original indicator, filter and bulk
  export.
- SEO and content analytics views, replacing the Python HTML report generators.
- WordPress companion pairing panel.
- Progress detail for the multi-source pipeline over the existing SSE/IPC channels.

**Acceptance**

- Feature parity with the dropped `seo_analysis_report.html`, `master_dashboard.html`, and
  `content_analytics_dashboard.html`.
- Identical behaviour in Electron and hosted shells — no shell-specific UI code beyond the
  [`app.js:5`](../src/ui/app.js#L5) adapter.
- WCAG AA per [CLAUDE.md](../../../CLAUDE.md).

> **Process note:** this project mandates routing UI work through
> `accessibility-agents:accessibility-lead` before writing UI code. A `PreToolUse` hook
> enforces it — edits to UI files are blocked until the lead has been consulted.

**Risk:** low, but the largest phase by volume.

---

## Phase 7 — Packaging and hosting

**Scope**

- Verify electron-forge packaging with the new dependency set; confirm `playwright-browsers`
  still resolves in the packaged bundle.
- Sign and notarize the macOS build.
- Dockerfile for the hosted instance (adapt from
  [`wp_dumpper/Dockerfile`](../../wp_dumpper/Dockerfile)).
- Auth for the hosted deployment.

**Open decision — hosting model.** Phases 1–6 are identical either way; this only needs
answering here:

| Model | Work | Fit |
|---|---|---|
| **LAN / trusted network** | Existing `server.ts`, no auth, shared disk | A weekend. Small trusted team. |
| **Real multi-user** | Auth, job queue, per-user storage, concurrency control | Weeks. Untrusted network or external access. |

**Acceptance**

- `npm run make` produces a working signed DMG.
- Docker image runs the hosted UI with Playwright functioning in-container.

---

## Sequencing notes

- **1 → 2 is the critical path.** Phase 1 without Phase 2 yields higher-quality assets but
  worse duplication; Phase 2 without Phase 1 dedupes thumbnails efficiently. Ship together
  if a single release is preferred.
- **Phase 4 is fully parallelizable** — it touches no asset code and can proceed alongside
  1–3.
- **Phase 5 is optional to the roadmap.** If the plugin proves unwelcome on client sites,
  Phases 1–3 still deliver a strictly better tool than either existing one.
- **Use `scraped-data/` as the regression suite** throughout. Ten real sites already
  scraped; re-run after each phase and diff asset counts, resolutions, and total bytes.
