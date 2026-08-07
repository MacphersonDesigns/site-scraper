/**
 * Configuration options for the site scraper
 */
export interface ScraperConfig {
  /** Base URL to start crawling from */
  baseUrl: string;
  /** Maximum number of pages to crawl (0 for unlimited) */
  maxPages?: number;
  /** Directory to save screenshots */
  screenshotDir?: string;
  /** Directory to save output reports */
  outputDir?: string;
  /** Request delay in milliseconds between pages */
  delay?: number;
  /** Screenshot quality (0-100) for JPEG format */
  screenshotQuality?: number;
  /** Whether to capture full page screenshots */
  fullPageScreenshots?: boolean;
  /** Viewport width for screenshots */
  viewportWidth?: number;
  /** Viewport height for screenshots */
  viewportHeight?: number;
  /** Disable CSS/JS animations before screenshots (default: true) */
  disableAnimations?: boolean;
  /** Download all page assets (images, CSS, JS) */
  downloadAssets?: boolean;
  /** Download only images (default: true when downloadAssets is true) */
  downloadImages?: boolean;
  /** Download CSS files */
  downloadCSS?: boolean;
  /** Download JS files */
  downloadJS?: boolean;
  /** Timeout for asset downloads in milliseconds (default: 5000) */
  assetTimeout?: number;
  /** Maximum asset size in bytes (default: 50MB) */
  maxAssetSize?: number;
  /** Show verbose logging output */
  verbose?: boolean;
}

/**
 * Extracted link information
 */
export interface LinkInfo {
  /** Link text content */
  text: string;
  /** Link href attribute */
  href: string;
  /** Whether link is internal or external */
  isInternal: boolean;
}

/**
 * How an asset was found on the page.
 */
export type AssetDiscoveryMethod =
  | 'img'
  | 'picture-source'
  | 'lazy-attr'
  | 'css-background'
  | 'video-poster'
  | 'media-source'
  | 'inline-svg'
  | 'favicon'
  | 'meta-og';

/**
 * One resolution variant of an image, as advertised by the page.
 */
export interface ImageCandidate {
  /** Absolute URL of this variant */
  url: string;
  /** Width in pixels, from a srcset `w` descriptor */
  width?: number;
  /** Pixel density, from a srcset `x` descriptor */
  density?: number;
}

/**
 * Raw image facts collected inside the browser context.
 *
 * Deliberately dumb: the page collects observations, and `src/assets/discovery.ts`
 * does all interpretation, so the parsing logic stays unit testable.
 */
export interface RawImageRecord {
  /** Rendered/absolute URL, where the element has one */
  src?: string;
  /** Raw `srcset` attribute value, unparsed */
  srcset?: string;
  /** Raw `srcset` values from sibling `<source>` elements in a `<picture>` */
  sourceSrcsets?: string[];
  /** URLs from lazy-loading attributes (`data-src`, `data-lazy-src`, …) */
  lazyUrls?: string[];
  /** Any other URLs associated with this element (CSS backgrounds, posters) */
  extraUrls?: string[];
  /** Alt text, where applicable */
  alt?: string;
  /** Intrinsic width of the variant the browser actually decoded */
  naturalWidth?: number;
  /** Intrinsic height of the variant the browser actually decoded */
  naturalHeight?: number;
  /** Layout width of the element, used to score density descriptors */
  renderedWidth?: number;
  /** How this record was found */
  method: AssetDiscoveryMethod;
}

/**
 * Extracted image information
 */
export interface ImageInfo {
  /**
   * URL of the highest-resolution variant found.
   *
   * This is what gets downloaded. It is not necessarily what the browser
   * displayed — see `renderedSrc`.
   */
  src: string;
  /** Image alt text */
  alt: string;
  /** Image width (if available) */
  width?: number;
  /** Image height (if available) */
  height?: number;
  /** Every variant discovered, when more than one was advertised */
  candidates?: ImageCandidate[];
  /** How this image was found */
  discoveredBy?: AssetDiscoveryMethod;
  /**
   * What the browser actually rendered, when a higher-resolution variant was
   * chosen instead. Present only when it differs from `src`.
   */
  renderedSrc?: string;
}

/**
 * Where an asset URL came from.
 *
 * Ordered by trustworthiness for variant selection: a companion-plugin asset is
 * a true filesystem original, REST gives the media-library upload, network
 * interception sees what the browser actually fetched, and DOM discovery infers
 * from markup.
 */
export type AssetSource = 'plugin' | 'rest' | 'network' | 'dom';

/**
 * Identity used to decide whether two URLs describe the same underlying asset.
 *
 * Split into key and scope because CMS derivatives do not always live beside
 * their original — Elementor writes optimized copies to
 * `/uploads/elementor/thumbs/` while the source sits under `/uploads/YYYY/MM/`.
 * Matching on basename alone would wrongly merge same-named uploads from
 * different months; matching on full path would never collapse those thumbs.
 */
