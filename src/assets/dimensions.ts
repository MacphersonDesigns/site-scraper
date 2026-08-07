/**
 * Intrinsic image dimensions, read from file headers.
 *
 * Dimensions drive variant ranking and are recorded in the manifest, so they
 * must come from the bytes rather than from whatever the page claimed. Header
 * parsing avoids a dependency and never decodes pixel data, so it stays cheap
 * on multi-megabyte originals.
 *
 * Covers PNG, JPEG, GIF, WebP, BMP, and SVG — everything observed across the
 * sample sites. Unknown formats return undefined rather than guessing.
 */

export interface Dimensions {
  width: number;
  height: number;
}

/**
 * Read dimensions from an image buffer, or undefined if unsupported/malformed.
 */
export function readDimensions(buffer: Buffer): Dimensions | undefined {
  // Each reader below enforces its own minimum length; a blanket guard here
  // would reject short-but-valid headers (a GIF descriptor is only 10 bytes).
  if (buffer.length === 0) return undefined;

  return (
    readPng(buffer) ??
    readGif(buffer) ??
    readWebp(buffer) ??
    readBmp(buffer) ??
    readJpeg(buffer) ??
    readSvg(buffer)
  );
}

/**
 * PNG: an 8-byte signature followed by the IHDR chunk, whose width and height
 * are big-endian 32-bit values at offsets 16 and 20.
 */
function readPng(buffer: Buffer): Dimensions | undefined {
  const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24) return undefined;
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) return undefined;
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') return undefined;

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

/**
 * GIF: 'GIF87a' or 'GIF89a', then little-endian 16-bit logical screen size.
 */
function readGif(buffer: Buffer): Dimensions | undefined {
  if (buffer.length < 10) return undefined;
  const header = buffer.subarray(0, 6).toString('ascii');
  if (header !== 'GIF87a' && header !== 'GIF89a') return undefined;

  return {
    width: buffer.readUInt16LE(6),
    height: buffer.readUInt16LE(8),
  };
}

/**
 * BMP: 'BM', then little-endian 32-bit dimensions in the DIB header.
 * Height may be negative for top-down bitmaps.
 */
function readBmp(buffer: Buffer): Dimensions | undefined {
  if (buffer.length < 26) return undefined;
  if (buffer.subarray(0, 2).toString('ascii') !== 'BM') return undefined;

  return {
    width: buffer.readInt32LE(18),
    height: Math.abs(buffer.readInt32LE(22)),
  };
}

/**
 * WebP: a RIFF container with a 'WEBP' form type and one of three chunk
 * layouts — lossy (VP8 ), lossless (VP8L), or extended (VP8X).
 */
function readWebp(buffer: Buffer): Dimensions | undefined {
  if (buffer.length < 30) return undefined;
  if (buffer.subarray(0, 4).toString('ascii') !== 'RIFF') return undefined;
  if (buffer.subarray(8, 12).toString('ascii') !== 'WEBP') return undefined;

  const chunk = buffer.subarray(12, 16).toString('ascii');

  if (chunk === 'VP8 ') {
    // Lossy: 3-byte start code at offset 23, then 14-bit dimensions.
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return undefined;
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }

  if (chunk === 'VP8L') {
    // Lossless: 0x2f signature, then 14-bit width and height minus one.
    if (buffer[20] !== 0x2f) return undefined;
    const bits = buffer.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }

  if (chunk === 'VP8X') {
    // Extended: 24-bit canvas size minus one, little endian.
    const width = buffer.readUIntLE(24, 3) + 1;
    const height = buffer.readUIntLE(27, 3) + 1;
    return { width, height };
  }

  return undefined;
}

/**
 * JPEG: walk the marker segments to a Start-Of-Frame, which carries the
 * dimensions. Scanning is required because SOF position varies with the number
 * of EXIF, ICC, and comment segments preceding it.
 */
function readJpeg(buffer: Buffer): Dimensions | undefined {
  if (buffer.length < 4) return undefined;
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return undefined;

  let offset = 2;

  while (offset < buffer.length - 9) {
    if (buffer[offset] !== 0xff) {
      offset++;
      continue;
    }

    const marker = buffer[offset + 1];

    // Padding and standalone markers carry no length field.
    if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2;
      continue;
    }

    // Start-Of-Frame markers, excluding DHT (C4), JPG (C8) and DAC (CC).
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

    if (isSof) {
      if (offset + 9 > buffer.length) return undefined;
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }

    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2) return undefined;
    offset += 2 + segmentLength;
  }

  return undefined;
}

/**
 * SVG: prefer explicit width/height attributes, falling back to the viewBox.
 * Percentage and unitless-with-units values are ignored — they describe layout,
 * not intrinsic size.
 */
function readSvg(buffer: Buffer): Dimensions | undefined {
  const head = buffer.subarray(0, Math.min(buffer.length, 2048)).toString('utf8');
  if (!/<svg[\s>]/i.test(head)) return undefined;

  const attr = (name: string): number | undefined => {
    const match = new RegExp(`\\b${name}\\s*=\\s*["']([0-9.]+)(?:px)?["']`, 'i').exec(head);
    return match ? Math.round(parseFloat(match[1])) : undefined;
  };

  const width = attr('width');
  const height = attr('height');
  if (width && height) return { width, height };

  const viewBox = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(
    head,
  );
  if (viewBox) {
    return {
      width: Math.round(parseFloat(viewBox[1])),
      height: Math.round(parseFloat(viewBox[2])),
    };
  }

  return undefined;
}

/**
 * Best-effort MIME type from a buffer's magic bytes, falling back to the URL
 * extension. Content-Type headers are unreliable on CDNs that serve everything
 * as `application/octet-stream`.
 */
export function detectMimeType(buffer: Buffer, url?: string): string {
  if (readPng(buffer)) return 'image/png';
  if (readGif(buffer)) return 'image/gif';
  if (readBmp(buffer)) return 'image/bmp';

  if (buffer.length >= 12 && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.subarray(4, 12).toString('ascii').startsWith('ftypavif')) {
    return 'image/avif';
  }
  if (/<svg[\s>]/i.test(buffer.subarray(0, 1024).toString('utf8'))) return 'image/svg+xml';
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';

  const extension = url?.split('?')[0].split('#')[0].split('.').pop()?.toLowerCase();
  const byExtension: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    pdf: 'application/pdf',
    mp4: 'video/mp4',
    webm: 'video/webm',
  };

  return (extension && byExtension[extension]) || 'application/octet-stream';
}
