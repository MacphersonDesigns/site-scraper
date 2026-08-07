import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { candidatesFromPages, gatherAssets } from '../src/assets/pipeline';
import { AssetStore } from '../src/assets/store';
import type { PageData } from '../src/types';

function makePng(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function page(url: string, images: PageData['images']): PageData {
  return {
    url,
    title: '',
    textContent: '',
    headings: [],
    links: [],
    images,
    structure: [],
    technologies: [],
    statusCode: 200,
    loadTime: 0,
    scrapedAt: new Date().toISOString(),
  };
}

/**
 * Stub fetch with a routing table. Any URL not listed responds 404.
 */
function stubFetch(routes: Record<string, Buffer | number>): void {
  vi.stubGlobal('fetch', async (input: string | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const route = routes[url];

    if (route === undefined || typeof route === 'number') {
      return {
        ok: false,
        status: typeof route === 'number' ? route : 404,
        url,
        headers: new Headers(),
        arrayBuffer: async () => new ArrayBuffer(0),
      } as unknown as Response;
    }

    return {
      ok: true,
      status: 200,
      url,
      headers: new Headers({
        'content-type': 'image/png',
        'content-length': String(route.length),
      }),
      arrayBuffer: async () => route.buffer.slice(route.byteOffset, route.byteOffset + route.length),
    } as unknown as Response;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('candidatesFromPages', () => {
  it('expands every srcset variant into its own candidate', () => {
    const candidates = candidatesFromPages([
      page('https://x.test/about', [
        {
          src: 'https://x.test/uploads/2024/01/a-1024x683.jpg',
          alt: 'Photo',
          candidates: [
            { url: 'https://x.test/uploads/2024/01/a-150x150.jpg', width: 150 },
            { url: 'https://x.test/uploads/2024/01/a-1024x683.jpg', width: 1024 },
          ],
        },
      ]),
    ]);

    expect(candidates).toHaveLength(2);
    expect(candidates.every((c) => c.referencedBy?.includes('https://x.test/about'))).toBe(true);
  });

  it('infers dimensions from the URL when none were supplied', () => {
    const [candidate] = candidatesFromPages([
      page('https://x.test/', [{ src: 'https://x.test/a-800x600.jpg', alt: '' }]),
    ]);
    expect(candidate.width).toBe(800);
    expect(candidate.height).toBe(600);
  });

  it('skips data URLs', () => {
    const candidates = candidatesFromPages([
      page('https://x.test/', [{ src: 'data:image/png;base64,AAAA', alt: '' }]),
    ]);
    expect(candidates).toHaveLength(0);
  });

  it('carries page references from every page that used the asset', () => {
    const candidates = candidatesFromPages([
      page('https://x.test/a', [{ src: 'https://x.test/shared.jpg', alt: '' }]),
      page('https://x.test/b', [{ src: 'https://x.test/shared.jpg', alt: '' }]),
    ]);
    expect(candidates).toHaveLength(2);
    expect(candidates.map((c) => c.referencedBy?.[0])).toEqual([
      'https://x.test/a',
      'https://x.test/b',
    ]);
  });
});

describe('gatherAssets', () => {
  const withStore = async (
    fn: (store: AssetStore, root: string) => Promise<void>,
  ): Promise<void> => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-'));
    try {
      await fn(new AssetStore(root, 'test', 'https://x.test'), root);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };

  it('stores the highest-ranked candidate', async () => {
    const big = makePng(1024, 683);
    stubFetch({
      'https://x.test/uploads/2024/01/a-1024x683.jpg': big,
      'https://x.test/uploads/2024/01/a-150x150.jpg': makePng(150, 150),
    });

    await withStore(async (store) => {
      const { manifest } = await gatherAssets(
        candidatesFromPages([
          page('https://x.test/', [
            {
              src: 'https://x.test/uploads/2024/01/a-150x150.jpg',
              alt: 'Photo',
              candidates: [
                { url: 'https://x.test/uploads/2024/01/a-150x150.jpg', width: 150 },
                { url: 'https://x.test/uploads/2024/01/a-1024x683.jpg', width: 1024 },
              ],
            },
          ]),
        ]),
        store,
        { probeMode: 'never' },
      );

      expect(manifest.assets).toHaveLength(1);
      expect(manifest.assets[0].width).toBe(1024);
    });
  });

  it('falls back to a smaller variant when the best URL 404s', async () => {
    // Sites reference originals that were deleted while derivatives survive.
    // Losing the asset entirely would be worse than storing the smaller copy.
    stubFetch({
      'https://x.test/uploads/2024/01/a-150x150.jpg': makePng(150, 150),
      'https://x.test/uploads/2024/01/a-1024x683.jpg': 404,
    });

    await withStore(async (store) => {
      const { manifest, failures } = await gatherAssets(
        candidatesFromPages([
          page('https://x.test/', [
            {
              src: 'https://x.test/uploads/2024/01/a-150x150.jpg',
              alt: '',
              candidates: [
                { url: 'https://x.test/uploads/2024/01/a-150x150.jpg', width: 150 },
                { url: 'https://x.test/uploads/2024/01/a-1024x683.jpg', width: 1024 },
              ],
            },
          ]),
        ]),
        store,
        { probeMode: 'never' },
      );

      expect(failures).toHaveLength(0);
      expect(manifest.assets).toHaveLength(1);
      expect(manifest.assets[0].width).toBe(150);
    });
  });

  it('reports a failure only when every candidate fails', async () => {
    stubFetch({});

    await withStore(async (store) => {
      const { manifest, failures } = await gatherAssets(
        candidatesFromPages([
          page('https://x.test/', [{ src: 'https://x.test/gone.jpg', alt: '' }]),
        ]),
        store,
        { probeMode: 'never' },
      );

      expect(manifest.assets).toHaveLength(0);
      expect(failures).toHaveLength(1);
      expect(failures[0].error).toContain('404');
    });
  });

  it('rejects a tracking beacon before requesting it', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await withStore(async (store) => {
      const { manifest } = await gatherAssets(
        candidatesFromPages([
          page('https://x.test/', [
            { src: 'https://bat.bing.com/action/0?ti=123&evt=pageLoad', alt: '' },
          ]),
        ]),
        store,
        { probeMode: 'never' },
      );

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(manifest.assets).toHaveLength(0);
    });
  });

  it('rejects a non-asset content type', async () => {
    vi.stubGlobal('fetch', async (input: string) => ({
      ok: true,
      status: 200,
      url: input,
      headers: new Headers({ 'content-type': 'text/html' }),
      arrayBuffer: async () => new ArrayBuffer(1024),
    }) as unknown as Response);

    await withStore(async (store) => {
      const { manifest, failures } = await gatherAssets(
        candidatesFromPages([
          page('https://x.test/', [{ src: 'https://x.test/not-an-image', alt: '' }]),
        ]),
        store,
        { probeMode: 'never' },
      );

      expect(manifest.assets).toHaveLength(0);
      expect(failures[0].error).toContain('Not an asset');
    });
  });

  it('collapses the same asset referenced from several pages', async () => {
    stubFetch({ 'https://x.test/shared.jpg': makePng(400, 300) });

    await withStore(async (store) => {
      const { manifest } = await gatherAssets(
        candidatesFromPages([
          page('https://x.test/a', [{ src: 'https://x.test/shared.jpg', alt: 'Shared' }]),
          page('https://x.test/b', [{ src: 'https://x.test/shared.jpg', alt: '' }]),
        ]),
        store,
        { probeMode: 'never' },
      );

      expect(manifest.assets).toHaveLength(1);
      expect(manifest.assets[0].referencedBy.sort()).toEqual([
        'https://x.test/a',
        'https://x.test/b',
      ]);
      expect(manifest.assets[0].alt).toBe('Shared');
    });
  });

  it('records rejected variants for provenance', async () => {
    stubFetch({
      'https://x.test/uploads/2024/01/a-1024x683.jpg': makePng(1024, 683),
      'https://x.test/uploads/2024/01/a-150x150.jpg': makePng(150, 150),
    });

    await withStore(async (store) => {
      const { manifest } = await gatherAssets(
        candidatesFromPages([
          page('https://x.test/', [
            {
              src: 'https://x.test/uploads/2024/01/a-1024x683.jpg',
              alt: '',
              candidates: [
                { url: 'https://x.test/uploads/2024/01/a-150x150.jpg', width: 150 },
                { url: 'https://x.test/uploads/2024/01/a-1024x683.jpg', width: 1024 },
              ],
            },
          ]),
        ]),
        store,
        { probeMode: 'never' },
      );

      expect(manifest.assets[0].variants.map((v) => v.url)).toContain(
        'https://x.test/uploads/2024/01/a-150x150.jpg',
      );
    });
  });
});
