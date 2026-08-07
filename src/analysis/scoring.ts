import type { PageData } from '../types';
import { analyzeContentAudit } from './content';
import { analyzeSeoAudit } from './seo';
import type {
  AnalysisScore,
  CompositeAnalysisScore,
  ContentAnalytics,
  ContentSummary,
  SeoAnalysis,
  SeoAudit,
} from './types';

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

/** Calculate the Python-compatible 100-point SEO score for an audit. */
export function calculateSeoScore(audit: SeoAudit): AnalysisScore {
  let score = 0;
  const issues: string[] = [];
  const recommendations: string[] = [];

  // Title: 20 points.
  if (audit.title.text.length > 0) {
    if (audit.title.optimalLength) {
      score += 15;
    } else {
      issues.push(
        `Title length is ${audit.title.length} characters (optimal: 30-60)`,
      );
      recommendations.push('Optimize title length to 30-60 characters');
    }

    if (audit.title.wordCount >= 3) {
      score += 5;
    } else {
      issues.push('Title is too short (less than 3 words)');
    }
  } else {
    issues.push('Missing page title');
    recommendations.push('Add a descriptive page title');
  }

  // Meta description: 15 points.
  if (audit.metaDescription.text.length > 0) {
    if (audit.metaDescription.optimalLength) {
      score += 15;
    } else {
      issues.push(
        `Meta description length is ${audit.metaDescription.length} characters (optimal: 120-160)`,
      );
      recommendations.push('Optimize meta description length to 120-160 characters');
    }
  } else {
    issues.push('Missing meta description');
    recommendations.push('Add a compelling meta description');
  }

  // Heading structure: 20 points.
  if (audit.headings.h1Count === 1) {
    score += 10;
  } else if (audit.headings.h1Count === 0) {
    issues.push('Missing H1 tag');
    recommendations.push('Add exactly one H1 tag per page');
  } else {
    issues.push(`Multiple H1 tags found (${audit.headings.h1Count})`);
    recommendations.push('Use only one H1 tag per page');
  }

  if (audit.headings.hasProperHierarchy) {
    score += 10;
  } else {
    issues.push('Poor heading hierarchy');
    recommendations.push('Structure headings properly (H1 → H2 → H3, etc.)');
  }

  // Content length: 15 points.
  if (audit.wordCount >= 300) {
    score += 15;
  } else if (audit.wordCount >= 150) {
    score += 10;
    // The Python source accidentally emitted a literal "{word_count}" here.
    // Structured TypeScript can safely provide the useful numeric value.
    recommendations.push(
      `Consider adding more content (current: ${audit.wordCount} words)`,
    );
  } else {
    issues.push(`Content too short (${audit.wordCount} words)`);
    recommendations.push('Add more content (aim for 300+ words)');
  }

  // Image alternative text: 10 points.
  if (audit.images.totalImages > 0) {
    const altRatio = audit.images.imagesWithAlt / audit.images.totalImages;
    score += Math.trunc(altRatio * 10);

    if (audit.images.imagesWithoutAlt > 0) {
      issues.push(`${audit.images.imagesWithoutAlt} images missing alt text`);
      recommendations.push('Add descriptive alt text to all images');
    }
  }

  // Readability: 10 points.
  if (audit.readability.fleschScore >= 60) {
    score += 10;
  } else if (audit.readability.fleschScore >= 30) {
    score += 5;
    recommendations.push('Consider simplifying content for better readability');
  } else {
    issues.push('Content is difficult to read');
    recommendations.push('Simplify sentences and use common words');
  }

  // Internal and external links: 10 points.
  if (audit.links.internalLinks.length >= 3) {
    score += 5;
  } else {
    recommendations.push('Add more internal links to improve site structure');
  }

  if (
    audit.links.externalLinks.length > 0 &&
    audit.links.externalLinks.length <= 5
  ) {
    score += 5;
  } else if (audit.links.externalLinks.length > 5) {
    recommendations.push('Consider reducing external links');
  }

  return {
    score: clampScore(score),
    issues,
    recommendations,
  };
}

/**
 * Score content quality using documented, deterministic thresholds.
 *
 * The Python content dashboard had insights but no numeric score. This new
 * score allocates 50 points to average words per page, 30 to readability, and
 * 20 to a practical average sentence length of 8-25 words.
 */
export function calculateContentScore(
  summary: ContentSummary,
): AnalysisScore {
  let score = 0;
  const issues: string[] = [];
  const recommendations: string[] = [];
  const averageWordsPerPage =
    summary.pagesAnalyzed === 0
      ? 0
      : summary.totalWords / summary.pagesAnalyzed;

  if (averageWordsPerPage >= 300) {
    score += 50;
  } else if (averageWordsPerPage >= 150) {
    score += 35;
    recommendations.push('Expand key pages toward 300 or more words');
  } else if (averageWordsPerPage > 0) {
    score += 15;
    issues.push(
      `Thin content averages ${Math.round(averageWordsPerPage)} words per page`,
    );
    recommendations.push('Add useful, original detail to thin pages');
  } else {
    issues.push('No analyzable text content');
    recommendations.push('Add visible text content before scoring');
  }

  if (summary.averageReadability >= 60) {
    score += 30;
  } else if (summary.averageReadability >= 30) {
    score += 15;
    recommendations.push('Simplify complex sentences and uncommon words');
  } else {
    issues.push('Content is difficult to read');
    recommendations.push('Use shorter sentences and more familiar language');
  }

  if (
    summary.averageSentenceLength >= 8 &&
    summary.averageSentenceLength <= 25
  ) {
    score += 20;
  } else if (summary.averageSentenceLength > 0) {
    score += 10;
    recommendations.push('Aim for an average sentence length of 8-25 words');
  } else {
    issues.push('No complete sentences were detected');
  }

  return {
    score: clampScore(score),
    issues,
    recommendations,
  };
}

/** Combine SEO and content scores using an equal-weight average. */
export function calculateCompositeScore(
  seoScore: number,
  contentScore: number,
): CompositeAnalysisScore {
  const normalizedSeoScore = clampScore(seoScore);
  const normalizedContentScore = clampScore(contentScore);

  return {
    seoScore: normalizedSeoScore,
    contentScore: normalizedContentScore,
    compositeScore:
      Math.round(((normalizedSeoScore + normalizedContentScore) / 2) * 10) /
      10,
  };
}

/** Analyze and score one already-scraped page without mutating PageData. */
export function analyzeSeo(
  page: PageData,
  brandTerms: readonly string[] = [],
): SeoAnalysis {
  const audit = analyzeSeoAudit(page, brandTerms);
  return {
    ...audit,
    ...calculateSeoScore(audit),
  };
}

/** Aggregate and score content from already-scraped pages. */
export function analyzeContent(pages: readonly PageData[]): ContentAnalytics {
  const audit = analyzeContentAudit(pages);
  return {
    ...audit,
    ...calculateContentScore(audit),
  };
}
