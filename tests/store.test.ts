import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AssetStore } from '../src/assets/store';
import { detectMimeType, readDimensions } from '../src/assets/dimensions';

/**
 * Minimal valid files, built by hand so the tests exercise real header parsing
 * rather than mocks.
 */
function makePng(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function makeGif(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(10);
  buffer.write('GIF89a', 0, 'ascii');
  buffer.writeUInt16LE(width, 6);
  buffer.writeUInt16LE(height, 8);
  return buffer;
}

function makeJpeg(width: number, height: number): Buffer {
  // SOI, then a SOF0 segment carrying the dimensions.
  const buffer = Buffer.alloc(20, 0);
  buffer[0] = 0xff;
  buffer[1] = 0xd8;
  buffer[2] = 0xff;
  buffer[3] = 0xc0;
  buffer.writeUInt16BE(11, 4); // segment length
  buffer[6] = 8; // precision
  buffer.writeUInt16BE(height, 7);
  buffer.writeUInt16BE(width, 9);
  return buffer;
}

describe('readDimensions', () => {
  it('reads PNG dimensions', () => {
    expect(readDimensions(makePng(1024, 683))).toEqual({ width: 1024, height: 683 });
  });

  it('reads GIF dimensions', () => {
    expect(readDimensions(makeGif(300, 200))).toEqual({ width: 300, height: 200 });
  });

  it('reads JPEG dimensions by scanning to the SOF marker', () => {
    expect(readDimensions(makeJpeg(2560, 1707))).toEqual({ width: 2560, height: 1707 });
  });

  it('reads SVG dimensions from explicit attributes', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"></svg>');
    expect(readDimensions(svg)).toEqual({ width: 120, height: 40 });
  });

  it('falls back to the SVG viewBox', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 50"></svg>');
    expect(readDimensions(svg)).toEqual({ width: 200, height: 50 });
  });

  it('returns undefined for unrecognised bytes', () => {
    expect(readDimensions(Buffer.alloc(64, 0x42))).toBeUndefined();
  });

  it('returns undefined for a truncated buffer', () => {
    expect(readDimensions(Buffer.from([0x89, 0x50]))).toBeUndefined();
  });
});

describe('detectMimeType', () => {
  it('identifies PNG from magic bytes, ignoring a misleading extension', () => {
    expect(detectMimeType(makePng(10, 10), 'https://x.test/photo.jpg')).toBe('image/png');
  });

  it('identifies JPEG from magic bytes', () => {
    expect(detectMimeType(makeJpeg(10, 10))).toBe('image/jpeg');
  });

  it('falls back to the URL extension when bytes are unrecognised', () => {
    expect(detectMimeType(Buffer.alloc(32), 'https://x.test/font.woff2')).toBe('font/woff2');
  });

  it('returns a generic type when nothing identifies the content', () => {
    expect(detectMimeType(Buffer.alloc(32), 'https://x.test/mystery')).toBe(
      'application/octet-stream',
    );
  });
});

