import type { ReadabilityMetrics } from './types';

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
const WORD_PATTERN = /[\p{L}\p{N}_]+/gu;

function roundTo(value: number, decimalPlaces: number): number {
  const multiplier = 10 ** decimalPlaces;
  return Math.round((value + Number.EPSILON) * multiplier) / multiplier;
}

function getGradeLevel(score: number): ReadabilityMetrics['gradeLevel'] {
  if (score >= 90) return '5th grade';
  if (score >= 80) return '6th grade';
  if (score >= 70) return '7th grade';
  if (score >= 60) return '8th-9th grade';
  if (score >= 50) return '10th-12th grade';
  if (score >= 30) return 'College level';
  return 'Graduate level';
}

function clampFleschScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

/**
 * Count vowel groups as an approximation of the syllables in an English word.
 *
 * This intentionally preserves the Python oracle's simple algorithm: adjacent
 * vowels count once and a trailing silent `e` is removed when possible.
 */
export function countSyllables(word: string): number {
  const normalizedWord = word.toLowerCase();
  let syllableCount = 0;
  let previousCharacterWasVowel = false;

  for (const character of normalizedWord) {
    const isVowel = VOWELS.has(character);
    if (isVowel && !previousCharacterWasVowel) {
      syllableCount += 1;
    }
    previousCharacterWasVowel = isVowel;
  }

  if (normalizedWord.endsWith('e') && syllableCount > 1) {
    syllableCount -= 1;
  }

  return Math.max(1, syllableCount);
}

/**
 * Calculate the rounded SEO readability metrics used by the Python analyzer.
 *
 * Unicode-aware word tokenization is the one intentional improvement over the
 * Python HTML-regex path: PageData already contains decoded, visible text, so
 * accented words are analyzed instead of being split or discarded.
 */
export function calculateReadability(text: string): ReadabilityMetrics {
  const sentences = text
    .split(/[.!?]+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  const words = text.match(WORD_PATTERN) ?? [];

  if (sentences.length === 0 || words.length === 0) {
    return {
      fleschScore: 0,
      gradeLevel: 'Unknown',
      averageSentenceLength: 0,
      averageSyllablesPerWord: 0,
      sentenceCount: sentences.length,
      wordCount: words.length,
    };
  }

  const averageSentenceLength = words.length / sentences.length;
  const totalSyllables = words.reduce(
    (sum, word) => sum + countSyllables(word),
    0,
  );
  const averageSyllablesPerWord = totalSyllables / words.length;
  const rawScore =
    206.835 -
    1.015 * averageSentenceLength -
    84.6 * averageSyllablesPerWord;
  const fleschScore = clampFleschScore(rawScore);

  return {
    fleschScore: roundTo(fleschScore, 1),
    gradeLevel: getGradeLevel(fleschScore),
    averageSentenceLength: roundTo(averageSentenceLength, 1),
    averageSyllablesPerWord: roundTo(averageSyllablesPerWord, 1),
    sentenceCount: sentences.length,
    wordCount: words.length,
  };
}

/**
 * Calculate the unrounded readability score used by content analytics.
 *
 * Unlike {@link calculateReadability}, this function deliberately counts the
 * trailing segment produced by sentence splitting. That quirk is retained so
 * existing Python content-analytics results remain a valid comparison oracle.
 */
export function calculateReadabilityScore(text: string): number {
  if (text.length === 0) return 0;

  const trimmedText = text.trim();
  const words = trimmedText.length > 0 ? trimmedText.split(/\s+/u) : [];
  const sentences = text.split(/[.!?]+/u);

  if (words.length === 0 || sentences.length === 0) return 0;

  const averageWordsPerSentence = words.length / sentences.length;
  const averageSyllablesPerWord =
    words.reduce((sum, word) => sum + countSyllables(word), 0) / words.length;
  const score =
    206.835 -
    1.015 * averageWordsPerSentence -
    84.6 * averageSyllablesPerWord;

  return clampFleschScore(score);
}
