import { describe, expect, it } from 'vitest';
import {
  calculateReadability,
  calculateReadabilityScore,
  countSyllables,
} from '../src/analysis/readability';
import type { ReadabilityMetrics } from '../src/analysis/types';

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
