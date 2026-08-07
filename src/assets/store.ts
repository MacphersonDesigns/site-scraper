/**
 * Content-addressed asset storage.
 *
 * The previous layout wrote a fresh copy of every image under each page that
 * referenced it: 370 files on disk for 118 distinct images, and a 51 MB archive
 * carrying lower-quality material than a 17 MB one from the other tool.
 *
 * Assets are now stored once, flat, keyed by the SHA-256 of their bytes, with a
 * manifest recording which pages referenced each one.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type {
  AssetManifest,
  AssetSource,
  RejectedVariant,
  StoredAsset,
} from '../types';
import { detectMimeType, readDimensions } from './dimensions';
import { normalizeFilename } from './canonicalize';

/** Where each kind of asset is filed. */
const SUBDIRECTORIES: Record<string, string> = {
  'image/svg+xml': 'svg',
  'application/pdf': 'documents',
};

/** MIME prefixes mapped to a directory when no exact match applies. */
const PREFIX_SUBDIRECTORIES: [string, string][] = [
  ['image/', 'images'],
  ['font/', 'fonts'],
  ['video/', 'video'],
  ['audio/', 'audio'],
];

export interface AddAssetOptions {
  /** URL the bytes came from */
  url: string;
  /** Which source supplied them */
  source: AssetSource;
  /** Alt text, where the source carried one */
  alt?: string;
  /** Pages referencing this asset */
  referencedBy?: string[];
  /** Variants discovered but not stored */
  variants?: RejectedVariant[];
  /** True only when the bytes are a verified untouched upload */
  isTrueOriginal?: boolean;
}

/**
 * Accumulates assets for one project, deduplicating by content hash.
 */
export class AssetStore {
  private readonly assets = new Map<string, StoredAsset>();
  private readonly usedPaths = new Set<string>();
  private readonly sources = new Set<AssetSource>();
  private duplicatesCollapsed = 0;
  private originalsRecovered = 0;

  constructor(
    private readonly rootDir: string,
    private readonly project: string,
    private readonly baseUrl: string,
  ) {}

  /**
   * Store a buffer, or merge it into an existing entry when the content is
   * already held.
   *
   * Returns the stored record either way, so callers can reference it without
   * caring whether a write occurred.
   */
  add(buffer: Buffer, options: AddAssetOptions): StoredAsset {
    const id = `sha256:${crypto.createHash('sha256').update(buffer).digest('hex')}`;
    const existing = this.assets.get(id);

    if (existing) {
      // Same bytes reached from another URL or page — merge, do not rewrite.
      this.duplicatesCollapsed++;
      this.mergeInto(existing, options);
      return existing;
    }

    const mime = detectMimeType(buffer, options.url);
    const dimensions = readDimensions(buffer);
    const canonicalName = this.canonicalNameFor(options.url, mime);
    const relativePath = this.allocatePath(canonicalName, mime);

    const absolutePath = path.join(this.rootDir, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, buffer);

    const record: StoredAsset = {
      id,
      path: relativePath,
      canonicalName,
      mime,
      bytes: buffer.length,
      width: dimensions?.width,
      height: dimensions?.height,
      source: options.source,
      originalUrl: options.url,
      isTrueOriginal: options.isTrueOriginal ?? false,
      variants: options.variants ?? [],
      alt: options.alt ?? '',
      referencedBy: [...new Set(options.referencedBy ?? [])],
    };

    this.assets.set(id, record);
    this.sources.add(options.source);
    return record;
  }

  /**
   * Record that a probe recovered an original the page never linked.
   * Reported in the manifest so the benefit of probing is measurable.
   */
  noteOriginalRecovered(): void {
    this.originalsRecovered++;
  }

  /** Every stored asset. */
  all(): StoredAsset[] {
    return Array.from(this.assets.values());
  }

