/**
 * Asset pipeline — turns discovered URLs into a deduplicated, best-quality
 * asset set on disk.
 *
 *   candidates ──▶ group by identity ──▶ rank ──▶ probe for original
 *                                                      │
 *              manifest ◀── store (hash-dedupe) ◀── download
 *
 * Runs once per project after crawling, rather than per page, so that variants
 * seen on different pages compete against each other before anything is
 * downloaded. That ordering is what collapses 370 files into 118 assets.
 */

import type {
  AssetCandidate,
  AssetManifest,
  ImageInfo,
  PageData,
  RejectedVariant,
} from '../types';
import {
  groupCandidates,
  isDerivativeUrl,
  mergeAltText,
  mergeReferences,
  rankCandidates,
} from './canonicalize';
import { inferDimensionsFromUrl } from './discovery';
import { AssetStore } from './store';
import { probeOriginal, shouldProbe, type ProbeMode, type ProbeResult } from './probe';

export interface PipelineOptions {
  /** How hard to look for originals the page never linked (default 'auto') */
  probeMode?: ProbeMode;
  /** Concurrent downloads (default 5) */
  concurrency?: number;
  /** Per-request timeout in ms (default 15000) */
  timeout?: number;
  /** Skip any asset larger than this (default 50MB) */
  maxSize?: number;
  /** Called as work completes, for progress reporting */
  onProgress?: (completed: number, total: number, message: string) => void;
}

export interface PipelineResult {
  manifest: AssetManifest;
  /** Assets that failed to download, with the reason */
  failures: { url: string; error: string }[];
}

const DEFAULT_CONCURRENCY = 5;
const DEFAULT_TIMEOUT = 15000;
const DEFAULT_MAX_SIZE = 50 * 1024 * 1024;

/** Content types worth keeping. Anything else is a beacon or an error page. */
const STORABLE_CONTENT_TYPE = /^(image|font|video|audio)\/|^application\/(pdf|font)/i;

/**
 * Hosts that serve tracking pixels rather than content.
 *
 * Filtered before any request is made, since these URLs are shaped like image
 * requests and would otherwise consume a download slot each.
 */
const TRACKER_HOSTS = [
  'bat.bing.com',
  'google-analytics.com',
  'googletagmanager.com',
  'facebook.com/tr',
  'connect.facebook.net',
  'doubleclick.net',
  'hotjar.com',
  'clarity.ms',
  'linkedin.com/px',
  'pixel.',
];

/**
 * Whether a URL is worth attempting at all.
 */
function isWorthFetching(url: string): boolean {
  if (!url || url.startsWith('data:')) return false;
  const lower = url.toLowerCase();
  return !TRACKER_HOSTS.some((host) => lower.includes(host));
}

/**
 * Flatten crawled pages into the candidate list the pipeline consumes.
 *
 * Every srcset variant becomes its own candidate so the ranker can compare them
 * directly; losers are recorded as rejected variants rather than discarded, so
 * the manifest shows what was passed over.
 */
export function candidatesFromPages(pages: PageData[]): AssetCandidate[] {
  const candidates: AssetCandidate[] = [];

  for (const page of pages) {
    for (const image of page.images) {
      candidates.push(...candidatesFromImage(image, page.url));
    }
  }

  return candidates;
}

/**
 * Expand one discovered image into every variant it advertised.
 */
function candidatesFromImage(image: ImageInfo, pageUrl: string): AssetCandidate[] {
  const results: AssetCandidate[] = [];
  const seen = new Set<string>();

  const push = (url: string, width?: number, height?: number): void => {
    if (!url || url.startsWith('data:') || seen.has(url)) return;
    seen.add(url);

    const inferred = inferDimensionsFromUrl(url);
    results.push({
      url,
      source: 'dom',
      width: width ?? inferred.width,
      height: height ?? inferred.height,
      alt: image.alt,
      referencedBy: [pageUrl],
    });
  };

  push(image.src, image.width, image.height);
  for (const candidate of image.candidates ?? []) {
    push(candidate.url, candidate.width);
  }
  if (image.renderedSrc) push(image.renderedSrc);

  return results;
}

/**
 * Fetch a URL into memory.
 *
 * Bytes are needed in full before writing, because the content hash is what
 * decides whether this asset is already held. Size is checked from the header
 * first, then enforced during the read for servers that omit Content-Length.
 */
