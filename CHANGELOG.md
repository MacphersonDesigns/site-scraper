# Changelog

## Unreleased

### Added

- Analysis-specific TypeScript contracts for SEO, content, scoring, and
  readability results.
- Pure Flesch Reading Ease and syllable-counting functions ported from the
  Python analysis tools.
- Structured title, meta-description, heading, keyword, image-alt, and link
  audits that consume existing `PageData` without parsing HTML.
- Pure text statistics, word frequency, contact extraction, site aggregation,
  and content insights ported from the Python dashboard logic.
- Python-compatible SEO scoring, documented content scoring, equal-weight
  composite scoring, and a public `src/analysis/index.ts` barrel.
- Regression coverage for all ten real scraped-site fixtures and corrected
  external-link counting that excludes non-HTTP actions.