export interface CanonicalIdentity {
  /** Normalized basename, lowercased, with derivative markers removed */
  key: string;
  /** Directory the URL lives in, or '*' when it is a known derivative location */
  scope: string;
  /** Whether the URL is provably a generated derivative rather than a source */
  isDerivative: boolean;
}

/**
 * A candidate file that may become the stored asset for one canonical identity.
 */
export interface AssetCandidate {
  /** Absolute URL */
  url: string;
  /** Which discovery source produced it */
  source: AssetSource;
  /** Known or inferred pixel width */
  width?: number;
  /** Known or inferred pixel height */
  height?: number;
  /** Byte size, when known ahead of download (e.g. from a HEAD probe) */
  bytes?: number;
  /** Alt text, where the source carried one */
  alt?: string;
  /** Pages that referenced this asset */
  referencedBy?: string[];
}

/**
 * A variant that was discovered but rejected in favour of a better copy.
 * Kept so it is auditable which derivatives were passed over.
 */
export interface RejectedVariant {
  url: string;
  width?: number;
  height?: number;
}

/**
 * One asset as written to disk, keyed by the hash of its content.
 */
export interface StoredAsset {
  /** Content hash, `sha256:<hex>` — the identity of the stored bytes */
  id: string;
  /** Path relative to the project directory */
  path: string;
  /** Filename with derivative markers removed */
  canonicalName: string;
  /** MIME type detected from the bytes */
  mime: string;
  /** Size on disk */
  bytes: number;
  /** Intrinsic width, read from the file header */
  width?: number;
  /** Intrinsic height, read from the file header */
  height?: number;
  /** Which source supplied the winning copy */
  source: AssetSource;
  /** URL the stored bytes came from */
  originalUrl: string;
  /**
   * Whether this is the untouched upload. Only the companion plugin can
   * guarantee it — REST `source_url` is capped by `big_image_size_threshold`.
   */
  isTrueOriginal: boolean;
  /** Variants discovered but not stored */
  variants: RejectedVariant[];
  /** Best alt text found across every reference */
  alt: string;
  /** Pages that referenced this asset */
  referencedBy: string[];
}

/**
 * Index of every asset gathered for a project.
 */
export interface AssetManifest {
  project: string;
  baseUrl: string;
  generatedAt: string;
  /** Sources that contributed to this run */
  sources: AssetSource[];
  /** Aggregate counts, for reporting */
  stats: {
    totalAssets: number;
    totalBytes: number;
    duplicatesCollapsed: number;
    originalsRecovered: number;
  };
  assets: StoredAsset[];
}

/**
 * An SVG defined inline in the page markup.
 *
 * These have no URL to fetch — logos and icons authored this way are invisible
 * to a URL-based downloader and were previously lost.
 */
export interface InlineSvg {
  /** Serialized `<svg>` markup */
  markup: string;
  /** Accessible name or element id, used to name the output file */
  label: string;
  /** Rendered width in pixels */
  width?: number;
  /** Rendered height in pixels */
  height?: number;
  /** Document order, used as a filename fallback */
  index: number;
}

/**
 * Structural element information
 */
export interface StructuralElement {
  /** HTML tag name */
  tag: string;
  /** Element ID (if present) */
  id?: string;
  /** Element classes */
  classes: string[];
  /** Element text content */
  text?: string;
  /** Number of children */
  childCount: number;
}

/**
 * Detected technology/library information
 */
export interface TechnologyInfo {
  /** Technology name */
  name: string;
  /** Version (if detected) */
  version?: string;
  /** Category (framework, library, analytics, etc.) */
  category: string;
  /** Detection confidence (high, medium, low) */
  confidence: 'high' | 'medium' | 'low';
}

/**
 * Page data extracted from a single page
 */
export interface PageData {
  /** Page URL */
  url: string;
  /** Page title */
  title: string;
  /** Meta description */
  metaDescription?: string;
  /** All extracted text content */
  textContent: string;
  /** Extracted headings */
  headings: { level: number; text: string }[];
  /** Extracted links */
  links: LinkInfo[];
  /** Extracted images */
  images: ImageInfo[];
  /** SVGs defined inline in the markup (no URL to download) */
  inlineSvgs?: InlineSvg[];
  /** Structural elements */
  structure: StructuralElement[];
  /** Screenshot file path */
  screenshotPath?: string;
  /** Detected technologies (page-specific scripts) */
  technologies: TechnologyInfo[];
  /** HTTP status code */
  statusCode: number;
  /** Page load time in milliseconds */
  loadTime: number;
  /** Timestamp of when page was scraped */
  scrapedAt: string;
}

