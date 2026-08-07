import type { PageData } from '../types';
import { calculateReadability } from './readability';
import type {
  HeadingAudit,
  ImageAltAudit,
  KeywordDensityAnalysis,
  LinkAnalysis,
  MetadataAudit,
  PhraseFrequency,
  SeoAudit,
  TitleAudit,
} from './types';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
  'with', 'by', 'from', 'up', 'about', 'into', 'through', 'during', 'before',
  'after', 'above', 'below', 'between', 'among', 'is', 'are', 'was', 'were',
  'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would',
  'could', 'should', 'may', 'might', 'must', 'can', 'this', 'that', 'these',
  'those', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her',
  'us', 'them',
]);

const WORD_PATTERN = /[\p{L}\p{N}_]+/gu;

function splitWords(text: string): string[] {
  const normalizedText = text.trim();
  return normalizedText.length > 0 ? normalizedText.split(/\s+/u) : [];
}

function tokenize(text: string): string[] {
  return text.toLowerCase().match(WORD_PATTERN) ?? [];
}

function countTerms(terms: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const term of terms) {
    counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  return counts;
}

function mostCommon(
  counts: ReadonlyMap<string, number>,
  limit: number,
): Array<[string, number]> {
  // ECMAScript guarantees a stable sort, so ties retain first-seen order just
  // like Python Counter.most_common().
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit);
}

function buildPhrases(
  words: readonly string[],
  size: 2 | 3,
): PhraseFrequency[] {
  const phrases: string[] = [];

  for (let index = 0; index <= words.length - size; index += 1) {
    const phraseWords = words.slice(index, index + size);
    if (phraseWords.every((word) => !STOP_WORDS.has(word))) {
      phrases.push(phraseWords.join(' '));
    }
  }

  const limit = size === 2 ? 10 : 5;
  return mostCommon(countTerms(phrases), limit).map(([phrase, count]) => ({
    phrase,
    count,
  }));
}

function getUsedHeadingLevels(
  headings: readonly PageData['headings'][number][],
): number[] {
  return [...new Set(
    headings
      .map((heading) => heading.level)
      .filter((level) => level >= 1 && level <= 6),
  )].sort((left, right) => left - right);
}

function getSkippedHeadingLevels(usedLevels: readonly number[]): number[] {
  if (usedLevels.length === 0) return [];

  const lowestLevel = usedLevels[0];
  const highestLevel = usedLevels[usedLevels.length - 1];
  const usedLevelSet = new Set(usedLevels);
  const skippedLevels: number[] = [];

  for (let level = lowestLevel; level <= highestLevel; level += 1) {
    if (!usedLevelSet.has(level)) skippedLevels.push(level);
  }

  return skippedLevels;
}

/** Audit a title that was already extracted into PageData. */
export function analyzeTitle(
  title: string,
  brandTerms: readonly string[] = [],
): TitleAudit {
  const normalizedTitle = title.trim();
  const lowercaseTitle = normalizedTitle.toLowerCase();

  return {
    text: normalizedTitle,
    length: normalizedTitle.length,
    wordCount: splitWords(normalizedTitle).length,
    hasBrand: brandTerms.some((brand) =>
      lowercaseTitle.includes(brand.trim().toLowerCase()),
    ),
    optimalLength:
      normalizedTitle.length >= 30 && normalizedTitle.length <= 60,
  };
}

/** Audit a meta description that was already extracted into PageData. */
export function analyzeMetaDescription(
  metaDescription: string | undefined,
): MetadataAudit {
  const text = metaDescription?.trim() ?? '';

  return {
    text,
    length: text.length,
    wordCount: splitWords(text).length,
    optimalLength: text.length >= 120 && text.length <= 160,
  };
}

/**
 * Check for exactly one H1 and a contiguous set of used heading levels.
 *
 * This preserves the Python oracle's document-wide rule. It does not reject a
 * later H2 after an H3 because the original score only considered whether a
 * level was skipped entirely.
 */
export function checkHeadingHierarchy(
  headings: readonly PageData['headings'][number][],
): boolean {
  const h1Count = headings.filter((heading) => heading.level === 1).length;
  if (h1Count !== 1) return false;

  return getSkippedHeadingLevels(getUsedHeadingLevels(headings)).length === 0;
}

