import { describe, expect, it } from 'vitest';
import {
  buildImageInfo,
  candidateScore,
  consolidateImages,
  dedupeKey,
  extractCssUrls,
  inferDimensionsFromUrl,
  looksLikeImage,
  parseSrcset,
  selectBestCandidate,
  stripDimensionSuffix,
} from '../src/assets/discovery';
import type { RawImageRecord } from '../src/types';

describe('parseSrcset', () => {
  it('parses width descriptors', () => {
    expect(parseSrcset('a.jpg 300w, b.jpg 1024w')).toEqual([
      { url: 'a.jpg', width: 300 },
      { url: 'b.jpg', width: 1024 },
    ]);
  });

  it('parses density descriptors', () => {
    expect(parseSrcset('a.png 1x, b.png 2x')).toEqual([
      { url: 'a.png', density: 1 },
      { url: 'b.png', density: 2 },
    ]);
  });

  it('handles a candidate with no descriptor', () => {
    expect(parseSrcset('only.jpg')).toEqual([{ url: 'only.jpg' }]);
  });

  it('handles irregular whitespace and newlines', () => {
    const result = parseSrcset('\n  a.jpg   300w ,\n  b.jpg  600w\n');
    expect(result).toEqual([
      { url: 'a.jpg', width: 300 },
      { url: 'b.jpg', width: 600 },
    ]);
  });

  it('splits on a comma directly after a descriptor', () => {
    // Common in minified markup — no space after the comma.
    expect(parseSrcset('a.jpg 300w,b.jpg 600w')).toEqual([
      { url: 'a.jpg', width: 300 },
      { url: 'b.jpg', width: 600 },
    ]);
  });

  it('treats a URL terminated by a comma as descriptor-less', () => {
    expect(parseSrcset('a.jpg, b.jpg 600w')).toEqual([
      { url: 'a.jpg' },
      { url: 'b.jpg', width: 600 },
    ]);
  });

  it('keeps an unspaced comma inside the URL, matching browser behaviour', () => {
    // Per the HTML srcset algorithm the URL runs to the next whitespace, so
    // this is one candidate rather than two. Browsers resolve it the same way
    // (and fail to load it) — deviating would invent URLs the page never had.
    expect(parseSrcset('a.jpg,b.jpg 600w')).toEqual([
      { url: 'a.jpg,b.jpg', width: 600 },
    ]);
  });

  it('ignores malformed descriptors rather than dropping the candidate', () => {
    expect(parseSrcset('a.jpg banana')).toEqual([{ url: 'a.jpg' }]);
  });

  it('returns an empty list for empty input', () => {
    expect(parseSrcset('')).toEqual([]);
    expect(parseSrcset('   ')).toEqual([]);
  });

  it('parses a realistic WordPress srcset', () => {
    const srcset = [
      'https://x.test/entrance-150x150.jpg 150w',
      'https://x.test/entrance-300x200.jpg 300w',
      'https://x.test/entrance-1024x683.jpg 1024w',
    ].join(', ');

    const candidates = parseSrcset(srcset);
    expect(candidates).toHaveLength(3);
    expect(candidates[2]).toEqual({
      url: 'https://x.test/entrance-1024x683.jpg',
      width: 1024,
    });
  });
});

describe('inferDimensionsFromUrl', () => {
  it('reads a WordPress resize suffix', () => {
    expect(inferDimensionsFromUrl('https://x.test/entrance-1024x683.jpg')).toEqual({
      width: 1024,
      height: 683,
    });
  });

  it('reads a suffix ahead of a query string', () => {
    expect(inferDimensionsFromUrl('https://x.test/a-800x600.png?ver=2')).toEqual({
      width: 800,
      height: 600,
    });
  });

  it('returns nothing when there is no suffix', () => {
    expect(inferDimensionsFromUrl('https://x.test/entrance.jpg')).toEqual({});
  });

  it('does not match single-digit dimensions that are likely version fragments', () => {
    expect(inferDimensionsFromUrl('https://x.test/sprite-1x1.gif')).toEqual({});
  });
});

describe('stripDimensionSuffix', () => {
  it('yields the probable original URL', () => {
    expect(stripDimensionSuffix('https://x.test/entrance-1024x683.jpg')).toBe(
      'https://x.test/entrance.jpg',
    );
  });

  it('leaves an unsuffixed URL untouched', () => {
    expect(stripDimensionSuffix('https://x.test/entrance.jpg')).toBe(
      'https://x.test/entrance.jpg',
    );
  });
});

