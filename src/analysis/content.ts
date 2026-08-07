import type { PageData } from '../types';
import { calculateReadabilityScore } from './readability';
import type {
  AddressMatch,
  ContentAudit,
  ContentSummary,
  TextContentAnalysis,
  WordFrequency,
} from './types';

const WORD_PATTERN = /\p{L}+/gu;
const PHONE_PATTERN =
  /(?<!\d)(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?:\s*(?:x|ext\.?)\s*\d+)?(?!\d)/giu;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_PATTERN = /https?:\/\/[^\s]+/giu;
const ADDRESS_PATTERN =
  /\b([A-Z][a-zA-Z]*(?:[ -][A-Z][a-zA-Z]*){0,2}),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)/g;

function roundTo(value: number, decimalPlaces: number): number {
  const multiplier = 10 ** decimalPlaces;
  return Math.round((value + Number.EPSILON) * multiplier) / multiplier;
}

function splitWords(text: string): string[] {
  const normalizedText = text.trim();
  return normalizedText.length > 0 ? normalizedText.split(/\s+/u) : [];
}

function countLines(text: string): number {
  if (text.length === 0) return 0;

  const normalizedText = text.replace(/\r\n?/gu, '\n');
  const lines = normalizedText.split('\n');

  // Python str.splitlines() does not create an extra line for the final line
  // break, but it does preserve intentional blank lines before that break.
  if (normalizedText.endsWith('\n')) lines.pop();
  return lines.length;
}

function uniqueInOrder(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function countWords(words: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of words) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

function getTopWords(
  counts: ReadonlyMap<string, number>,
  limit = 20,
): WordFrequency[] {
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

function extractAddresses(text: string): AddressMatch[] {
  return [...text.matchAll(ADDRESS_PATTERN)].map((match) => ({
    city: match[1],
    state: match[2],
    postalCode: match[3],
    fullText: match[0],
  }));
}

function cleanUrl(url: string): string {
  // Plain-text extraction often leaves sentence punctuation attached. The
  // Python regex retained it, but it is not part of the actual URL.
  return url.replace(/[.,;:!?\]\)}]+$/u, '');
}

/** Analyze one plain-text sample and extract statistics and contact details. */
export function analyzeTextContent(text: string): TextContentAnalysis {
  if (text.length === 0) {
    return {
      wordCount: 0,
      characterCount: 0,
      lineCount: 0,
      sentenceCount: 0,
      averageSentenceLength: 0,
      topWords: [],
      phoneNumbers: [],
      emailAddresses: [],
      urls: [],
      addresses: [],
      readabilityScore: 0,
    };
  }

  const words = splitWords(text);
  const frequencyWords = (text.toLowerCase().match(WORD_PATTERN) ?? []);
  const sentenceSegments = text.split(/[.!?]+/u);
  const wordsInNonEmptySentences = sentenceSegments.reduce(
    (sum, sentence) =>
      sum + (sentence.trim().length > 0 ? splitWords(sentence).length : 0),
    0,
  );
  const phoneNumbers = [...text.matchAll(PHONE_PATTERN)].map(
    (match) => match[0].trim(),
  );
  const emailAddresses = text.match(EMAIL_PATTERN) ?? [];
  const urls = (text.match(URL_PATTERN) ?? []).map(cleanUrl).filter(Boolean);

  return {
    wordCount: words.length,
    characterCount: text.length,
    lineCount: countLines(text),
    sentenceCount: sentenceSegments.length,
    averageSentenceLength: roundTo(
      wordsInNonEmptySentences / Math.max(sentenceSegments.length, 1),
      2,
    ),
    topWords: getTopWords(countWords(frequencyWords)),
    phoneNumbers: uniqueInOrder(phoneNumbers),
    emailAddresses: uniqueInOrder(emailAddresses),
    urls: uniqueInOrder(urls),
    addresses: extractAddresses(text),
    readabilityScore: calculateReadabilityScore(text),
  };
}

/** Generate the compact observations ported from content_analytics.py. */
export function generateInsights(summary: ContentSummary): string[] {
  const insights: string[] = [];

  if (summary.totalWords > 10_000) {
    insights.push(
      `📚 Large content site with ${summary.totalWords.toLocaleString('en-US')} total words`,
    );
  } else if (summary.totalWords > 5_000) {
    insights.push(
      `📄 Medium-sized content site with ${summary.totalWords.toLocaleString('en-US')} words`,
    );
  } else {
    insights.push(
      `📝 Compact site with ${summary.totalWords.toLocaleString('en-US')} words`,
    );
  }

  if (summary.averageReadability >= 80) {
    insights.push(
      `✅ Very readable content (score: ${summary.averageReadability})`,
    );
  } else if (summary.averageReadability >= 60) {
    insights.push(
      `📖 Moderately readable content (score: ${summary.averageReadability})`,
    );
  } else {
    insights.push(
      `🤔 Complex content that may need simplification (score: ${summary.averageReadability})`,
    );
  }

  if (summary.phoneNumbers.length > 5) {
    insights.push(
      `📞 Business-focused site with ${summary.phoneNumbers.length} phone numbers`,
    );
  }
  if (summary.emailAddresses.length > 3) {
    insights.push(
      `✉️ Multiple contact points with ${summary.emailAddresses.length} email addresses`,
    );
  }
  if (summary.urls.length > 20) {
    insights.push(`🔗 Link-rich content with ${summary.urls.length} external URLs`);
  }
  if (summary.pagesAnalyzed > 10) {
    insights.push(`🏢 Large website with ${summary.pagesAnalyzed} pages`);
  }

  return insights;
}

/** Aggregate site-level content facts from already-scraped PageData objects. */
export function analyzeContentAudit(pages: readonly PageData[]): ContentAudit {
  const pageAnalyses = pages
    .filter((page) => page.textContent.length > 0)
    .map((page) => analyzeTextContent(page.textContent));
  const aggregateWordCounts = new Map<string, number>();

  for (const page of pages) {
    for (const word of page.textContent.toLowerCase().match(WORD_PATTERN) ?? []) {
      aggregateWordCounts.set(
        word,
        (aggregateWordCounts.get(word) ?? 0) + 1,
      );
    }
  }

  const divisor = Math.max(pageAnalyses.length, 1);
  const summary: ContentSummary = {
    pagesAnalyzed: pages.length,
    totalWords: pageAnalyses.reduce(
      (sum, analysis) => sum + analysis.wordCount,
      0,
    ),
    totalCharacters: pageAnalyses.reduce(
      (sum, analysis) => sum + analysis.characterCount,
      0,
    ),
    averageReadability: roundTo(
      pageAnalyses.reduce(
        (sum, analysis) => sum + analysis.readabilityScore,
        0,
      ) / divisor,
      2,
    ),
    averageSentenceLength: roundTo(
      pageAnalyses.reduce(
        (sum, analysis) => sum + analysis.averageSentenceLength,
        0,
      ) / divisor,
      2,
    ),
    topWords: getTopWords(aggregateWordCounts),
    phoneNumbers: uniqueInOrder(
      pageAnalyses.flatMap((analysis) => analysis.phoneNumbers),
    ),
    emailAddresses: uniqueInOrder(
      pageAnalyses.flatMap((analysis) => analysis.emailAddresses),
    ),
    urls: uniqueInOrder(pageAnalyses.flatMap((analysis) => analysis.urls)),
    addresses: pageAnalyses.flatMap((analysis) => analysis.addresses),
  };

  return {
    ...summary,
    insights: generateInsights(summary),
  };
}