/** Audit all extracted headings while preserving document order. */
export function analyzeHeadings(
  headings: readonly PageData['headings'][number][],
): HeadingAudit {
  const validHeadings = headings.filter(
    (heading) => heading.level >= 1 && heading.level <= 6,
  );
  const items = validHeadings.map((heading) => {
    const text = heading.text.trim();
    return {
      level: heading.level,
      text,
      length: text.length,
      wordCount: splitWords(text).length,
    };
  });
  const usedLevels = getUsedHeadingLevels(validHeadings);

  return {
    items,
    h1Count: validHeadings.filter((heading) => heading.level === 1).length,
    totalHeadings: validHeadings.length,
    hasProperHierarchy: checkHeadingHierarchy(validHeadings),
    skippedLevels: getSkippedHeadingLevels(usedLevels),
  };
}

/** Analyze meaningful single words, bigrams, and trigrams in visible text. */
export function analyzeKeywordDensity(text: string): KeywordDensityAnalysis {
  const words = tokenize(text);
  const meaningfulWords = words.filter(
    (word) => !STOP_WORDS.has(word) && word.length > 2,
  );
  const totalWords = meaningfulWords.length;

  return {
    totalWords,
    topKeywords: mostCommon(countTerms(meaningfulWords), 20).map(
      ([term, count]) => ({
        term,
        count,
        density:
          totalWords === 0
            ? 0
            : Math.round((count / totalWords) * 10_000) / 100,
      }),
    ),
    topBigrams: buildPhrases(words, 2),
    topTrigrams: buildPhrases(words, 3),
  };
}

/** Audit useful alternative-text coverage for the scraped images. */
export function analyzeImages(
  images: readonly PageData['images'][number][],
): ImageAltAudit {
  const auditedImages = images.map((image) => {
    const alt = image.alt.trim();
    return {
      src: image.src,
      alt,
      // The Python regex treated alt="" as present. Structured data lets us
      // use the more accurate SEO/accessibility interpretation: blank is
      // missing because it conveys no alternative text.
      hasAlt: alt.length > 0,
      altLength: alt.length,
    };
  });

  return {
    totalImages: auditedImages.length,
    imagesWithAlt: auditedImages.filter((image) => image.hasAlt).length,
    imagesWithoutAlt: auditedImages.filter((image) => !image.hasAlt).length,
    images: auditedImages.slice(0, 10),
  };
}

/** Split already-classified PageData links into SEO audit groups. */
export function analyzeLinks(
  links: readonly PageData['links'][number][],
): LinkAnalysis {
  const internalLinks: LinkAnalysis['internalLinks'] = [];
  const externalLinks: LinkAnalysis['externalLinks'] = [];

  for (const link of links) {
    const anchorText = link.text.trim();
    const baseAudit = {
      url: link.href,
      anchorText,
      anchorLength: anchorText.length,
      isInternal: link.isInternal,
    };

    if (link.isInternal) {
      internalLinks.push(baseAudit);
      continue;
    }

    // The scraper uses isInternal=false for mailto:, tel:, javascript:, and
    // malformed values too. Those are not external web links and the Python
    // analyzer intentionally excluded them by requiring an HTTP URL.
    if (!/^https?:\/\//iu.test(link.href)) {
      continue;
    }

    try {
      externalLinks.push({
        ...baseAudit,
        domain: new URL(link.href).hostname,
      });
    } catch {
      // A value that begins with HTTP can still be malformed. It is omitted
      // rather than distorting the external-link scoring threshold.
    }
  }

  return {
    internalLinks,
    externalLinks,
  };
}

/** Build all unscored SEO facts for one already-scraped page. */
export function analyzeSeoAudit(
  page: PageData,
  brandTerms: readonly string[] = [],
): SeoAudit {
  const readability = calculateReadability(page.textContent);

  return {
    url: page.url,
    title: analyzeTitle(page.title, brandTerms),
    metaDescription: analyzeMetaDescription(page.metaDescription),
    headings: analyzeHeadings(page.headings),
    wordCount: readability.wordCount,
    keywordDensity: analyzeKeywordDensity(page.textContent),
    links: analyzeLinks(page.links),
    images: analyzeImages(page.images),
    readability,
  };
}
