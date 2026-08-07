import * as fs from 'fs';
import * as path from 'path';
import * as https from 'https';
import * as http from 'http';
import type { AssetDownloadResult, InlineSvg } from '../types';

/**
 * Default timeout for asset downloads (5 seconds)
 */
const DEFAULT_TIMEOUT = 5000;

/**
 * Default maximum asset size (50 MB).
 *
 * Raised from 10 MB: now that discovery selects the highest-resolution variant
 * rather than whatever the browser rendered, genuine originals routinely exceed
 * the old ceiling and were being silently rejected.
 */
const DEFAULT_MAX_SIZE = 50 * 1024 * 1024;

/**
 * Sanitize a filename by removing/replacing invalid characters
 */
export function sanitizeFilename(filename: string): string {
  // Get the base name from URL path
  let sanitized = filename
    .split('/')
    .filter(part => part.length > 0)
    .pop() || 'unnamed';

  // Remove query string and hash
  sanitized = sanitized.split('?')[0].split('#')[0];

  // Replace invalid characters
  sanitized = sanitized.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');

  // Remove leading/trailing dots and spaces
  sanitized = sanitized.replace(/^[\s.]+|[\s.]+$/g, '');

  // Limit length
  if (sanitized.length > 200) {
    const ext = path.extname(sanitized);
    sanitized = sanitized.substring(0, 200 - ext.length) + ext;
  }

  return sanitized || 'unnamed';
}

/**
 * Get a unique filename by appending a number if needed
 */
export function getUniqueFilename(dir: string, filename: string): string {
  let uniqueName = filename;
  let counter = 1;
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);

  while (fs.existsSync(path.join(dir, uniqueName))) {
    uniqueName = `${base}_${counter}${ext}`;
    counter++;
  }

  return uniqueName;
}

/**
 * Download an asset from a URL to a local file
 */
export async function downloadAsset(
  url: string,
  destDir: string,
  options: {
    timeout?: number;
    maxSize?: number;
    baseUrl?: string;
  } = {}
): Promise<AssetDownloadResult> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  const maxSize = options.maxSize ?? DEFAULT_MAX_SIZE;

  try {
    // Resolve relative URLs
    let resolvedUrl = url;
    if (url.startsWith('//')) {
      resolvedUrl = 'https:' + url;
    } else if (url.startsWith('/') && options.baseUrl) {
      const base = new URL(options.baseUrl);
      resolvedUrl = `${base.protocol}//${base.host}${url}`;
    } else if (!url.startsWith('http') && options.baseUrl) {
      resolvedUrl = new URL(url, options.baseUrl).href;
    }

    // Skip data URLs - they're embedded
    if (resolvedUrl.startsWith('data:')) {
      return {
        url,
        success: false,
        error: 'Skipped data URL (embedded content)',
      };
    }

    // Validate URL
    const parsedUrl = new URL(resolvedUrl);

    // Ensure destination directory exists
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    // Get filename and ensure it's unique
    const rawFilename = sanitizeFilename(parsedUrl.pathname);
    const filename = getUniqueFilename(destDir, rawFilename);
    const localPath = path.join(destDir, filename);

    // Download the file
    const size = await downloadFile(resolvedUrl, localPath, timeout, maxSize);

    return {
      url,
      localPath,
      success: true,
      size,
    };
  } catch (error) {
    return {
      url,
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Download a file using native HTTP/HTTPS modules
 */
function downloadFile(
  url: string,
  destPath: string,
  timeout: number,
  maxSize: number,
  redirectCount = 0
): Promise<number> {
  const MAX_REDIRECTS = 5;

  return new Promise((resolve, reject) => {
    if (redirectCount >= MAX_REDIRECTS) {
      reject(new Error(`Too many redirects (max: ${MAX_REDIRECTS})`));
      return;
    }

    const parsedUrl = new URL(url);
    const httpModule = parsedUrl.protocol === 'https:' ? https : http;

    const request = httpModule.get(url, (response) => {
      // Handle redirects
      if (response.statusCode === 301 || response.statusCode === 302 || response.statusCode === 307 || response.statusCode === 308) {
        const redirectUrl = response.headers.location;
        if (redirectUrl) {
          // Consume response body to free socket
          response.resume();
          downloadFile(redirectUrl, destPath, timeout, maxSize, redirectCount + 1)
            .then(resolve)
            .catch(reject);
          return;
        }
      }

      // Check for successful response
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode}`));
        return;
      }

      // Check content length if available
      const contentLength = parseInt(response.headers['content-length'] || '0', 10);
      if (contentLength > maxSize) {
        response.resume();
        reject(new Error(`File too large: ${contentLength} bytes (max: ${maxSize})`));
        return;
      }

      let downloadedSize = 0;
      const chunks: Buffer[] = [];

      response.on('data', (chunk: Buffer) => {
        downloadedSize += chunk.length;
        if (downloadedSize > maxSize) {
          response.destroy();
          request.destroy();
          reject(new Error(`File too large: exceeded ${maxSize} bytes`));
          return;
        }
        chunks.push(chunk);
      });

      response.on('end', () => {
        try {
          const buffer = Buffer.concat(chunks);
          fs.writeFileSync(destPath, buffer);
          resolve(buffer.length);
        } catch (error) {
          reject(error);
        }
      });

      response.on('error', reject);
    });

    // Set timeout on the request
    request.setTimeout(timeout, () => {
      request.destroy();
      reject(new Error(`Download timed out after ${timeout}ms`));
    });

    request.on('error', reject);
  });
}

/**
 * Download multiple assets in parallel with a concurrency limit
 */
export async function downloadAssets(
  urls: string[],
  destDir: string,
  options: {
    timeout?: number;
    maxSize?: number;
    baseUrl?: string;
    concurrency?: number;
    onProgress?: (completed: number, total: number, result: AssetDownloadResult) => void;
  } = {}
): Promise<AssetDownloadResult[]> {
  const concurrency = options.concurrency ?? 5;
  const results: AssetDownloadResult[] = [];
  let completed = 0;

  // Create batches
  for (let i = 0; i < urls.length; i += concurrency) {
    const batch = urls.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(url => downloadAsset(url, destDir, options))
    );

    for (const result of batchResults) {
      results.push(result);
      completed++;
      if (options.onProgress) {
        options.onProgress(completed, urls.length, result);
      }
    }
  }

  return results;
}

/**
 * Write inline SVGs to disk.
 *
 * Inline SVGs have no URL, so they bypass the download path entirely. Named
 * from their accessible label where one exists, falling back to document order.
 */
export function writeInlineSvgs(svgs: InlineSvg[], destDir: string): AssetDownloadResult[] {
  if (svgs.length === 0) return [];

  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  return svgs.map((svg) => {
    const slug =
      svg.label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .substring(0, 60) || `inline-${svg.index}`;

    const filename = getUniqueFilename(destDir, `${slug}.svg`);
    const localPath = path.join(destDir, filename);

    try {
      fs.writeFileSync(localPath, svg.markup, 'utf8');
      return {
        url: `inline-svg:${svg.index}`,
        localPath,
        success: true,
        size: Buffer.byteLength(svg.markup, 'utf8'),
      };
    } catch (error) {
      return {
        url: `inline-svg:${svg.index}`,
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  });
}

/**
 * Format bytes to human-readable string
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}
