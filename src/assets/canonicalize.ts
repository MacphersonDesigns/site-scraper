/**
 * Canonicalization — deciding which URLs describe the same underlying asset,
 * and which copy of it to keep.
 *
 * Neither source tool had this layer, and both suffered for it: site-scraper
 * stored 370 image files that reduced to 118 distinct images, while collecting
 * `-150x150` derivatives alongside the sources they were generated from.
 *
 * Pure functions only — no network, no filesystem. Probing lives in `probe.ts`
 * and storage in `store.ts`.
 */

import type { AssetCandidate, AssetSource, CanonicalIdentity } from '../types';

/**
 * Paths whose contents are, by construction, generated derivatives.
 *
 * Assets here may be grouped with a source living in a different directory,
 * which is otherwise disallowed.
 */
const DERIVATIVE_PATHS = [
  '/elementor/thumbs/',
  '/uploads/cache/',
  '/cache/images/',
  '/timthumb/',
  '/_next/image',
  '/cdn-cgi/image/',
];

/** CMS resize suffix: `name-1024x683.jpg`. */
const DIMENSION_SUFFIX = /-(\d{2,5})x(\d{2,5})(?=\.[a-z0-9]{2,5}$)/i;

/** WordPress `big_image_size_threshold` downsize marker, optionally with a dedupe index. */
const SCALED_SUFFIX = /-scaled(?=(?:-\d+)?\.[a-z0-9]{2,5}$)/i;

/**
 * Image-optimizer content hash, as appended by Elementor and similar plugins.
 *
 * Requires 20+ characters containing at least one digit, so ordinary
 * hyphenated words in a long filename are not mistaken for a hash.
 */
const OPTIMIZER_HASH = /-(?=[a-z0-9]*\d)[a-z0-9]{20,}(?=\.[a-z0-9]{2,5}$)/i;

/** Query parameters that never change which file is being addressed. */
const VOLATILE_PARAMS = ['ver', 'v', 'cache', 'timestamp', '_', 'rev', 'nocache'];

/**
 * Relative trust of each source when choosing between equal-resolution copies.
 * Higher wins.
 */
const SOURCE_PRIORITY: Record<AssetSource, number> = {
  plugin: 4,
  rest: 3,
  network: 2,
  dom: 1,
};

/**
 * Formats that survive re-encoding without loss, preferred on ties.
 */
const FORMAT_PRIORITY: Record<string, number> = {
  png: 3,
  jpg: 2,
  jpeg: 2,
  webp: 1,
  avif: 1,
  gif: 1,
};

/**
 * Strip volatile query parameters and the fragment from a URL.
 */
export function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    for (const param of VOLATILE_PARAMS) {
      parsed.searchParams.delete(param);
    }
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * Remove every derivative marker from a filename, yielding the source name.
 *
 * Applied in order — an Elementor thumb can carry all three at once, as in
 * `Providence-House-Headshots-Arnegard-02-scaled-1-rkb7huw3fx….webp`.
 *
 * A trailing `-{n}` dedupe index is deliberately **not** stripped:
 * `Bonnie-Hughes-1.webp` may be a genuinely different upload from
 * `Bonnie-Hughes.webp`, and only a content hash can tell.
 */
export function normalizeFilename(filename: string): string {
  let name = filename;
  name = name.replace(OPTIMIZER_HASH, '');
  name = name.replace(DIMENSION_SUFFIX, '');
  name = name.replace(SCALED_SUFFIX, '');
  return name;
}

/**
 * Whether a URL is provably a generated derivative rather than an original.
 */
export function isDerivativeUrl(url: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url;
  }

  if (DERIVATIVE_PATHS.some((path) => pathname.includes(path))) return true;

  const filename = pathname.split('/').pop() ?? '';
  return (
    DIMENSION_SUFFIX.test(filename) ||
    SCALED_SUFFIX.test(filename) ||
    OPTIMIZER_HASH.test(filename)
  );
}

/**
 * Compute the identity used to group URLs.
 *
 * Assets in a known derivative path get scope `'*'`, letting them group with a
 * source elsewhere. Everything else is scoped to its directory, so two
 * unrelated `logo.png` uploads in different months stay distinct.
 */
export function canonicalIdentity(url: string): CanonicalIdentity {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url;
  }

  const segments = pathname.split('/');
  const filename = segments.pop() ?? '';
  const directory = segments.join('/');

  const inDerivativePath = DERIVATIVE_PATHS.some((path) => pathname.includes(path));

  return {
    key: normalizeFilename(filename).toLowerCase(),
    scope: inDerivativePath ? '*' : directory.toLowerCase(),
    isDerivative: isDerivativeUrl(url),
  };
}

/**
 * Whether two identities may be treated as the same asset.
 *
 * Same key is necessary but not sufficient: the scopes must match, unless one
 * side lives in a known derivative location and therefore has no meaningful
 * directory of its own.
 */