async function downloadBuffer(
  url: string,
  timeout: number,
  maxSize: number,
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, { redirect: 'follow', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    // Analytics beacons are indistinguishable from images by URL alone — a
    // real run hit `bat.bing.com/action/0?...`, which has no extension and
    // returns an empty 200. Content-Type is the reliable discriminator.
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !STORABLE_CONTENT_TYPE.test(contentType)) {
      throw new Error(`Not an asset: ${contentType.split(';')[0]}`);
    }

    const declared = response.headers.get('content-length');
    if (declared && parseInt(declared, 10) > maxSize) {
      throw new Error(`Too large: ${declared} bytes (max ${maxSize})`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxSize) {
      throw new Error(`Too large: ${buffer.length} bytes (max ${maxSize})`);
    }
    if (buffer.length === 0) throw new Error('Empty response');

    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One group's resolved plan: which URL to fetch, and what it beat.
 */
interface ResolvedGroup {
  /**
   * URLs to try in order, best first.
   *
   * A ranked winner can 404 — sites reference originals that were deleted while
   * their derivatives survive. Without a fallback chain the asset is lost
   * entirely, which is worse than storing a smaller copy.
   */
  attempts: string[];
  alt: string;
  referencedBy: string[];
  variants: RejectedVariant[];
  /** URL a probe recovered, when one did */
  probedUrl?: string;
}

/**
 * Decide, for one group of candidates, which single URL to store.
 *
 * Probing happens here rather than during download so that a recovered original
 * displaces the page's best offer before any bytes move.
 */
async function resolveGroup(
  candidates: AssetCandidate[],
  probeMode: ProbeMode,
  probeCache: Map<string, ProbeResult | null>,
  timeout: number,
): Promise<ResolvedGroup> {
  const ranked = rankCandidates(candidates).filter((candidate) =>
    isWorthFetching(candidate.url),
  );

  const attempts: string[] = [];
  let probedUrl: string | undefined;

  if (ranked.length > 0 && shouldProbe(probeMode, isDerivativeUrl(ranked[0].url))) {
    const probed = await probeOriginal(ranked[0].url, { cache: probeCache, timeout });
    if (probed) {
      probedUrl = probed.url;
      attempts.push(probed.url);
    }
  }

  for (const candidate of ranked) {
    if (!attempts.includes(candidate.url)) attempts.push(candidate.url);
  }

  const variants: RejectedVariant[] = ranked.map((candidate) => ({
    url: candidate.url,
    width: candidate.width,
    height: candidate.height,
  }));

  return {
    attempts,
    alt: mergeAltText(candidates),
    referencedBy: mergeReferences(candidates),
    variants,
    probedUrl,
  };
}

/**
 * Run the full pipeline over a candidate set.
 */
export async function gatherAssets(
  candidates: AssetCandidate[],
  store: AssetStore,
  options: PipelineOptions = {},
): Promise<PipelineResult> {
  const probeMode = options.probeMode ?? 'auto';
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  const maxSize = options.maxSize ?? DEFAULT_MAX_SIZE;
  const report = options.onProgress;

  const groups = Array.from(groupCandidates(candidates).values());
  const probeCache = new Map<string, ProbeResult | null>();
  const failures: { url: string; error: string }[] = [];

  let completed = 0;
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < groups.length) {
      const group = groups[cursor++];

      const resolved = await resolveGroup(group, probeMode, probeCache, timeout).catch(
        () => undefined,
      );

      completed++;

      if (!resolved || resolved.attempts.length === 0) {
        report?.(completed, groups.length, 'Skipped: no fetchable candidate');
        continue;
      }

      // Walk the ranked chain until something downloads. Falling back to a
      // smaller variant beats losing the asset.
      let stored = false;
      let lastError = 'Unknown error';

      for (const url of resolved.attempts) {
        try {
          const buffer = await downloadBuffer(url, timeout, maxSize);

          store.add(buffer, {
            url,
            source: 'dom',
            alt: resolved.alt,
            referencedBy: resolved.referencedBy,
            variants: resolved.variants.filter((variant) => variant.url !== url),
          });

          if (url === resolved.probedUrl) store.noteOriginalRecovered();

          const name = url.split('/').pop();
          const note = url === resolved.probedUrl ? ' (original recovered)' : '';
          const fellBack = url !== resolved.attempts[0] ? ' (fell back)' : '';
          report?.(completed, groups.length, `${name}${note}${fellBack}`);

          stored = true;
          break;
        } catch (error) {
          lastError = error instanceof Error ? error.message : 'Unknown error';
        }
      }

      if (!stored) {
        const url = resolved.attempts[0];
        failures.push({ url, error: lastError });
        report?.(completed, groups.length, `Failed: ${url.split('/').pop()} — ${lastError}`);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, groups.length) }, () => worker()),
  );

  return { manifest: store.toManifest(), failures };
}
