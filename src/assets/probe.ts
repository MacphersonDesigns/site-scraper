/**
 * Original-URL probing.
 *
 * Many CMS pages reference only a derivative and never advertise the source.
 * On providencehouse.net the `<img>` for `ProvidenceHouseMinot-Entrance` has
 * `srcset: null` and points at a 150x150 thumbnail, while the 1024x683 original
 * sits at the de-suffixed URL and returns 200. No amount of markup parsing
 * reaches it; only asking the server does.
 *
 * Probes are HEAD requests, cached per-run, and concurrency limited.
 */

import { probableOriginalUrl } from './canonicalize';

/**
 * How aggressively to look for originals the page never linked.
 *
 * - `never`  — no probing; fastest, and correct when a run must stay quiet
 * - `auto`   — probe only when the best known candidate is still a derivative
 * - `always` — probe every group, even when a source URL is already in hand
 */
export type ProbeMode = 'never' | 'auto' | 'always';

/** Result of a successful probe. */
export interface ProbeResult {
  /** URL that responded */
  url: string;
  /** Content-Length, when the server reported one */
  bytes?: number;
  /** Content-Type, when the server reported one */
  contentType?: string;
}

export interface ProbeOptions {
  /** Per-request timeout in milliseconds (default 5000) */
  timeout?: number;
  /** Maximum concurrent probes (default 6) */
  concurrency?: number;
  /** Shared cache, so a URL is probed once per run */
  cache?: Map<string, ProbeResult | null>;
}

const DEFAULT_TIMEOUT = 5000;
const DEFAULT_CONCURRENCY = 6;

/** Content types we accept as a valid image response. */
const IMAGE_CONTENT_TYPE = /^image\//i;

/**
 * Issue a single HEAD request.
 *
 * Falls back to a one-byte ranged GET, because a number of CDNs and WordPress
 * security plugins reject HEAD outright while serving GET normally. Returns
 * undefined for any non-2xx response or network failure — a failed probe is an
 * ordinary outcome, not an error.
 */
export async function probeUrl(
  url: string,
  options: ProbeOptions = {},
): Promise<ProbeResult | undefined> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;

  const attempt = async (method: 'HEAD' | 'GET'): Promise<ProbeResult | undefined> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(url, {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers: method === 'GET' ? { Range: 'bytes=0-0' } : undefined,
      });

      if (!response.ok && response.status !== 206) return undefined;

      const contentType = response.headers.get('content-type') ?? undefined;
      if (contentType && !IMAGE_CONTENT_TYPE.test(contentType)) return undefined;

      // A ranged GET reports the slice length in Content-Length; the full size
      // is in Content-Range, so prefer that when present.
      let bytes: number | undefined;
      const range = response.headers.get('content-range');
      const rangeTotal = range ? /\/(\d+)$/.exec(range)?.[1] : undefined;
      const length = response.headers.get('content-length');

      if (rangeTotal) bytes = parseInt(rangeTotal, 10);
      else if (length && method === 'HEAD') bytes = parseInt(length, 10);

      // Release the body so the socket is not held open.
      if (method === 'GET') await response.arrayBuffer().catch(() => undefined);

      return { url: response.url || url, bytes, contentType };
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };

  const head = await attempt('HEAD');
  if (head) return head;
  return attempt('GET');
}

/**
 * Probe with a shared cache so repeated references cost one request.
 */
export async function probeUrlCached(
  url: string,
  options: ProbeOptions = {},
): Promise<ProbeResult | undefined> {
  const cache = options.cache;
  if (!cache) return probeUrl(url, options);

  if (cache.has(url)) return cache.get(url) ?? undefined;

  const result = await probeUrl(url, options);
  cache.set(url, result ?? null);
  return result;
}

/**
 * Look for the original behind a derivative URL.
 *
 * Returns undefined when the URL carries no derivative markers, when the guess
 * cannot be formed, or when the guessed URL does not resolve.
 */
export async function probeOriginal(
  url: string,
  options: ProbeOptions = {},
): Promise<ProbeResult | undefined> {
  const guess = probableOriginalUrl(url);
  if (!guess || guess === url) return undefined;
  return probeUrlCached(guess, options);
}

/**
 * Probe many URLs with bounded concurrency.
 *
 * Returns a map from input URL to the discovered original, omitting misses.
 * Probing is the one place this phase adds network cost — on a 500-image site
 * an unbounded fan-out would be indistinguishable from a flood.
 */
export async function probeOriginals(
  urls: string[],
  options: ProbeOptions = {},
): Promise<Map<string, ProbeResult>> {
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const cache = options.cache ?? new Map<string, ProbeResult | null>();
  const found = new Map<string, ProbeResult>();

  const queue = [...new Set(urls)];
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < queue.length) {
      const url = queue[cursor++];
      const result = await probeOriginal(url, { ...options, cache });
      if (result) found.set(url, result);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()),
  );

  return found;
}

/**
 * Whether a group needs probing under the given mode.
 *
 * Under `auto` a group is skipped when a non-derivative candidate is already
 * present, since the original is in hand and a probe would only confirm it.
 */
export function shouldProbe(
  mode: ProbeMode,
  bestUrlIsDerivative: boolean,
): boolean {
  if (mode === 'never') return false;
  if (mode === 'always') return true;
  return bestUrlIsDerivative;
}
