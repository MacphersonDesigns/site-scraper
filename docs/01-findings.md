# Findings — Comparative Analysis

Evidence gathered by running both tools against the same site (`providencehouse.net`) and
comparing their exports file-by-file.

**Sources:**
- `Providence-House_20260807_171730.zip` — wp_dumpper output, 17 MB, 166 files
- `providence-house.zip` — site-scraper output, 51 MB, 1,026 files

---

## Summary

Neither tool gathers assets well, and they fail in **opposite directions**:

- **wp_dumpper** gets high-quality originals but only sees the WordPress media library.
- **site-scraper** sees every asset on the rendered page but collects downscaled derivatives.

The union of both, plus a canonicalization layer neither has, is the product.

---

## 1. Quality: wp_dumpper wins decisively

Identical images, as collected by each tool:

| Image | wp_dumpper | site-scraper | Loss |
|---|---|---|---|
| `ProvidenceHouseMinot-Entrance.jpg` | **1024×683** (140 K) | 150×150 (8 K) | 47× fewer pixels |
| `Minot-PH.jpg` | **1500×750** (100 K) | 1024×512 (56 K) | 2.1× |
| `Capitol_Social_Share.webp` | **1200×452** (20 K) | 1024×386 (16 K) | 1.4× |
| `DSC05214-scaled.jpg` | **2560×1707** (380 K) | *not collected* | total |
| `Brent-Bio-pic-scaled.png` | **1432×2560** (4.0 M) | *not collected* | total |

**38 of site-scraper's 118 unique images carry a WordPress resize suffix** (`-150x150`,
`-1024x683`, `-819x1024`). It is systematically collecting derivatives rather than sources.

### Root cause

