/**
 * Asset discovery — parsing and candidate selection.
 *
 * This module is deliberately free of Playwright and DOM globals: the browser
 * context collects *raw facts* (see `extractImages` in ../extractor.ts) and
 * everything interpretive happens here, in plain functions that can be unit
 * tested without a browser.
 *
 * Background: the previous implementation read `img.src`, which resolves to
 * whichever srcset candidate the browser selected at the crawl viewport. On a
 * WordPress site that routinely meant collecting a 150x150 thumbnail while a
 * 1024x683 candidate sat unused in the `srcset` attribute.
 */

import type {
  AssetDiscoveryMethod,
  ImageCandidate,
  ImageInfo,
  RawImageRecord,
} from '../types';

/**
 * File extensions we treat as images when inferring from a URL.
 */
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|bmp|svg|ico|tiff?)$/i;

/**
 * WordPress (and most CMS) resize convention: `name-1024x683.jpg`.
 * Bounded to 2-5 digits so version strings like `-1x1` or hashes don't match.
 */
const DIMENSION_SUFFIX =
  /-(\d{2,5})x(\d{2,5})(?=\.[a-z0-9]{2,5}(?:$|[?#]))/i;

/**
 * Parse an HTML `srcset` attribute into its candidate list.
 *
 * Follows the HTML spec's parsing algorithm closely enough for real-world
 * content: whitespace-delimited URL, optional `w` or `x` descriptor, candidates
 * separated by commas. A URL with a trailing comma terminates its candidate
 * without a descriptor.
 *
 * @example
 * parseSrcset('a.jpg 300w, b.jpg 1024w')
 * // => [{ url: 'a.jpg', width: 300 }, { url: 'b.jpg', width: 1024 }]
 */
export function parseSrcset(srcset: string): ImageCandidate[] {
  const candidates: ImageCandidate[] = [];
  if (!srcset) return candidates;

  const isWhitespace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
  let pos = 0;

  while (pos < srcset.length) {
    // Skip leading whitespace and stray separators.
    while (pos < srcset.length && (isWhitespace(srcset[pos]) || srcset[pos] === ',')) {
      pos++;
    }
    if (pos >= srcset.length) break;

    // The URL runs to the next whitespace character.
    const urlStart = pos;
    while (pos < srcset.length && !isWhitespace(srcset[pos])) {
      pos++;
    }
    let url = srcset.slice(urlStart, pos);
    let descriptor = '';

    if (url.endsWith(',')) {
      // Trailing comma ends the candidate; there is no descriptor.
      url = url.replace(/,+$/, '');
    } else {
      while (pos < srcset.length && isWhitespace(srcset[pos])) {
        pos++;
      }
      const descStart = pos;
      while (pos < srcset.length && srcset[pos] !== ',') {
        pos++;
      }
      descriptor = srcset.slice(descStart, pos).trim();
      if (srcset[pos] === ',') pos++;
    }

    if (!url) continue;

    const candidate: ImageCandidate = { url };
    for (const token of descriptor.split(/\s+/)) {
      const widthMatch = /^(\d+(?:\.\d+)?)w$/.exec(token);
      const densityMatch = /^(\d+(?:\.\d+)?)x$/.exec(token);
      if (widthMatch) {
        candidate.width = parseFloat(widthMatch[1]);
      } else if (densityMatch) {
        candidate.density = parseFloat(densityMatch[1]);
      }
    }

    candidates.push(candidate);
  }

  return candidates;
}

/**
 * Infer intrinsic dimensions from a CMS resize suffix in the URL.
 *
 * Most targets are WordPress, which encodes the rendered size directly in the
 * filename. When a candidate carries no `w` descriptor this is often the only
 * resolution signal available.
 *
 * @example
 * inferDimensionsFromUrl('https://x.test/entrance-1024x683.jpg')
 * // => { width: 1024, height: 683 }
 */
export function inferDimensionsFromUrl(url: string): { width?: number; height?: number } {
  if (!url) return {};
  const match = DIMENSION_SUFFIX.exec(url);
  if (!match) return {};
  return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) };
}

/**
 * Strip a CMS resize suffix, yielding the URL the original *probably* lives at.
 *
 * This only builds the candidate URL — it does not verify that it resolves.
 * Verification is Phase 2's job (HEAD probing); see docs/02-architecture.md.
 *
 * @example
 * stripDimensionSuffix('https://x.test/entrance-1024x683.jpg')
 * // => 'https://x.test/entrance.jpg'
 */
export function stripDimensionSuffix(url: string): string {
  return url.replace(DIMENSION_SUFFIX, '');
}

/**
 * Effective pixel width of a candidate, for ranking purposes.
 *
 * Preference order: explicit `w` descriptor, then a dimension parsed out of the
 * URL, then a density descriptor scaled against the element's rendered width.
 * Returns 0 when nothing is known, so undescribed candidates lose to described
 * ones but still beat nothing.
 */
export function candidateScore(candidate: ImageCandidate, renderedWidth?: number): number {
  if (candidate.width) return candidate.width;

  const inferred = inferDimensionsFromUrl(candidate.url);
  if (inferred.width) return inferred.width;

  if (candidate.density && renderedWidth) return candidate.density * renderedWidth;
  if (candidate.density) return candidate.density * 1000; // density with no layout context

  return 0;
}

/**
 * Pick the highest-resolution candidate from a set.
 *
 * Ties break toward the earlier candidate, which keeps output stable across
 * runs when a site serves identically-sized variants.
 */
export function selectBestCandidate(
  candidates: ImageCandidate[],
  renderedWidth?: number,
): ImageCandidate | undefined {
  let best: ImageCandidate | undefined;
  let bestScore = -1;

  for (const candidate of candidates) {
    if (!candidate.url || candidate.url.startsWith('data:')) continue;
    const score = candidateScore(candidate, renderedWidth);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
}

/**
 * Extract `url(...)` targets from a CSS value such as `background-image`.
 *
 * Handles multiple backgrounds, quoted and unquoted forms, and ignores
 * gradients and `none`.
 */
export function extractCssUrls(cssValue: string): string[] {
  if (!cssValue || cssValue === 'none') return [];
  const urls: string[] = [];
  const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(cssValue)) !== null) {
    const url = match[2].trim();
    if (url && !url.startsWith('data:')) urls.push(url);
  }

  return urls;
}

