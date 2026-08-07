/** A single audited title or meta-description field. */
export interface MetadataAudit {
  /** Normalized field text. */
  text: string;
  /** Character count after trimming surrounding whitespace. */
  length: number;
  /** Whitespace-delimited word count. */
  wordCount: number;
  /** Whether the field falls inside the recommended length range. */
  optimalLength: boolean;
}

/** Audit details that are specific to a page title. */
export interface TitleAudit extends MetadataAudit {
  /** Whether one of the caller-supplied brand terms appears in the title. */
  hasBrand: boolean;
}

/** One heading from the scraped page. */
export interface HeadingAuditItem {
  /** Heading level from 1 through 6. */
  level: number;
  /** Trimmed heading text. */
  text: string;
  /** Character count of the trimmed text. */
  length: number;
  /** Whitespace-delimited word count. */
  wordCount: number;
}

/** Audit of a page's complete heading structure. */
export interface HeadingAudit {
  /** Audited headings in document order. */
  items: HeadingAuditItem[];
  /** Number of H1 headings. */
  h1Count: number;
  /** Total number of H1-H6 headings. */
  totalHeadings: number;
  /** Whether there is one H1 and no heading level is skipped. */
  hasProperHierarchy: boolean;
  /** Heading levels that are absent between the lowest and highest used levels. */
  skippedLevels: number[];
}

/** A counted word and its density among meaningful words. */
export interface KeywordFrequency {
  term: string;
  count: number;
  density: number;
}

/** A counted multi-word phrase. */
export interface PhraseFrequency {
  phrase: string;
  count: number;
}

/** Keyword and key-phrase statistics for page text. */
export interface KeywordDensityAnalysis {
  /** Number of non-stop-words longer than two characters. */
  totalWords: number;
  topKeywords: KeywordFrequency[];
  topBigrams: PhraseFrequency[];
  topTrigrams: PhraseFrequency[];
}

/** SEO-relevant facts about one scraped image. */
export interface ImageAltAuditItem {
  src: string;
  alt: string;
  /** True only when useful, non-whitespace alt text is present. */
  hasAlt: boolean;
  altLength: number;
}

/** Aggregate alternative-text coverage for a page. */
export interface ImageAltAudit {
  totalImages: number;
  imagesWithAlt: number;
  imagesWithoutAlt: number;
  /** First ten images, matching the compact Python report. */
  images: ImageAltAuditItem[];
}

/** SEO-relevant facts about one scraped link. */
export interface LinkAuditItem {
  url: string;
  anchorText: string;
  anchorLength: number;
  isInternal: boolean;
  /** Hostname for absolute external links. */
  domain?: string;
}

/** Aggregate internal and external link details. */
export interface LinkAnalysis {
  internalLinks: LinkAuditItem[];
  externalLinks: LinkAuditItem[];
}

/** Flesch Reading Ease details for a text sample. */
export interface ReadabilityMetrics {
  fleschScore: number;
  gradeLevel:
    | 'Unknown'
    | '5th grade'
    | '6th grade'
    | '7th grade'
    | '8th-9th grade'
    | '10th-12th grade'
    | 'College level'
    | 'Graduate level';
  averageSentenceLength: number;
  averageSyllablesPerWord: number;
  sentenceCount: number;
  wordCount: number;
}

/** A score plus the diagnostic messages that explain it. */
export interface AnalysisScore {
  score: number;
  issues: string[];
  recommendations: string[];
}

/** SEO facts for one already-scraped page, before scoring. */
export interface SeoAudit {
  url: string;
  title: TitleAudit;
  metaDescription: MetadataAudit;
  headings: HeadingAudit;
  wordCount: number;
  keywordDensity: KeywordDensityAnalysis;
  links: LinkAnalysis;
  images: ImageAltAudit;
  readability: ReadabilityMetrics;
}

/** Complete scored SEO analysis for one already-scraped page. */
export interface SeoAnalysis extends SeoAudit, AnalysisScore {}

/** A counted content word. */
export interface WordFrequency {
  word: string;
  count: number;
}

/** A postal address recognized in page text. */
export interface AddressMatch {
  city: string;
  state: string;
  postalCode: string;
  fullText: string;
}

/** Text statistics and contact details for one text sample. */
export interface TextContentAnalysis {
  wordCount: number;
  characterCount: number;
  lineCount: number;
  sentenceCount: number;
  averageSentenceLength: number;
  topWords: WordFrequency[];
  phoneNumbers: string[];
  emailAddresses: string[];
  urls: string[];
  addresses: AddressMatch[];
  readabilityScore: number;
}

/** Site-level content facts aggregated from scraped pages, before scoring. */
export interface ContentSummary {
  pagesAnalyzed: number;
  totalWords: number;
  totalCharacters: number;
  averageReadability: number;
  averageSentenceLength: number;
  topWords: WordFrequency[];
  phoneNumbers: string[];
  emailAddresses: string[];
  urls: string[];
  addresses: AddressMatch[];
}

/** Site-level content facts and human-readable observations. */
export interface ContentAudit extends ContentSummary {
  insights: string[];
}

/** Complete scored content analytics for scraped pages. */
export interface ContentAnalytics extends ContentAudit, AnalysisScore {}

/** The combined result of SEO and content scoring. */
export interface CompositeAnalysisScore {
  seoScore: number;
  contentScore: number;
  /** Equal-weight average of the SEO and content scores. */
  compositeScore: number;
}