[`src/extractor.ts:51`](../src/extractor.ts#L51):

```js
Array.from(document.querySelectorAll('img')).map(img => ({
  src: img.src || img.getAttribute('data-src') || '',
  ...
```

Two defects:

1. **`img.src` returns the srcset candidate the browser chose at the crawl viewport.** The
   `srcset` attribute — which lists every available resolution — is never read, so the
   largest candidate is never considered. This alone explains the `-150x150` and
   `-1024x683` captures.
2. **Only `img` elements are queried.** Misses CSS `background-image`, `<picture><source>`,
   `<video poster>`, inline SVG, and `<link rel="icon">`.

wp_dumpper avoids the problem entirely — [`wp_rest_dump.py:650`](../../wp_dumpper/wp_rest_dump.py#L650)
reads `media.get("source_url")` from `/wp/v2/media`, which always points at the original upload.

---

## 2. Coverage: site-scraper wins

**52 images site-scraper found that wp_dumpper structurally cannot see**, because they are
not in the WordPress media library:

| Category | Examples |
|---|---|
| Theme / static files | `Enerplus-logo.jpg`, `FIBT-logo.jpg`, `JLC-logo.jpg`, `3_careers.jpg` |
| Gallery images | `ProvidenceHouseMinot-Bedroom.jpg`, `-Kitchen2.jpg`, `-LaundryRoom.jpg` |
| External / third-party | `static.legitscript.com/seals/15437493.png` |

A REST-only tool will never retrieve these. A crawler is required.

### Caveat: site-scraper's count is inflated

Many "unique" site-scraper finds are Elementor image-optimizer variants of images it
already has:

```
Brent-1-rl3a7qf20olwcdlk378jo5b3bluuqgpiy1p2fvb820.webp
Providence-House-Headshots-Arnegard-02-1-rkb7huw3fx35c4431pf2ahveep7gjoayoolarr0g3s.webp
```

These are CDN-transformed derivatives — lower quality than the source by definition, and
they should collapse into a single canonical asset.

---

## 3. Storage: site-scraper is 3× bloated

| | wp_dumpper | site-scraper |
|---|---|---|
| Archive size | 17 MB | **51 MB** |
| Total files | 166 | **1,026** |
| Image files on disk | 69 | **370** |
| Unique images | 69 | 118 |
| Layout | flat `images/` | nested `<page>/images/` |

site-scraper stores a fresh copy of each image **per page that references it** — 370 files
collapse to 118 unique. It ships 3× the bytes for strictly lower-quality material.

**Implication:** adopt wp_dumpper's flat layout plus a manifest mapping asset → referencing
pages. Content-hash dedupe alone cuts output roughly 3×.

---

## 4. The 2560px ceiling — why REST is not enough either

Every `-scaled` file in wp_dumpper's export is capped at exactly 2560px on its long edge:

| Dimensions | File |
|---|---|
| 1432×**2560** | `Brent-Bio-pic-scaled.png` |
| **2560**×1707 | `DSC05214-scaled.jpg` |
| 2353×**2560** | `IMG_3186-scaled.jpeg` |
| **2560**×1707 | `Providence-House-Arnegard-…-02-scaled-1.jpg` |
| **2560**×1707 | `Providence-House-Arnegard-…-03-scaled-1.jpg` |

This is WordPress's [`big_image_size_threshold`](https://developer.wordpress.org/reference/hooks/big_image_size_threshold/)
(default 2560, since WP 5.3). On upload, WordPress downsizes any image whose long edge
exceeds it, saves that as `<name>-scaled.<ext>`, and **preserves the untouched original on
disk** under the un-suffixed name — recorded in attachment metadata as `original_image`.

`source_url` in the REST response points at the **scaled** file. The true original is
reachable only via `wp_get_original_image_path()`, i.e. from inside WordPress.

**22 of 69 images (32%) in the best available export are still not the true original.**

This is the entire justification for the companion plugin — see
[04-wp-companion-plugin.md](04-wp-companion-plugin.md).

---

## 5. Why TypeScript is the base

Both codebases were evaluated as the merge target.

| | site-scraper (TS, 6,508 lines) | wp_dumpper (Python, 4,241 lines) |
|---|---|---|
| Desktop executable | **Working** — electron-forge, DMG/ZIP makers, Chromium bundled via `extraResource` | None; would need PyInstaller from scratch |
| Shell abstraction | **Built** — [`app.js:5`](../src/ui/app.js#L5) branches Electron IPC vs HTTP fetch from one UI codebase | Flask templates only, browser-bound |
| Fetch capability | Real browser, renders JS, **any site** | `requests` + `bs4` — WordPress with public REST only |
| Dependencies to port | — | `requests`, `Flask`, `bs4`. No numpy/pandas/ML |

The Python project's *fetching* layer is the narrow one; its *analysis* layer is the
valuable part, and that layer is pure regex/string/counting work that ports cleanly.

Going the other direction would mean rebuilding the desktop packaging story from zero and
losing JS-rendered site support.

### Python disposition

Of 4,241 lines, roughly **1,150 are worth porting**:

| File | Lines | Disposition |
|---|---|---|
| `seo_analyzer.py` | 640 | **Port ~300** — scoring, keyword density, readability, heading hierarchy, alt-text audit. Drop `create_seo_report_html`. |
| `wp_rest_dump.py` | 756 | **Port ~350** — REST discovery, paged fetch, auth, HTML→markdown. |
| `single_page_extractor.py` | 1,143 | **Port ~350** — SEO data, media, forms, contact extraction, CSV export. **Drop ~450** (JB Lund dealer directory, `nectar_gmap`). |
| `content_analytics.py` | 347 | **Port ~150** — text stats, word frequency, phone/email extraction. |
| `raw_content_extractor.py` | 294 | **Drop** — entirely client-specific. |
| `complete_analyzer.py` | 424 | **Drop** — `subprocess` orchestration; `project-manager.ts` already does this. |
| `wp_dumper_web_gui.py` | 529 | **Drop** — `server.ts` replaces it. Salvage zip-export and directory-browse routes. |

The ported SEO analyzer gains accuracy: the Python version parses HTML with regex, while
the TS version has a live Playwright DOM to query.

---

## Validation assets

`scraped-data/` holds 10 previously scraped sites (`legacy-health`, `paloma-tech`,
`indak-media`, `providence-house`, `bellus`, `imagicon`, `ebs`, `bellus-medical`,
`outlet-dock-trailer`, `dakota-taxidermy`). Use these as regression fixtures when porting
the analysis layer — ported output can be diffed against the Python tool's output.
