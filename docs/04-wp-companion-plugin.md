# WordPress Companion Plugin — Spec

**Working name:** `site-scraper-companion`
**Status:** specified, not built
**Nature:** optional accelerator. The asset pipeline must produce good results without it.

---

## Why it exists

REST-only collection hits a hard ceiling. From [01-findings.md](01-findings.md#4-the-2560px-ceiling--why-rest-is-not-enough-either):

> Every `-scaled` file caps at exactly 2560px on its long edge — WordPress's
> `big_image_size_threshold`. **22 of 69 images (32%)** in the best available export are
> still not the true original.

On upload, WordPress downsizes anything past the threshold, saves it as `<name>-scaled.<ext>`,
and preserves the untouched original on disk — recorded in attachment metadata as
`original_image`. The REST API's `source_url` points at the **scaled** file. The true
original is reachable only from inside WordPress, via `wp_get_original_image_path()`.

### What the plugin gets that REST cannot

| Capability | Why REST can't |
|---|---|
| **True originals past 2560px** | `source_url` returns the `-scaled` derivative |
| **Theme & plugin assets** | Not attachments — live in `wp-content/themes/`, `/plugins/` |
| **Orphaned uploads** | Files on disk never attached to a post |
| **Private / draft / password-protected media** | Filtered from unauthenticated REST |
| **Full attachment metadata** | Alt text, caption, description, EXIF/IPTC, focal point |
| **Bulk manifest in one request** | REST needs N paginated calls + N fetches |
| **Non-image originals** | Source video, PSD/AI, PDFs at full size |

Recovering ~32% of a site's images at true resolution, plus theme assets, is a large
enough win to justify a small plugin — for the sites you control.

---

## Pairing protocol

A scoped, revocable API key. **Not** WordPress Application Passwords — those grant
site-wide credentials, cannot be scoped to these endpoints, and are awkward to enter.

```
  WP admin                              Desktop / hosted app
  ────────                              ────────────────────
  Settings → Site Scraper
  [ Generate pairing code ]
        │
        ├── displays  A7K2-9QMX   (TTL 10 min, single use)
        │
        │                     user types code + site URL ──┐
        │                                                  │
        │   POST /wp-json/site-scraper/v1/pair             │
        │   { code: "A7K2-9QMX", client: "Alex's Mac" }  ◀──┘
        │
        ├── validate: not expired, not used, rate-limit OK
        ├── mint 256-bit token, store SHA-256 hash + label
        └── respond { token, siteName, wpVersion, mediaCount }
                            │
                            └──▶ app stores token in OS keychain

  All later requests:  Authorization: Bearer <token>
```

### Why a pairing code rather than pasting a key

The short code is typeable and expires; the long-lived token never crosses a human's
clipboard. Compromising a code is useless after 10 minutes or one use.

---

## Endpoints

Namespace `site-scraper/v1`. All read-only.

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/pair` | Exchange pairing code for a token. **Only unauthenticated route.** |
| `GET` | `/info` | Site name, WP version, counts, uploads dir size. Cheap handshake check. |
| `GET` | `/manifest` | Paginated asset inventory — see below. No file bytes. |
| `GET` | `/asset?id=<n>&variant=original` | Stream one file. |
| `POST` | `/unpair` | Revoke the calling token. |

### `GET /manifest`

`?page=1&per_page=100&include=media,themes,orphans`

```jsonc
{
  "total": 412,
  "page": 1,
  "pages": 5,
  "assets": [
    {
      "id": 3727,
      "kind": "attachment",
      "filename": "DSC05214.jpg",
      "mime": "image/jpeg",
      "url": "https://…/uploads/2024/01/DSC05214-scaled.jpg",
      "scaledWidth": 2560, "scaledHeight": 1707, "scaledBytes": 389120,

      // the payload REST cannot provide
      "hasTrueOriginal": true,
      "originalWidth": 6000, "originalHeight": 4000,
      "originalBytes": 14238976,
      "originalSha256": "9f2a…",

      "alt": "Providence House exterior",
      "caption": "", "description": "",
      "uploadedAt": "2024-01-15T09:22:11Z",
      "attachedTo": [128, 340],
      "exif": { "camera": "…", "lens": "…", "shotAt": "…" }
    },
    {
      "id": null,
      "kind": "theme-asset",
      "path": "themes/providence/assets/img/Enerplus-logo.jpg",
      "mime": "image/jpeg",
      "bytes": 34210,
      "sha256": "c41b…"
    }
  ]
}
```

Client-side, `originalSha256` lets the app **skip re-downloading** anything already held —
important on repeat runs of a multi-GB uploads directory.

---

## Security

The plugin streams files off a production server. Design accordingly.

### Authentication

- Token: 256 bits from `random_bytes(32)`, hex-encoded.
- **Store only `hash('sha256', $token)`** in `wp_options`, never the token itself.
- Compare with `hash_equals()` — constant time.
- Pairing codes: 8 chars from an unambiguous alphabet (no `0`/`O`, `1`/`I`), 10-minute TTL,
  single use, deleted on redemption.
- Rate-limit `/pair` — 5 attempts per IP per 15 minutes, then lock out. Brute-forcing an
  8-char code is otherwise feasible.

### Authorization

- Pairing-code generation requires `manage_options`.
- All data routes check the bearer token in `permission_callback` — **never** in the
  route handler. A missing `permission_callback` is the single most common WP REST
  vulnerability.
- Tokens are read-only by construction. No write route exists.

### Path safety

Non-negotiable, since routes serve files by identifier:

- Resolve every path with `realpath()` and assert it is inside an allowlisted root:
  `wp_get_upload_dir()['basedir']`, `get_theme_root()`, `WP_PLUGIN_DIR`.
- Reject anything resolving outside — no exceptions, no filters.
- Serve only allowlisted MIME types (images, fonts, video, PDF, common design formats).
- **Never** serve `.php`, `.env`, `wp-config.php`, `.sql`, `.log`, or dotfiles, regardless
  of location.

### Transport

- Require HTTPS for pairing. Refuse over plain HTTP unless
  `SITE_SCRAPER_ALLOW_INSECURE` is defined — for local dev only.
- Set `X-Robots-Tag: noindex` on all responses.

### Operational

- Admin screen lists paired clients: label, created, last used, IP. One-click revoke, plus
  revoke-all.
- Log pair / unpair / revoke to a capped option or the site's audit log.
- Uninstall hook deletes all tokens and options.

---

## Implementation sketch

```
site-scraper-companion/
├── site-scraper-companion.php    bootstrap, activation, uninstall
├── includes/
│   ├── class-auth.php            pairing codes, tokens, rate limiting
│   ├── class-rest-controller.php route registration + permission_callback
│   ├── class-inventory.php       attachment / theme / orphan enumeration
│   ├── class-streamer.php        path validation + chunked file streaming
│   └── class-admin.php           settings screen, pairing UI, client list
├── readme.txt
└── uninstall.php
```

Key WordPress APIs:

| API | Use |
|---|---|
| `wp_get_original_image_path( $id )` | **The point of the plugin** — true original path |
| `wp_get_attachment_metadata( $id )` | `original_image`, `sizes`, `image_meta` (EXIF) |
| `wp_get_upload_dir()` | Uploads root for path allowlisting |
| `get_post_meta( $id, '_wp_attachment_image_alt', true )` | Alt text |
| `register_rest_route()` | Routes — always with `permission_callback` |
| `wp_generate_password( 8, false )` | Pairing codes |

Constraints: PHP 7.4+, WordPress 5.6+, no Composer dependencies, single-file install via
the plugin uploader.

### Streaming large files

`readfile()` on a 14 MB original will exhaust memory on constrained hosts. Stream in
8 KB chunks with `fopen`/`fread`, call `ob_end_flush()` first, and send
`Content-Length` so the client can show progress. Support `Range` requests so interrupted
transfers resume rather than restart.

---

## Client integration

The plugin is **source D** in the pipeline ([02-architecture.md](02-architecture.md#the-asset-pipeline))
and carries the highest priority in variant selection — it is the only source that can
supply a true original.

Sequence on a paired project:

1. `GET /info` — confirm reachable, token valid.
2. `GET /manifest` — page through the full inventory.
3. Diff `originalSha256` against `manifest.json`; skip what is already held.
4. Fetch missing originals via `/asset`, concurrency-limited.
5. Run sources A/B/C anyway — the plugin does not see **external** assets like
   `static.legitscript.com/seals/…`, and the crawl is still needed for page structure,
   screenshots, and content.
6. Canonicalize the union as normal. Plugin-sourced assets win ties and are flagged
   `isTrueOriginal: true`.

### UI surface

Per-project: a "WordPress Companion" panel — paste site URL, enter pairing code, showing
connection state and last sync. Unpaired projects show a one-line hint that originals may
be capped at 2560px, with a link to install instructions.

> UI work in this project routes through `accessibility-agents:accessibility-lead` per
> [CLAUDE.md](../../../CLAUDE.md). The pairing-code entry field needs a real `<label>`,
> validation errors wired via `aria-describedby`, and connection-state changes announced
> in a live region.

---

## Open questions

1. **Distribution** — private GitHub release with a one-click updater, or submit to the
   wp.org directory? Directory listing means review latency and a public audit trail;
   private means you own update delivery.
2. **Multi-GB uploads directories** — cap total transfer, filter by date range, or filter
   by "attached to a published post"? Worth a project-level setting.
3. **Bundled zip endpoint** — a server-side zip of everything is one request but risks
   PHP timeouts and disk pressure. Per-file streaming with client-side concurrency is
   slower to start but far more robust. Recommend per-file; revisit if it proves slow.