  /** Whether these exact bytes are already stored. */
  has(buffer: Buffer): boolean {
    const id = `sha256:${crypto.createHash('sha256').update(buffer).digest('hex')}`;
    return this.assets.has(id);
  }

  /**
   * Build the manifest describing this run.
   */
  toManifest(): AssetManifest {
    const assets = this.all().sort((a, b) => a.path.localeCompare(b.path));

    return {
      project: this.project,
      baseUrl: this.baseUrl,
      generatedAt: new Date().toISOString(),
      sources: Array.from(this.sources),
      stats: {
        totalAssets: assets.length,
        totalBytes: assets.reduce((sum, asset) => sum + asset.bytes, 0),
        duplicatesCollapsed: this.duplicatesCollapsed,
        originalsRecovered: this.originalsRecovered,
      },
      assets,
    };
  }

  /**
   * Write `manifest.json` into the project directory and return its path.
   */
  writeManifest(): string {
    const manifestPath = path.join(this.rootDir, 'manifest.json');
    fs.mkdirSync(this.rootDir, { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(this.toManifest(), null, 2));
    return manifestPath;
  }

  /**
   * Fold a repeat encounter into the record already held.
   */
  private mergeInto(record: StoredAsset, options: AddAssetOptions): void {
    for (const page of options.referencedBy ?? []) {
      if (!record.referencedBy.includes(page)) record.referencedBy.push(page);
    }

    for (const variant of options.variants ?? []) {
      if (!record.variants.some((existing) => existing.url === variant.url)) {
        record.variants.push(variant);
      }
    }

    // A different URL yielding identical bytes is itself a rejected variant.
    if (
      options.url !== record.originalUrl &&
      !record.variants.some((variant) => variant.url === options.url)
    ) {
      record.variants.push({ url: options.url });
    }

    const incomingAlt = options.alt?.trim() ?? '';
    if (incomingAlt.length > record.alt.length) record.alt = incomingAlt;

    if (options.isTrueOriginal) record.isTrueOriginal = true;
  }

  /**
   * Filename for an asset, with derivative markers removed.
   */
  private canonicalNameFor(url: string, mime: string): string {
    let filename: string;
    try {
      filename = new URL(url).pathname.split('/').pop() ?? '';
    } catch {
      filename = url.split('/').pop() ?? '';
    }

    filename = filename.split('?')[0].split('#')[0];
    filename = normalizeFilename(filename);
    filename = filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    filename = filename.replace(/^[\s.]+|[\s.]+$/g, '');

    if (!filename) {
      const extension = mime.split('/')[1]?.replace('+xml', '') ?? 'bin';
      filename = `asset.${extension}`;
    }

    if (filename.length > 180) {
      const extension = path.extname(filename);
      filename = filename.substring(0, 180 - extension.length) + extension;
    }

    return filename;
  }

  /**
   * Reserve a unique relative path.
   *
   * Two assets can share a canonical name while holding different content —
   * `Bonnie-Hughes-1.webp` may be a genuinely separate upload from
   * `Bonnie-Hughes.webp`. Content hashing keeps them apart; this keeps their
   * filenames apart too.
   */
  private allocatePath(canonicalName: string, mime: string): string {
    const subdirectory =
      SUBDIRECTORIES[mime] ??
      PREFIX_SUBDIRECTORIES.find(([prefix]) => mime.startsWith(prefix))?.[1] ??
      'other';

    let candidate = path.posix.join('assets', subdirectory, canonicalName);
    if (!this.usedPaths.has(candidate)) {
      this.usedPaths.add(candidate);
      return candidate;
    }

    const extension = path.extname(canonicalName);
    const base = path.basename(canonicalName, extension);

    for (let counter = 2; ; counter++) {
      candidate = path.posix.join('assets', subdirectory, `${base}-${counter}${extension}`);
      if (!this.usedPaths.has(candidate)) {
        this.usedPaths.add(candidate);
        return candidate;
      }
    }
  }
}
