import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  calculateReadability,
  calculateReadabilityScore,
  countSyllables,
} from '../src/analysis/readability';
import {
  analyzeHeadings,
  analyzeImages,
  analyzeKeywordDensity,
  analyzeLinks,
  analyzeMetaDescription,
  analyzeSeoAudit,
  analyzeTitle,
  checkHeadingHierarchy,
} from '../src/analysis/seo';
import {
  analyzeContentAudit,
  analyzeTextContent,
  generateInsights,
} from '../src/analysis/content';
import {
  analyzeContent,
  analyzeSeo,
  calculateCompositeScore,
  calculateContentScore,
  calculateSeoScore,
} from '../src/analysis/scoring';
import * as Analysis from '../src/analysis';
import type {
  ContentSummary,
  ReadabilityMetrics,
} from '../src/analysis/types';
import type { PageData } from '../src/types';

function createPage(overrides: Partial<PageData> = {}): PageData {
  return {
    url: 'https://example.com/',
    title: 'A clear example title for a useful service page',
    metaDescription:
      'A useful description that explains this example page clearly enough for visitors while staying inside the recommended search result length range.',
    textContent: 'Clear website content helps people. Useful content answers questions.',
    headings: [
      { level: 1, text: 'Example service' },
      { level: 2, text: 'How it works' },
    ],
    links: [
      { text: 'About', href: '/about', isInternal: true },
      { text: 'Reference', href: 'https://reference.example/guide', isInternal: false },
    ],
    images: [{ src: 'https://example.com/image.jpg', alt: 'Example service' }],
    structure: [],
    technologies: [],
    statusCode: 200,
    loadTime: 100,
    scrapedAt: '2026-08-07T00:00:00.000Z',
    ...overrides,
  };
}

describe('analysis readability', () => {
  it('counts syllables with adjacent vowels and a trailing silent e', () => {
    expect(countSyllables('cat')).toBe(1);
    expect(countSyllables('reading')).toBe(2);
    expect(countSyllables('table')).toBe(1);
    expect(countSyllables('rhythm')).toBe(1);
  });

  it('calculates rounded SEO readability metrics', () => {
    const result = calculateReadability('The cat sat. The dog ran.');

    expect(result).toEqual<ReadabilityMetrics>({
      fleschScore: 116.1 > 100 ? 100 : 116.1,
      gradeLevel: '5th grade',
      averageSentenceLength: 3,
      averageSyllablesPerWord: 1,
      sentenceCount: 2,
      wordCount: 6,
    });
  });

  it('returns an explicit empty result for content without words', () => {
    expect(calculateReadability('')).toEqual({
      fleschScore: 0,
      gradeLevel: 'Unknown',
      averageSentenceLength: 0,
      averageSyllablesPerWord: 0,
      sentenceCount: 0,
      wordCount: 0,
    });
  });

  it('preserves the content analyzer sentence-splitting oracle', () => {
    // Python re.split keeps an empty segment after the final period, so this
    // variant uses two sentence slots while the SEO metric uses one.
    expect(
      calculateReadabilityScore(
        'This sentence contains several ordinary words about readable website content.',
      ),
    ).toBeCloseTo(24.1, 3);
  });
});

