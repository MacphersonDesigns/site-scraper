# Site Scraper — Design Documentation

Planning docs for merging [`wp_dumpper`](../../wp_dumpper) into this project to produce a
single asset-acquisition tool shipping as a desktop executable and a hostable web app.

## Primary goal

> Gather the **highest-quality assets** available from any given website. Most targets
> happen to be WordPress, but the tool must work on any stack.

Everything else — SEO scoring, content analytics, dashboards — is secondary and exists to
make the gathered material useful.

## Documents

| Doc | Purpose |
|---|---|
| [STATUS.md](STATUS.md) | **Current state and resume point. Read this first.** |
| [01-findings.md](01-findings.md) | Evidence from comparing both tools' output on the same site. Read first — it justifies every decision downstream. |
| [02-architecture.md](02-architecture.md) | Target architecture: shared core, three shells, four-source asset pipeline. |
| [03-roadmap.md](03-roadmap.md) | Phased implementation plan with acceptance criteria. |
| [04-wp-companion-plugin.md](04-wp-companion-plugin.md) | Spec for the optional WordPress companion plugin and its pairing-key protocol. |

## Decisions already made

| Decision | Choice | Rationale |
|---|---|---|
| Base codebase | **TypeScript** (`site-scraper`) | Working Electron packaging, browser-based crawling works on any stack. See [01-findings.md](01-findings.md#why-typescript-is-the-base). |
| Python code | **Port ~1,150 of 4,241 lines**, drop the rest | No heavy dependencies (`requests`, `Flask`, `bs4` only). Much of it is client-specific one-offs. |
| Desktop shell | **Electron**, not Tauri | Already working; Tauri's size advantage vanishes once Chromium is bundled for Playwright. |
| WP companion plugin | **Build it, as an optional accelerator** | Only way past WordPress's 2560px `-scaled` ceiling. Pipeline must still work without it. |

## Status

Planning. No implementation started.