describe('candidateScore', () => {
  it('prefers an explicit width descriptor', () => {
    expect(candidateScore({ url: 'a-150x150.jpg', width: 1024 })).toBe(1024);
  });

  it('falls back to dimensions parsed from the URL', () => {
    expect(candidateScore({ url: 'https://x.test/a-1024x683.jpg' })).toBe(1024);
  });

  it('scales density against the rendered width', () => {
    expect(candidateScore({ url: 'a.jpg', density: 2 }, 400)).toBe(800);
  });

  it('returns zero when nothing is known', () => {
    expect(candidateScore({ url: 'https://x.test/mystery.jpg' })).toBe(0);
  });
});

describe('selectBestCandidate', () => {
  it('picks the widest candidate', () => {
    const best = selectBestCandidate([
      { url: 'small.jpg', width: 150 },
      { url: 'large.jpg', width: 1024 },
      { url: 'medium.jpg', width: 300 },
    ]);
    expect(best?.url).toBe('large.jpg');
  });

  it('skips data URLs', () => {
    const best = selectBestCandidate([
      { url: 'data:image/png;base64,AAAA', width: 9999 },
      { url: 'real.jpg', width: 100 },
    ]);
    expect(best?.url).toBe('real.jpg');
  });

  it('returns undefined when there is nothing usable', () => {
    expect(selectBestCandidate([])).toBeUndefined();
    expect(selectBestCandidate([{ url: 'data:image/gif;base64,AA' }])).toBeUndefined();
  });

  it('breaks ties toward the earlier candidate for stable output', () => {
    const best = selectBestCandidate([
      { url: 'first.jpg', width: 800 },
      { url: 'second.jpg', width: 800 },
    ]);
    expect(best?.url).toBe('first.jpg');
  });
});

describe('extractCssUrls', () => {
  it('extracts a quoted url', () => {
    expect(extractCssUrls('url("https://x.test/bg.jpg")')).toEqual([
      'https://x.test/bg.jpg',
    ]);
  });

  it('extracts an unquoted url', () => {
    expect(extractCssUrls('url(https://x.test/bg.jpg)')).toEqual([
      'https://x.test/bg.jpg',
    ]);
  });

  it('extracts multiple backgrounds', () => {
    expect(extractCssUrls('url(a.jpg), url(b.png)')).toEqual(['a.jpg', 'b.png']);
  });

  it('ignores none and gradients', () => {
    expect(extractCssUrls('none')).toEqual([]);
    expect(extractCssUrls('linear-gradient(red, blue)')).toEqual([]);
  });

  it('ignores data URIs', () => {
    expect(extractCssUrls('url(data:image/svg+xml;base64,AAAA)')).toEqual([]);
  });
});

describe('looksLikeImage', () => {
  it('accepts known image extensions', () => {
    expect(looksLikeImage('https://x.test/a.jpg')).toBe(true);
    expect(looksLikeImage('https://x.test/a.webp?v=2')).toBe(true);
  });

  it('rejects non-image extensions', () => {
    expect(looksLikeImage('https://x.test/app.js')).toBe(false);
    expect(looksLikeImage('https://x.test/style.css')).toBe(false);
  });

  it('accepts extension-less URLs, since CDNs routinely omit them', () => {
    expect(looksLikeImage('https://cdn.test/image/abc123')).toBe(true);
  });

  it('rejects data URLs', () => {
    expect(looksLikeImage('data:image/png;base64,AAAA')).toBe(false);
  });
});

describe('dedupeKey', () => {
  it('drops cache-busting parameters', () => {
    expect(dedupeKey('https://x.test/a.jpg?ver=1.2')).toBe('https://x.test/a.jpg');
  });

  it('drops the fragment', () => {
    expect(dedupeKey('https://x.test/a.jpg#frag')).toBe('https://x.test/a.jpg');
  });

  it('preserves meaningful query parameters', () => {
    expect(dedupeKey('https://x.test/a.jpg?size=large')).toContain('size=large');
  });

  it('preserves resize suffixes — collapsing variants is Phase 2 work', () => {
    expect(dedupeKey('https://x.test/a-150x150.jpg')).toContain('-150x150');
  });
});