describe('analysis SEO audits', () => {
  it('audits an extracted title and optional caller-supplied brand terms', () => {
    const result = analyzeTitle(
      '  Example Studio Builds Accessible Websites  ',
      ['Example Studio'],
    );

    expect(result.text).toBe('Example Studio Builds Accessible Websites');
    expect(result.wordCount).toBe(5);
    expect(result.hasBrand).toBe(true);
    expect(result.optimalLength).toBe(true);
  });

  it('audits extracted and missing meta descriptions', () => {
    expect(analyzeMetaDescription(undefined)).toEqual({
      text: '',
      length: 0,
      wordCount: 0,
      optimalLength: false,
    });

    const description = 'x'.repeat(120);
    expect(analyzeMetaDescription(description).optimalLength).toBe(true);
  });

  it('checks the Python-compatible heading hierarchy rule', () => {
    expect(
      checkHeadingHierarchy([
        { level: 1, text: 'Title' },
        { level: 3, text: 'Skipped H2' },
      ]),
    ).toBe(false);
    expect(
      checkHeadingHierarchy([
        { level: 1, text: 'Title' },
        { level: 2, text: 'Section' },
        { level: 3, text: 'Detail' },
      ]),
    ).toBe(true);
  });

  it('audits headings and reports skipped levels', () => {
    const result = analyzeHeadings([
      { level: 1, text: ' Main title ' },
      { level: 3, text: 'Details' },
      { level: 9, text: 'Invalid' },
    ]);

    expect(result.totalHeadings).toBe(2);
    expect(result.h1Count).toBe(1);
    expect(result.skippedLevels).toEqual([2]);
    expect(result.items[0].text).toBe('Main title');
  });

  it('calculates stable keyword and phrase frequencies', () => {
    const result = analyzeKeywordDensity(
      'Design systems improve design systems and improve product quality.',
    );

    expect(result.totalWords).toBe(8);
    expect(result.topKeywords[0]).toEqual({
      term: 'design',
      count: 2,
      density: 25,
    });
    expect(result.topBigrams[0]).toEqual({ phrase: 'design systems', count: 2 });
  });

  it('treats empty and whitespace-only image alt text as missing', () => {
    const result = analyzeImages([
      { src: '/good.jpg', alt: 'A useful description' },
      { src: '/empty.jpg', alt: '' },
      { src: '/blank.jpg', alt: '   ' },
    ]);

    expect(result.totalImages).toBe(3);
    expect(result.imagesWithAlt).toBe(1);
    expect(result.imagesWithoutAlt).toBe(2);
  });

  it('uses PageData classification and excludes non-web link actions', () => {
    const result = analyzeLinks([
      { text: ' Local ', href: '/local', isInternal: true },
      { text: 'Docs', href: 'https://docs.example/guide', isInternal: false },
      { text: 'Email', href: 'mailto:hello@example.com', isInternal: false },
      { text: 'Broken', href: 'not a URL', isInternal: false },
    ]);

    expect(result.internalLinks[0].anchorText).toBe('Local');
    expect(result.externalLinks).toHaveLength(1);
    expect(result.externalLinks[0].domain).toBe('docs.example');
  });

  it('builds a complete unscored SEO audit from PageData', () => {
    const result = analyzeSeoAudit(createPage(), ['Example']);

    expect(result.url).toBe('https://example.com/');
    expect(result.title.hasBrand).toBe(true);
    expect(result.headings.hasProperHierarchy).toBe(true);
    expect(result.links.internalLinks).toHaveLength(1);
    expect(result.images.imagesWithAlt).toBe(1);
    expect(result.wordCount).toBeGreaterThan(0);
  });
});

describe('analysis content audits', () => {
  it('extracts text statistics and common contact formats', () => {
    const text = [
      'Call (701) 555-1212 or email hello@example.com.',
      'Visit https://example.com/contact.',
      'Our office is in Minot, ND 58701.',
    ].join('\n');
    const result = analyzeTextContent(text);

    expect(result.wordCount).toBe(15);
    expect(result.lineCount).toBe(3);
    expect(result.phoneNumbers).toEqual(['(701) 555-1212']);
    expect(result.emailAddresses).toEqual(['hello@example.com']);
    expect(result.urls).toEqual(['https://example.com/contact']);
    expect(result.addresses[0]).toEqual({
      city: 'Minot',
      state: 'ND',
      postalCode: '58701',
      fullText: 'Minot, ND 58701',
    });
    expect(result.topWords[0]).toEqual({ word: 'example', count: 2 });
  });

  it('returns a stable typed empty analysis', () => {
    expect(analyzeTextContent('')).toEqual({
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
    });
  });

  it('generates the ported volume and readability insights', () => {
    const summary: ContentSummary = {
      pagesAnalyzed: 12,
      totalWords: 12_500,
      totalCharacters: 80_000,
      averageReadability: 82,
      averageSentenceLength: 14,
      topWords: [],
      phoneNumbers: [],
      emailAddresses: [],
      urls: [],
      addresses: [],
    };

    expect(generateInsights(summary)).toEqual([
      '📚 Large content site with 12,500 total words',
      '✅ Very readable content (score: 82)',
      '🏢 Large website with 12 pages',
    ]);
  });

  it('aggregates and deduplicates content facts across PageData', () => {
    const pages = [
      createPage({
        textContent: 'Design matters. Call 701-555-1212.',
      }),
      createPage({
        url: 'https://example.com/about',
        textContent: 'Design helps. Call 701-555-1212.',
      }),
    ];
    const result = analyzeContentAudit(pages);

    expect(result.pagesAnalyzed).toBe(2);
    expect(result.totalWords).toBe(8);
    expect(result.topWords[0]).toEqual({ word: 'design', count: 2 });
    expect(result.phoneNumbers).toEqual(['701-555-1212']);
    expect(result.insights[0]).toBe('📝 Compact site with 8 words');
  });
});