/**
 * Whether a URL plausibly points at an image.
 *
 * Used to filter CSS and network-derived URLs, which carry no element context.
 * Extension-less URLs pass — CDNs and image proxies routinely omit them, and a
 * false positive costs one failed download while a false negative loses an asset.
 */
export function looksLikeImage(url: string): boolean {
  if (!url || url.startsWith('data:')) return false;
  const withoutQuery = url.split('?')[0].split('#')[0];
  if (IMAGE_EXT.test(withoutQuery)) return true;
  return !/\.[a-z0-9]{2,5}$/i.test(withoutQuery);
}

/**
 * Normalize a URL for duplicate detection within a single page.
 *
 * Intentionally conservative: it drops cache-busting query strings and the
 * fragment, but leaves resize suffixes intact. Collapsing variants across
 * *sources* is Phase 2's canonicalization step, which has content hashes
 * available to do it safely.
 */
export function dedupeKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    for (const param of ['ver', 'v', 'cache', 'timestamp', '_']) {
      parsed.searchParams.delete(param);
    }
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * Turn one raw DOM record into an `ImageInfo`, choosing the best candidate.
 *
 * `src` is set to the winning candidate so existing download call sites
 * (project-manager.ts, crawler.ts) pick up the improvement without change.
 * `renderedSrc` preserves what the browser actually displayed, which makes the
 * before/after effect of this fix auditable in `report.json`.
 */
export function buildImageInfo(record: RawImageRecord): ImageInfo | undefined {
  const candidates: ImageCandidate[] = [];
  const seen = new Set<string>();

  const push = (url: string | undefined, extra: Partial<ImageCandidate> = {}): void => {
    if (!url) return;
    const key = dedupeKey(url);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ url, ...extra });
  };

  // Candidates from srcset carry explicit descriptors — richest signal first.
  for (const candidate of parseSrcset(record.srcset || '')) {
    push(candidate.url, { width: candidate.width, density: candidate.density });
  }
  for (const sourceSrcset of record.sourceSrcsets || []) {
    for (const candidate of parseSrcset(sourceSrcset)) {
      push(candidate.url, { width: candidate.width, density: candidate.density });
    }
  }

  // Then bare URLs: the rendered src, lazy-load attributes, and any extras.
  push(record.src);
  for (const url of record.lazyUrls || []) push(url);
  for (const url of record.extraUrls || []) push(url);

  const best = selectBestCandidate(candidates, record.renderedWidth);
  if (!best) return undefined;

  const inferred = inferDimensionsFromUrl(best.url);
  const isRendered = record.src ? dedupeKey(best.url) === dedupeKey(record.src) : false;

  return {
    src: best.url,
    alt: record.alt || '',
    // Intrinsic dimensions are only trustworthy for the variant the browser
    // actually decoded; for any other winner, fall back to the URL/descriptor.
    width: best.width ?? inferred.width ?? (isRendered ? record.naturalWidth : undefined),
    height: inferred.height ?? (isRendered ? record.naturalHeight : undefined),
    candidates: candidates.length > 1 ? candidates : undefined,
    discoveredBy: record.method,
    renderedSrc: record.src && !isRendered ? record.src : undefined,
  };
}

/**
 * Build the page's final image list from all raw records.
 *
 * Records are deduped by winning URL. Where two records resolve to the same
 * asset, the one with the richer candidate set wins, so an `<img srcset>` beats
 * a bare CSS background referencing the same file.
 */
export function consolidateImages(records: RawImageRecord[]): ImageInfo[] {
  const byUrl = new Map<string, ImageInfo>();

  for (const record of records) {
    const info = buildImageInfo(record);
    if (!info) continue;

    const key = dedupeKey(info.src);
    const existing = byUrl.get(key);

    if (!existing) {
      byUrl.set(key, info);
      continue;
    }

    const existingCount = existing.candidates?.length ?? 1;
    const incomingCount = info.candidates?.length ?? 1;

    if (incomingCount > existingCount) {
      // Preserve any alt text the weaker record had; CSS backgrounds have none.
      byUrl.set(key, { ...info, alt: info.alt || existing.alt });
    } else if (!existing.alt && info.alt) {
      existing.alt = info.alt;
    }
  }

  return Array.from(byUrl.values());
}

/**
 * Discovery methods that represent decorative or structural imagery rather
 * than page content. Exposed for reporting and UI filtering.
 */
export const NON_CONTENT_METHODS: readonly AssetDiscoveryMethod[] = [
  'favicon',
  'css-background',
];
