import type { Page } from 'playwright';
import type {
  InlineSvg,
  LinkInfo,
  ImageInfo,
  RawImageRecord,
  StructuralElement,
  PageData,
} from './types';
import { consolidateImages } from './assets/discovery';
import { detectTechnologies } from './tech-detector';

/**
 * Extract all links from a page
 */
export async function extractLinks(page: Page, baseUrl: string): Promise<LinkInfo[]> {
  const baseHostname = new URL(baseUrl).hostname;

  const links = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('a[href]')).map(a => ({
      text: a.textContent?.trim() || '',
      href: a.getAttribute('href') || '',
    }));
  });

  return links.map(link => {
    let isInternal = false;
    let href = link.href;

    try {
      // Handle relative URLs
      if (href.startsWith('/') || href.startsWith('./') || href.startsWith('../')) {
        isInternal = true;
        href = new URL(href, baseUrl).href;
      } else if (href.startsWith('#')) {
        isInternal = true;
      } else if (href.startsWith('http')) {
        const linkHostname = new URL(href).hostname;
        isInternal = linkHostname === baseHostname;
      }
    } catch {
      // Invalid URL, treat as external
      isInternal = false;
    }

    return {
      text: link.text,
      href,
      isInternal,
    };
  });
}

/**
 * Collect raw image facts from the live DOM.
 *
 * Runs inside the browser, so it must be entirely self-contained — no imports,
 * no closure over module scope. It gathers observations only; all parsing and
 * candidate selection happens in `src/assets/discovery.ts`, where it is
 * testable without a browser.
 */
async function collectRawImages(page: Page): Promise<RawImageRecord[]> {
  return page.evaluate(() => {
    const records: RawImageRecord[] = [];

    /** Resolve against the document base, tolerating malformed values. */
    const abs = (url: string | null | undefined): string | undefined => {
      if (!url) return undefined;
      const trimmed = url.trim();
      if (!trimmed || trimmed.startsWith('data:')) return undefined;
      try {
        return new URL(trimmed, document.baseURI).href;
      } catch {
        return undefined;
      }
    };

    /** Resolve every URL inside a srcset while preserving its descriptors. */
    const absSrcset = (srcset: string | null | undefined): string | undefined => {
      if (!srcset) return undefined;
      const parts = srcset.split(',').map((part) => {
        const trimmed = part.trim();
        if (!trimmed) return '';
        const [url, ...descriptors] = trimmed.split(/\s+/);
        const resolved = abs(url);
        if (!resolved) return '';
        return [resolved, ...descriptors].join(' ');
      });
      const joined = parts.filter(Boolean).join(', ');
      return joined || undefined;
    };

    const LAZY_ATTRS = [
      'data-src',
      'data-lazy-src',
      'data-original',
      'data-echo',
      'data-image',
      'data-bg',
    ];

    // ---- <img>, including any <picture> siblings ----
    document.querySelectorAll('img').forEach((img) => {
      const lazyUrls: string[] = [];
      for (const attr of LAZY_ATTRS) {
        const resolved = abs(img.getAttribute(attr));
        if (resolved) lazyUrls.push(resolved);
      }

      const sourceSrcsets: string[] = [];
      const lazySrcset = absSrcset(img.getAttribute('data-srcset'));
      if (lazySrcset) sourceSrcsets.push(lazySrcset);

      const picture = img.closest('picture');
      if (picture) {
        picture.querySelectorAll('source').forEach((source) => {
          const resolved = absSrcset(source.getAttribute('srcset'));
          if (resolved) sourceSrcsets.push(resolved);
        });
      }

      records.push({
        src: abs(img.currentSrc || img.src),
        srcset: absSrcset(img.getAttribute('srcset')),
        sourceSrcsets: sourceSrcsets.length ? sourceSrcsets : undefined,
        lazyUrls: lazyUrls.length ? lazyUrls : undefined,
        alt: img.alt || '',
        naturalWidth: img.naturalWidth || undefined,
        naturalHeight: img.naturalHeight || undefined,
        renderedWidth: img.clientWidth || undefined,
        method: picture ? 'picture-source' : 'img',
      });
    });

    // ---- <video poster> and <video>/<audio> <source> ----
    document.querySelectorAll('video[poster]').forEach((video) => {
      const poster = abs(video.getAttribute('poster'));
      if (poster) records.push({ src: poster, method: 'video-poster' });
    });

    document.querySelectorAll('video source, audio source').forEach((source) => {
      const url = abs(source.getAttribute('src'));
      if (url) records.push({ src: url, method: 'media-source' });
    });

    // ---- CSS background images ----
    // Computed styles are the only reliable way to see backgrounds applied via
    // stylesheets. Capped because getComputedStyle forces style recalculation
    // and pathological pages can carry tens of thousands of nodes; anything
    // missed here is recovered by network interception in Phase 3.
    const MAX_ELEMENTS = 8000;
    const elements = Array.from(document.querySelectorAll('*')).slice(0, MAX_ELEMENTS);
    for (const element of elements) {
      const style = window.getComputedStyle(element);
      for (const property of ['backgroundImage', 'borderImageSource'] as const) {
        const value = style[property];
        if (!value || value === 'none') continue;
        const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(value)) !== null) {
          const url = abs(match[2]);
          if (url) records.push({ src: url, method: 'css-background' });
        }
      }
    }

    // ---- Favicons and touch icons ----
    document.querySelectorAll('link[rel*="icon"]').forEach((link) => {
      const url = abs(link.getAttribute('href'));
      if (url) records.push({ src: url, method: 'favicon' });
    });

    // ---- Social meta images ----
    // Frequently the largest variant a site publishes for a given asset.
    const META_SELECTORS = [
      'meta[property="og:image"]',
      'meta[property="og:image:secure_url"]',
      'meta[name="twitter:image"]',
      'meta[name="twitter:image:src"]',
    ];
    document.querySelectorAll(META_SELECTORS.join(',')).forEach((meta) => {
      const url = abs(meta.getAttribute('content'));
      if (url) records.push({ src: url, method: 'meta-og' });
    });

    return records;
  });
}