export function identitiesMatch(a: CanonicalIdentity, b: CanonicalIdentity): boolean {
  if (a.key !== b.key) return false;
  if (a.scope === b.scope) return true;
  return a.scope === '*' || b.scope === '*';
}

/**
 * Group candidates by canonical identity.
 *
 * Groups are keyed by identity key; candidates sharing a key but with
 * incompatible scopes are kept in separate groups, so the returned map may hold
 * several entries per key (suffixed to keep them distinct).
 */
export function groupCandidates(
  candidates: AssetCandidate[],
): Map<string, AssetCandidate[]> {
  const groups = new Map<string, { identity: CanonicalIdentity; items: AssetCandidate[] }>();

  for (const candidate of candidates) {
    const identity = canonicalIdentity(candidate.url);
    let placed = false;

    for (const group of groups.values()) {
      if (identitiesMatch(group.identity, identity)) {
        group.items.push(candidate);
        // A concrete scope is more informative than the derivative wildcard.
        if (group.identity.scope === '*' && identity.scope !== '*') {
          group.identity = identity;
        }
        placed = true;
        break;
      }
    }

    if (!placed) {
      groups.set(`${identity.key}::${groups.size}`, { identity, items: [candidate] });
    }
  }

  const result = new Map<string, AssetCandidate[]>();
  for (const [id, group] of groups) {
    result.set(id, group.items);
  }
  return result;
}

/**
 * Pixel area of a candidate, or 0 when its dimensions are unknown.
 */
function pixelArea(candidate: AssetCandidate): number {
  if (!candidate.width) return 0;
  return candidate.width * (candidate.height ?? candidate.width);
}

/**
 * File extension, lowercased, without the dot.
 */
function extensionOf(url: string): string {
  const withoutQuery = url.split('?')[0].split('#')[0];
  const match = /\.([a-z0-9]{2,5})$/i.exec(withoutQuery);
  return match ? match[1].toLowerCase() : '';
}

/**
 * Rank candidates within a group, best first.
 *
 * Order: source trust, then pixel area, then a non-derivative URL over a
 * derivative one, then format, then byte size. Source leads because a plugin or
 * REST URL is a known original even when its dimensions have not been measured
 * yet.
 */
export function rankCandidates(candidates: AssetCandidate[]): AssetCandidate[] {
  return [...candidates].sort((a, b) => {
    const source = SOURCE_PRIORITY[b.source] - SOURCE_PRIORITY[a.source];
    if (source !== 0) return source;

    const area = pixelArea(b) - pixelArea(a);
    if (area !== 0) return area;

    const derivative = Number(isDerivativeUrl(a.url)) - Number(isDerivativeUrl(b.url));
    if (derivative !== 0) return derivative;

    const format =
      (FORMAT_PRIORITY[extensionOf(b.url)] ?? 0) - (FORMAT_PRIORITY[extensionOf(a.url)] ?? 0);
    if (format !== 0) return format;

    return (b.bytes ?? 0) - (a.bytes ?? 0);
  });
}

/**
 * Choose the single best candidate for a group.
 */
export function selectWinner(candidates: AssetCandidate[]): AssetCandidate | undefined {
  return rankCandidates(candidates)[0];
}

/**
 * Build the URL an original probably lives at, by removing derivative markers.
 *
 * Returns undefined when the URL carries no markers, or when it sits in a
 * derivative path — an Elementor thumb's source lives in a different directory
 * entirely, so a de-suffixed URL in `thumbs/` would not resolve. Recovering
 * those requires the REST media source.
 *
 * The result is a guess. `probe.ts` verifies it before use.
 */
export function probableOriginalUrl(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }

  if (DERIVATIVE_PATHS.some((path) => parsed.pathname.includes(path))) return undefined;

  const segments = parsed.pathname.split('/');
  const filename = segments.pop() ?? '';
  const normalized = normalizeFilename(filename);
  if (normalized === filename) return undefined;

  parsed.pathname = [...segments, normalized].join('/');
  return parsed.href;
}

/**
 * Merge the page references of every candidate in a group.
 */
export function mergeReferences(candidates: AssetCandidate[]): string[] {
  const pages = new Set<string>();
  for (const candidate of candidates) {
    for (const page of candidate.referencedBy ?? []) pages.add(page);
  }
  return Array.from(pages);
}

/**
 * Pick the most useful alt text available in a group.
 *
 * CSS backgrounds and network-intercepted assets carry none, so a longer
 * description from an `<img>` should survive consolidation.
 */
export function mergeAltText(candidates: AssetCandidate[]): string {
  let best = '';
  for (const candidate of candidates) {
    const alt = candidate.alt?.trim() ?? '';
    if (alt.length > best.length) best = alt;
  }
  return best;
}