/**
 * Complete site report
 */
export interface SiteReport {
  /** Base URL that was scraped */
  baseUrl: string;
  /** Total pages scraped */
  totalPages: number;
  /** All page data */
  pages: PageData[];
  /** Site-wide detected technologies */
  technologies: TechnologyInfo[];
  /** Site structure (page hierarchy) */
  siteStructure: {
    url: string;
    title: string;
    children: string[];
  }[];
  /** Scrape start time */
  startTime: string;
  /** Scrape end time */
  endTime: string;
  /** Total duration in seconds */
  duration: number;
}

/**
 * Project status values
 */
export type ProjectStatus = 'idle' | 'running' | 'completed' | 'failed';

/**
 * Configuration for a scraping project
 */
export interface ProjectConfig {
  /** Unique project identifier */
  id: string;
  /** Human-readable project name */
  name: string;
  /** URLs to scrape */
  urls: string[];
  /** Maximum pages to crawl per URL (0 for unlimited) */
  maxPages?: number;
  /** Request delay in milliseconds */
  delay?: number;
  /** Whether to capture full page screenshots */
  fullPageScreenshots?: boolean;
  /** Viewport width for screenshots */
  viewportWidth?: number;
  /** Viewport height for screenshots */
  viewportHeight?: number;
  /** Scheduling cron expression (optional) */
  schedule?: string;
  /** Disable CSS/JS animations before screenshots (default: true) */
  disableAnimations?: boolean;
  /** Download all page assets (images, CSS, JS) */
  downloadAssets?: boolean;
  /** Download only images (default: true when downloadAssets is true) */
  downloadImages?: boolean;
  /** Download CSS files */
  downloadCSS?: boolean;
  /** Download JS files */
  downloadJS?: boolean;
  /** Timeout for asset downloads in milliseconds (default: 5000) */
  assetTimeout?: number;
  /** Maximum asset size in bytes (default: 50MB) */
  maxAssetSize?: number;
  /** Show verbose logging output */
  verbose?: boolean;
  /** Date when project was created */
  createdAt: string;
  /** Date when project was last updated */
  updatedAt: string;
}

/**
 * Project status and metadata
 */
export interface Project extends ProjectConfig {
  /** Current status of the project */
  status: ProjectStatus;
  /** Progress percentage (0-100) */
  progress: number;
  /** Error message if status is 'failed' */
  error?: string;
  /** Last run timestamp */
  lastRun?: string;
  /** Report from last completed run */
  lastReport?: SiteReport;
}

/**
 * Configuration options for the site cloner
 */
export interface ClonerConfig {
  /** URL of the website to clone */
  url: string;
  /** Output directory for cloned files (default: ./cloned-sites/<hostname>) */
  outputDir?: string;
  /** Whether to download images (default: true) */
  downloadImages?: boolean;
  /** Whether to download CSS files (default: true) */
  downloadCss?: boolean;
  /** Whether to download JavaScript files (default: true) */
  downloadJs?: boolean;
  /** Timeout for page load in milliseconds (default: 30000) */
  timeout?: number;
}

/**
 * Information about a downloaded asset
 */
export interface ClonedAsset {
  /** Original URL of the asset */
  originalUrl: string;
  /** Local file path where asset was saved */
  localPath: string;
  /** Type of asset (html, css, js, image) */
  type: 'html' | 'css' | 'js' | 'image';
  /** Size in bytes */
  size: number;
}

/**
 * Result of a site cloning operation
 */
export interface CloneResult {
  /** URL that was cloned */
  url: string;
  /** Output directory where files were saved */
  outputDir: string;
  /** HTML file path */
  htmlPath: string;
  /** List of all downloaded assets */
  assets: ClonedAsset[];
  /** Total number of assets downloaded */
  totalAssets: number;
  /** Total size in bytes */
  totalSize: number;
  /** Cloning start time */
  startTime: string;
  /** Cloning end time */
  endTime: string;
  /** Duration in seconds */
  duration: number;
  /** Any errors encountered during cloning */
  errors: string[];
}

/**
 * Result of an asset download attempt
 */
export interface AssetDownloadResult {
  /** Original URL of the asset */
  url: string;
  /** Local file path where asset was saved */
  localPath?: string;
  /** Whether the download was successful */
  success: boolean;
  /** Error message if download failed */
  error?: string;
  /** Size of downloaded file in bytes */
  size?: number;
}

/**
 * Detailed progress information
 */
export interface ProgressDetails {
  /** Current status of the operation */
  status: 'scraping' | 'downloading_assets' | 'completed' | 'failed';
  /** Current URL being processed */
  url?: string;
  /** Current action being performed */
  action?: string;
  /** Details about the current action */
  details?: string;
  /** Timestamp of this progress update */
  timestamp: string;
}