/**
 * Extract inline SVG markup from a page.
 *
 * Inline SVGs have no URL to download — logos and icons defined this way were
 * previously lost entirely. Returned as serialized markup for the caller to
 * write to disk.
 */
export async function extractInlineSvgs(page: Page): Promise<InlineSvg[]> {
  return page.evaluate(() => {
    const results: InlineSvg[] = [];
    const serializer = new XMLSerializer();

    document.querySelectorAll('svg').forEach((svg, index) => {
      // Skip trivial icon sprites and empty defs — they are not assets.
      if (!svg.querySelector('path, rect, circle, polygon, image, text, use')) return;

      const box = svg.getBoundingClientRect();
      const label =
        svg.getAttribute('aria-label') ||
        svg.querySelector('title')?.textContent?.trim() ||
        svg.id ||
        '';

      results.push({
        markup: serializer.serializeToString(svg),
        label,
        width: Math.round(box.width) || undefined,
        height: Math.round(box.height) || undefined,
        index,
      });
    });

    return results;
  });
}

/**
 * Extract all images from a page, selecting the highest-resolution variant of
 * each.
 */
export async function extractImages(page: Page): Promise<ImageInfo[]> {
  const records = await collectRawImages(page);
  return consolidateImages(records);
}

/**
 * Extract headings from a page
 */
export async function extractHeadings(page: Page): Promise<{ level: number; text: string }[]> {
  return page.evaluate(() => {
    const headings: { level: number; text: string }[] = [];
    for (let i = 1; i <= 6; i++) {
      const elements = document.querySelectorAll(`h${i}`);
      elements.forEach(el => {
        headings.push({
          level: i,
          text: el.textContent?.trim() || '',
        });
      });
    }
    return headings;
  });
}

/**
 * Extract structural elements from a page
 */
export async function extractStructure(page: Page): Promise<StructuralElement[]> {
  return page.evaluate(() => {
    const structuralTags = ['header', 'nav', 'main', 'article', 'section', 'aside', 'footer', 'form'];
    const elements: StructuralElement[] = [];

    structuralTags.forEach(tag => {
      document.querySelectorAll(tag).forEach(el => {
        elements.push({
          tag,
          id: el.id || undefined,
          classes: Array.from(el.classList),
          text: tag === 'form' ? undefined : el.textContent?.substring(0, 200).trim(),
          childCount: el.children.length,
        });
      });
    });

    // Also get divs with significant IDs or roles
    document.querySelectorAll('div[id], div[role]').forEach(el => {
      const div = el as HTMLDivElement;
      if (div.id || div.getAttribute('role')) {
        elements.push({
          tag: 'div',
          id: div.id || undefined,
          classes: Array.from(div.classList),
          childCount: div.children.length,
        });
      }
    });

    return elements;
  });
}

/**
 * Extract text content from a page
 */
export async function extractTextContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    // Remove script and style elements from consideration
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('script, style, noscript').forEach(el => el.remove());

    // Get text content and clean it up
    return clone.textContent
      ?.replace(/\s+/g, ' ')
      .trim() || '';
  });
}

/**
 * Extract page metadata
 */
export async function extractMetadata(page: Page): Promise<{ title: string; metaDescription?: string }> {
  return page.evaluate(() => {
    const title = document.title || '';
    const metaDesc = document.querySelector('meta[name="description"]');
    const metaDescription = metaDesc?.getAttribute('content') || undefined;

    return { title, metaDescription };
  });
}

/**
 * Extract all data from a single page
 */
export async function extractPageData(
  page: Page,
  url: string,
  baseUrl: string,
  screenshotPath?: string,
  statusCode: number = 200,
  loadTime: number = 0
): Promise<PageData> {
  const [
    metadata,
    textContent,
    headings,
    links,
    images,
    inlineSvgs,
    structure,
    technologies,
  ] = await Promise.all([
    extractMetadata(page),
    extractTextContent(page),
    extractHeadings(page),
    extractLinks(page, baseUrl),
    extractImages(page),
    extractInlineSvgs(page),
    extractStructure(page),
    detectTechnologies(page),
  ]);

  return {
    url,
    title: metadata.title,
    metaDescription: metadata.metaDescription,
    textContent,
    headings,
    links,
    images,
    inlineSvgs: inlineSvgs.length ? inlineSvgs : undefined,
    structure,
    screenshotPath,
    technologies,
    statusCode,
    loadTime,
    scrapedAt: new Date().toISOString(),
  };
}