describe('analysis scoring', () => {
  it('reproduces the Python SEO point allocation', () => {
    const page = createPage({
      textContent: Array.from({ length: 300 }, () => 'Clear.').join(' '),
      links: [
        { text: 'One', href: '/one', isInternal: true },
        { text: 'Two', href: '/two', isInternal: true },
        { text: 'Three', href: '/three', isInternal: true },
        { text: 'Source', href: 'https://source.example', isInternal: false },
      ],
    });
    const audit = analyzeSeoAudit(page);

    expect(calculateSeoScore(audit)).toEqual({
      score: 100,
      issues: [],
      recommendations: [],
    });
  });

  it('scores documented content quality thresholds', () => {
    const summary: ContentSummary = {
      pagesAnalyzed: 1,
      totalWords: 350,
      totalCharacters: 2_000,
      averageReadability: 65,
      averageSentenceLength: 15,
      topWords: [],
      phoneNumbers: [],
      emailAddresses: [],
      urls: [],
      addresses: [],
    };

    expect(calculateContentScore(summary)).toEqual({
      score: 100,
      issues: [],
      recommendations: [],
    });
  });

  it('clamps inputs and calculates the equal-weight composite score', () => {
    expect(calculateCompositeScore(110, -10)).toEqual({
      seoScore: 100,
      contentScore: 0,
      compositeScore: 50,
    });
  });

  it('returns a complete scored SEO analysis', () => {
    const result = analyzeSeo(createPage());

    expect(result.score).toBeGreaterThan(0);
    expect(result.url).toBe('https://example.com/');
    expect(result.issues).toContain('Content too short (9 words)');
  });

  it('returns complete scored site content analytics', () => {
    const result = analyzeContent([createPage()]);

    expect(result.pagesAnalyzed).toBe(1);
    expect(result.score).toBeGreaterThan(0);
    expect(result.insights).toHaveLength(2);
  });

  it('exposes the public API through the analysis barrel', () => {
    expect(Analysis.calculateSeoScore).toBe(calculateSeoScore);
    expect(Analysis.analyzeTextContent).toBe(analyzeTextContent);
    expect(Analysis.calculateReadability).toBe(calculateReadability);
  });
});

const scrapedDataDirectory =
  process.env.SCRAPED_DATA_DIR ?? path.resolve(process.cwd(), 'scraped-data');

const pythonOracleBySite = {
  'bellus-medical': { seoScore: 57.18, readability: 28.486 },
  bellus: { seoScore: 57.18, readability: 28.486 },
  'dakota-taxidermy': { seoScore: 45.07, readability: 40.369 },
  ebs: { seoScore: 64.45, readability: 60.182 },
  imagicon: { seoScore: 31.55, readability: 54.805 },
  'indak-media': { seoScore: 44.4, readability: 42.152 },
  'legacy-health': { seoScore: 51.81, readability: 41.325 },
  'outlet-dock-trailer': { seoScore: 56, readability: 56.387 },
  'paloma-tech': { seoScore: 29.5, readability: 0 },
  'providence-house': { seoScore: 51.94, readability: 26.074 },
} as const;

describe.skipIf(!fs.existsSync(scrapedDataDirectory))(
  'analysis Python oracle fixtures',
  () => {
    for (const [siteName, expected] of Object.entries(pythonOracleBySite)) {
      it(`${siteName} stays inside the score and readability tolerances`, () => {
        const reportPath = path.join(
          scrapedDataDirectory,
          siteName,
          'report.json',
        );
        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as {
          pages: PageData[];
        };
        const analyses = report.pages.map((page) => analyzeSeo(page));
        const averageSeoScore =
          analyses.reduce((sum, analysis) => sum + analysis.score, 0) /
          analyses.length;
        const averageReadability =
          analyses.reduce(
            (sum, analysis) => sum + analysis.readability.fleschScore,
            0,
          ) / analyses.length;

        expect(Math.abs(averageSeoScore - expected.seoScore)).toBeLessThanOrEqual(2);
        expect(
          Math.abs(averageReadability - expected.readability),
        ).toBeLessThanOrEqual(0.5);
      });
    }
  },
);