describe('AssetStore', () => {
  let root: string;
  let store: AssetStore;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-store-'));
    store = new AssetStore(root, 'test-project', 'https://x.test');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes an asset and records its dimensions', () => {
    const record = store.add(makePng(1024, 683), {
      url: 'https://x.test/wp-content/uploads/2024/01/entrance-1024x683.png',
      source: 'dom',
      alt: 'Entrance',
      referencedBy: ['/about'],
    });

    expect(record.width).toBe(1024);
    expect(record.height).toBe(683);
    expect(record.mime).toBe('image/png');
    expect(record.canonicalName).toBe('entrance.png');
    expect(record.path).toBe('assets/images/entrance.png');
    expect(fs.existsSync(path.join(root, record.path))).toBe(true);
  });

  it('collapses identical content reached from different URLs', () => {
    const bytes = makePng(800, 600);
    const first = store.add(bytes, {
      url: 'https://x.test/uploads/2024/01/a.png',
      source: 'dom',
      referencedBy: ['/home'],
    });
    const second = store.add(bytes, {
      url: 'https://x.test/uploads/elementor/thumbs/a-abc123.png',
      source: 'dom',
      referencedBy: ['/about'],
    });

    expect(second.id).toBe(first.id);
    expect(store.all()).toHaveLength(1);
    expect(store.toManifest().stats.duplicatesCollapsed).toBe(1);
  });

  it('merges page references across encounters', () => {
    const bytes = makePng(400, 400);
    store.add(bytes, { url: 'https://x.test/a.png', source: 'dom', referencedBy: ['/home'] });
    store.add(bytes, { url: 'https://x.test/a.png', source: 'dom', referencedBy: ['/about'] });

    expect(store.all()[0].referencedBy.sort()).toEqual(['/about', '/home']);
  });

  it('records an alternate URL for the same bytes as a rejected variant', () => {
    const bytes = makePng(400, 400);
    store.add(bytes, { url: 'https://x.test/a.png', source: 'dom' });
    store.add(bytes, { url: 'https://x.test/a-150x150.png', source: 'dom' });

    expect(store.all()[0].variants.map((v) => v.url)).toContain('https://x.test/a-150x150.png');
  });

  it('keeps the most descriptive alt text', () => {
    const bytes = makePng(400, 400);
    store.add(bytes, { url: 'https://x.test/a.png', source: 'network' });
    store.add(bytes, { url: 'https://x.test/a.png', source: 'dom', alt: 'A detailed description' });

    expect(store.all()[0].alt).toBe('A detailed description');
  });

  it('keeps distinct content that shares a canonical name', () => {
    // Bonnie-Hughes.webp vs Bonnie-Hughes-1.webp may be separate uploads;
    // different bytes must never share a file on disk.
    store.add(makePng(100, 100), { url: 'https://x.test/uploads/2024/01/a.png', source: 'dom' });
    store.add(makePng(200, 200), { url: 'https://x.test/uploads/2024/02/a.png', source: 'dom' });

    const paths = store.all().map((a) => a.path);
    expect(new Set(paths).size).toBe(2);
    expect(paths).toContain('assets/images/a.png');
    expect(paths).toContain('assets/images/a-2.png');
  });

  it('files assets into type-specific directories', () => {
    store.add(makePng(10, 10), { url: 'https://x.test/a.png', source: 'dom' });
    store.add(Buffer.from('<svg width="10" height="10"></svg>'), {
      url: 'https://x.test/logo.svg',
      source: 'dom',
    });
    store.add(Buffer.from('%PDF-1.4 body'), { url: 'https://x.test/doc.pdf', source: 'rest' });

    const paths = store.all().map((a) => a.path).sort();
    expect(paths).toEqual([
      'assets/documents/doc.pdf',
      'assets/images/a.png',
      'assets/svg/logo.svg',
    ]);
  });

  it('strips derivative markers from the stored filename', () => {
    const record = store.add(makePng(2560, 1707), {
      url: 'https://x.test/uploads/2024/01/DSC05214-scaled.png',
      source: 'rest',
    });
    expect(record.canonicalName).toBe('DSC05214.png');
  });

  it('promotes isTrueOriginal when a later source confirms it', () => {
    const bytes = makePng(400, 400);
    store.add(bytes, { url: 'https://x.test/a.png', source: 'rest' });
    store.add(bytes, { url: 'https://x.test/a.png', source: 'plugin', isTrueOriginal: true });

    expect(store.all()[0].isTrueOriginal).toBe(true);
  });

  it('writes a manifest matching the documented schema', () => {
    store.add(makePng(1024, 683), {
      url: 'https://x.test/uploads/2024/01/entrance.png',
      source: 'rest',
      alt: 'Entrance',
      referencedBy: ['/about'],
      variants: [{ url: 'https://x.test/uploads/2024/01/entrance-150x150.png', width: 150 }],
    });
    store.noteOriginalRecovered();

    const manifestPath = store.writeManifest();
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    expect(manifest.project).toBe('test-project');
    expect(manifest.baseUrl).toBe('https://x.test');
    expect(manifest.sources).toEqual(['rest']);
    expect(manifest.stats.totalAssets).toBe(1);
    expect(manifest.stats.originalsRecovered).toBe(1);
    expect(manifest.assets[0]).toMatchObject({
      canonicalName: 'entrance.png',
      mime: 'image/png',
      width: 1024,
      height: 683,
      source: 'rest',
      alt: 'Entrance',
      referencedBy: ['/about'],
    });
    expect(manifest.assets[0].id).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(manifest.assets[0].variants).toHaveLength(1);
  });

  it('reports whether content is already held', () => {
    const bytes = makePng(50, 50);
    expect(store.has(bytes)).toBe(false);
    store.add(bytes, { url: 'https://x.test/a.png', source: 'dom' });
    expect(store.has(bytes)).toBe(true);
  });
});