describe('buildImageInfo', () => {
  it('selects the largest srcset candidate over the rendered src', () => {
    // The exact regression this phase exists to fix: the browser rendered a
    // 150x150 thumbnail while a 1024w candidate sat unused in the srcset.
    const record: RawImageRecord = {
      src: 'https://x.test/entrance-150x150.jpg',
      srcset: [
        'https://x.test/entrance-150x150.jpg 150w',
        'https://x.test/entrance-300x200.jpg 300w',
        'https://x.test/entrance-1024x683.jpg 1024w',
      ].join(', '),
      alt: 'Entrance',
      naturalWidth: 150,
      naturalHeight: 150,
      method: 'img',
    };

    const info = buildImageInfo(record);
    expect(info?.src).toBe('https://x.test/entrance-1024x683.jpg');
    expect(info?.width).toBe(1024);
    expect(info?.alt).toBe('Entrance');
    expect(info?.renderedSrc).toBe('https://x.test/entrance-150x150.jpg');
    expect(info?.candidates).toHaveLength(3);
  });

  it('omits renderedSrc when the rendered variant already won', () => {
    const info = buildImageInfo({
      src: 'https://x.test/full.jpg',
      alt: '',
      naturalWidth: 2000,
      naturalHeight: 1000,
      method: 'img',
    });

    expect(info?.src).toBe('https://x.test/full.jpg');
    expect(info?.renderedSrc).toBeUndefined();
    expect(info?.width).toBe(2000);
  });

  it('considers picture source candidates', () => {
    const info = buildImageInfo({
      src: 'https://x.test/fallback.jpg',
      sourceSrcsets: ['https://x.test/wide-2000.webp 2000w'],
      alt: '',
      method: 'picture-source',
    });

    expect(info?.src).toBe('https://x.test/wide-2000.webp');
  });

  it('falls back to a lazy-load URL when there is no src', () => {
    const info = buildImageInfo({
      lazyUrls: ['https://x.test/lazy-1024x768.jpg'],
      alt: 'Lazy',
      method: 'img',
    });

    expect(info?.src).toBe('https://x.test/lazy-1024x768.jpg');
    expect(info?.width).toBe(1024);
  });

  it('returns undefined when no usable URL exists', () => {
    expect(buildImageInfo({ alt: '', method: 'img' })).toBeUndefined();
    expect(
      buildImageInfo({ src: 'data:image/png;base64,AAAA', method: 'img' }),
    ).toBeUndefined();
  });

  it('does not attribute rendered dimensions to a different variant', () => {
    // naturalWidth describes the 150x150 the browser decoded; it must not be
    // reported as the dimensions of the 1024w file we actually download.
    const info = buildImageInfo({
      src: 'https://x.test/a-150x150.jpg',
      srcset: 'https://x.test/a-1024x683.jpg 1024w',
      naturalWidth: 150,
      naturalHeight: 150,
      method: 'img',
    });

    expect(info?.src).toBe('https://x.test/a-1024x683.jpg');
    expect(info?.width).toBe(1024);
    expect(info?.height).toBe(683);
  });
});

describe('consolidateImages', () => {
  it('deduplicates records resolving to the same asset', () => {
    const images = consolidateImages([
      { src: 'https://x.test/logo.png', alt: 'Logo', method: 'img' },
      { src: 'https://x.test/logo.png', method: 'css-background' },
    ]);

    expect(images).toHaveLength(1);
    expect(images[0].alt).toBe('Logo');
  });

  it('prefers the record with the richer candidate set', () => {
    const images = consolidateImages([
      { src: 'https://x.test/a-1024x683.jpg', method: 'css-background' },
      {
        src: 'https://x.test/a-150x150.jpg',
        srcset: 'https://x.test/a-1024x683.jpg 1024w, https://x.test/a-300x200.jpg 300w',
        alt: 'Photo',
        method: 'img',
      },
    ]);

    expect(images).toHaveLength(1);
    expect(images[0].src).toBe('https://x.test/a-1024x683.jpg');
    expect(images[0].alt).toBe('Photo');
    expect(images[0].candidates?.length).toBeGreaterThan(1);
  });

  it('recovers alt text from a weaker duplicate', () => {
    const images = consolidateImages([
      { src: 'https://x.test/a.jpg', method: 'css-background' },
      { src: 'https://x.test/a.jpg', alt: 'Described', method: 'img' },
    ]);

    expect(images[0].alt).toBe('Described');
  });

  it('keeps genuinely distinct assets separate', () => {
    const images = consolidateImages([
      { src: 'https://x.test/a.jpg', method: 'img' },
      { src: 'https://x.test/b.jpg', method: 'img' },
    ]);

    expect(images).toHaveLength(2);
  });

  it('drops unusable records without failing', () => {
    const images = consolidateImages([
      { src: 'data:image/png;base64,AAAA', method: 'img' },
      { alt: 'no url', method: 'img' },
      { src: 'https://x.test/real.jpg', method: 'img' },
    ]);

    expect(images).toHaveLength(1);
    expect(images[0].src).toBe('https://x.test/real.jpg');
  });
});
