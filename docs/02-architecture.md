# Target Architecture

## Shape: one core, three shells

The existing project already has the right skeleton. [`src/ui/app.js:5`](../src/ui/app.js#L5):

```js
const IS_ELECTRON = typeof window !== 'undefined' && !!window.scraperAPI;
const api = IS_ELECTRON ? { /* IPC  */ } : { /* fetch */ };
```

One UI codebase, three delivery shells. Every feature lands in the core and surfaces
through all three automatically.

```
                        ┌──────────────────────────┐
                        │      src/ui  (shared)    │
                        │  index.html, app.js, css │
                        └────────────┬─────────────┘
              ┌──────────────────────┼──────────────────────┐
              │                      │                      │
      ┌───────┴───────┐     ┌────────┴────────┐    ┌────────┴────────┐
      │  src/cli.ts   │     │  src/server.ts  │    │  src/main/*.ts  │
      │   terminal    │     │  HTTP + SSE     │    │ Electron + IPC  │
      │               │     │  (team hosting) │    │  (executable)   │
      └───────┬───────┘     └────────┬────────┘    └────────┬────────┘
              └──────────────────────┼──────────────────────┘
                        ┌────────────┴─────────────┐
                        │   project-manager.ts     │
                        │  orchestration + state   │
                        └────────────┬─────────────┘
              ┌──────────────┬───────┴───────┬──────────────┐
      ┌───────┴──────┐ ┌─────┴──────┐ ┌──────┴──────┐ ┌─────┴──────┐
      │ src/assets/  │ │src/crawler │ │ src/analysis│ │  src/wp/   │
      │ acquisition  │ │  Playwright│ │  SEO/content│ │ REST + pair│
      └──────────────┘ └────────────┘ └─────────────┘ └────────────┘
```

Do not add a Python runtime. Do not rewrite the main process in Rust. Both add packaging
burden without buying anything the goal requires — see
[01-findings.md](01-findings.md#5-why-typescript-is-the-base).

---

## The asset pipeline

The centerpiece. Four independent **sources** feed a **canonicalization** stage, which
feeds **storage**.

```
  SOURCES (union, run concurrently)          CANONICALIZE            STORE
┌──────────────────────────────────┐
│ A. WP REST   /wp/v2/media        │──┐
│    source_url → originals        │  │
├──────────────────────────────────┤  │   ┌──────────────────┐   ┌─────────────┐
│ B. DOM       full srcset parse   │──┼──▶│ normalize URL    │──▶│ assets/     │
│    picture, bg-image, poster     │  │   │ group variants   │   │ (flat, hash │
├──────────────────────────────────┤  │   │ probe original   │   │  deduped)   │
│ C. Network   Playwright response │──┤   │ pick largest     │   │ manifest.json│
│    lazy-loaded, JS-injected      │  │   │ content-hash     │   └─────────────┘
├──────────────────────────────────┤  │   └──────────────────┘
│ D. Plugin    paired WP companion │──┘
│    TRUE originals, filesystem    │
└──────────────────────────────────┘
```

### Source A — WordPress REST media

`GET /wp-json/wp/v2/media?per_page=100&page=N` → `source_url` per attachment.

- Retrieves originals (subject to the 2560px `-scaled` ceiling).
- Catches media **never referenced on any crawled page**.
- Auto-detected by probing `/wp-json/`; skipped silently on non-WordPress sites.
- Port from [`wp_rest_dump.py:650`](../../wp_dumpper/wp_rest_dump.py#L650).

### Source B — DOM extraction (rewrite of the current one)

Replaces the defective [`extractor.ts:51`](../src/extractor.ts#L51). Must collect:

| Selector / property | Notes |
|---|---|
| `img[srcset]` | **Parse every candidate, take highest `w`/`x` descriptor.** The current bug. |
| `img[src]`, `img[data-src]`, `img[data-lazy-src]` | Include common lazy-load attributes |
| `picture > source[srcset]` | All candidates across all `<source>` elements |
| `[style*="background-image"]`, computed styles | CSS backgrounds — currently invisible |
| `video[poster]`, `video source`, `audio source` | |
| `svg` (inline) | Serialize to file |
| `link[rel*="icon"]`, `link[rel="apple-touch-icon"]` | |
| `meta[property="og:image"]`, `meta[name="twitter:image"]` | Often the highest-res variant available |

Record `alt`, `title`, `loading`, and natural dimensions alongside each URL.

### Source C — Network interception

Currently unused, and free. Attach to Playwright's `response` event and record every
response whose `content-type` matches `image/*`, `font/*`, `video/*`, or
`application/pdf`.

Catches lazy-loaded, JS-injected, and CSS-referenced assets on **any** stack — the only
source that requires no knowledge of the site's markup conventions.

### Source D — WP companion plugin (optional)

Paired via API key. Breaks the 2560px ceiling and enumerates theme/plugin assets outside
the media library. Full spec: [04-wp-companion-plugin.md](04-wp-companion-plugin.md).

The pipeline **must produce good results without it** — most targets will not have it
installed.

---

## Canonicalization

The layer neither existing tool has. Given a pool of URLs from all four sources, decide
which represent the *same underlying asset*, and keep the best.

### 1. Normalize to a canonical identity

Strip, in order:

| Pattern | Example | Meaning |
|---|---|---|
| `-{W}x{H}` before extension | `entrance-150x150.jpg` → `entrance.jpg` | WordPress registered size |
| `-scaled` | `DSC05214-scaled.jpg` → `DSC05214.jpg` | WP `big_image_size_threshold` downsize |
| `-{base36hash}` (≥20 chars) | `Brent-1-rl3a7qf20olwcdlk….webp` → `Brent-1.webp` | Elementor / CDN optimizer |
| `-{n}` dedupe suffix | `Bonnie-Hughes-1.webp` | **Ambiguous** — may be a genuinely different upload. Group but never merge without a content check. |
| Query strings | `?ver=1.2.3`, `?w=800` | Cache-busting / on-the-fly resize |

### 2. Probe for a better original

When the best candidate in a group still looks like a derivative, issue a `HEAD` for the
de-suffixed URL. If it resolves 200, fetch it instead.

**Cost:** one extra request per group. On a 500-image site that is real crawl time.
**Default:** probe only when the candidate matches a derivative pattern. Make it a project
setting (`probeOriginals: 'auto' | 'always' | 'never'`, default `'auto'`).

### 3. Select the winner

Rank within each group by, in order:

1. Source priority — **D (plugin) > A (REST) > C (network) > B (DOM)**
2. Pixel area (decoded dimensions, not byte size)
3. Format preference on ties — lossless/original over re-encoded
4. Byte size as final tiebreak

### 4. Content-hash dedupe

SHA-256 the bytes. Identical hashes collapse to one stored file regardless of URL. This is
what removes site-scraper's 3× per-page duplication.

---

## Storage layout

Flat, deduped, with a manifest — replacing the current per-page nesting.

```
scraped-data/<project>/
├── assets/
│   ├── images/          DSC05214.jpg, Brent-Bio-pic.png, …
│   ├── fonts/
│   ├── documents/       PDFs and other media-library files
│   └── svg/
├── pages/
│   └── <slug>/
│       ├── data.json        page metadata, references assets by hash
│       ├── content.md       readable extraction
│       └── screenshot.png
├── manifest.json        asset index — see schema below
├── report.json          existing SiteReport, extended
└── summary.txt
```

### `manifest.json` schema

```jsonc
{
  "project": "providence-house",
  "baseUrl": "https://providencehouse.net",
  "generatedAt": "2026-08-07T17:17:30Z",
  "sources": ["rest", "dom", "network"],   // "plugin" when paired
  "assets": [
    {
      "id": "sha256:9f2a…",
      "path": "assets/images/DSC05214.jpg",
      "canonicalName": "DSC05214.jpg",
      "mime": "image/jpeg",
      "bytes": 389120,
      "width": 2560,
      "height": 1707,
      "source": "rest",
      "originalUrl": "https://…/uploads/2024/01/DSC05214-scaled.jpg",
      "isTrueOriginal": false,          // true only when source === "plugin"
      "variants": [                      // discarded derivatives, for provenance
        { "url": "…/DSC05214-1024x683.jpg", "width": 1024, "height": 683 }
      ],
      "alt": "Providence House exterior",
      "referencedBy": ["pages/home", "pages/about"]
    }
  ]
}
```

`referencedBy` preserves the page↔asset relationship that flat storage would otherwise
lose. `variants` makes it auditable which derivatives were rejected and why.

---

## Analysis layer

Ported from Python, as pure functions over `PageData` — no I/O, so they are directly
unit-testable against the 10 fixtures in `scraped-data/`.

```
src/analysis/
├── seo.ts           title/meta/heading audit, scoring
├── readability.ts   Flesch-Kincaid, syllable counting
├── content.ts       word frequency, phone/email extraction, text stats
└── scoring.ts       composite site score
```

Extend `SiteReport` in [`types.ts`](../src/types.ts) with `seo` and `analytics` members.
Existing consumers are unaffected — [`project-manager.ts:486`](../src/project-manager.ts#L486)
already writes `report.json`.

---

## Non-goals

- Cloning sites for republication. [`cloner.ts`](../src/cloner.ts) stays as-is; it is a
  separate feature from asset acquisition.
- A Python runtime in the shipped app.
- Rewriting the UI framework. Extend the existing vanilla JS.
