import sharp from 'sharp';

/**
 * Smaller WebP copies of an uploaded image (G-10, OG-PERF-01, 2026-12-09).
 *
 * Phones were downloading product originals (median 144 KB, p90 949 KB, max
 * 4.3 MB) for 180-px tiles. Each upload now also gets:
 *   • `thumb`  — 400 px wide: cards, lists, gallery thumbnails, admin tables;
 *   • `medium` — 1200 px wide: the product page's main image, og:image.
 *
 * Rules (owner, 2026-12-09):
 *   • the original is never modified, moved or deleted — zoom keeps it;
 *   • never upscale: a variant is at most the original's width;
 *   • EXIF orientation is applied, all metadata (EXIF/GPS/ICC) is stripped;
 *   • a variant that would not be smaller than the original is not kept
 *     (the client then simply uses the original);
 *   • a failure here never fails an upload — the original stays usable.
 *
 * [CRITICAL] The width is part of the file name (`<uuid>.thumb400.webp`):
 * uploads are served `immutable` for 30 days, so a future change of size or
 * quality must write a NEW name, never overwrite an existing one.
 */
export const IMAGE_VARIANT_SPECS = [
  { name: 'thumb', width: 400 },
  { name: 'medium', width: 1200 },
] as const;

export type ImageVariantName = (typeof IMAGE_VARIANT_SPECS)[number]['name'];

export const WEBP_QUALITY = 80;

/**
 * Decoding bound. The upload limit is 5 MB, but a small PNG can still declare
 * a huge canvas (decompression bomb). 40 MP covers any real phone photo.
 */
export const MAX_INPUT_PIXELS = 40_000_000;

export interface GeneratedVariant {
  name: ImageVariantName;
  buffer: Buffer;
  width: number;
  height: number;
}

// One small VPS: no libvips operation cache, and one image at a time per call.
sharp.cache(false);

/**
 * Builds the variants of one image. Throws if the bytes cannot be decoded —
 * callers catch and fall back to the original.
 */
export async function generateImageVariants(original: Buffer): Promise<GeneratedVariant[]> {
  const options = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' as const };
  const meta = await sharp(original, options).metadata();
  if (!meta.width || !meta.height) throw new Error('image has no dimensions');
  // Orientations 5–8 swap width and height once applied.
  const rotated = (meta.orientation ?? 1) >= 5;
  const sourceWidth = rotated ? meta.height : meta.width;

  const variants: GeneratedVariant[] = [];
  for (const spec of IMAGE_VARIANT_SPECS) {
    const width = Math.min(spec.width, sourceWidth);
    // A larger spec on a small image would repeat the previous variant's size.
    if (variants.some((v) => v.width === width)) continue;
    const { data, info } = await sharp(original, options)
      .rotate() // EXIF orientation; output carries no metadata (sharp's default)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });
    // Same size and no saving: the original is the better file to serve.
    if (width === sourceWidth && data.byteLength >= original.byteLength) continue;
    variants.push({ name: spec.name, buffer: data, width: info.width, height: info.height });
  }
  return variants;
}

/** `product/2026/12/<uuid>.jpg` → `product/2026/12/<uuid>.thumb400.webp`. */
export function variantStorageKey(originalKey: string, name: ImageVariantName): string {
  const spec = IMAGE_VARIANT_SPECS.find((s) => s.name === name)!;
  const slash = originalKey.lastIndexOf('/');
  const dot = originalKey.lastIndexOf('.');
  const base = dot > slash ? originalKey.slice(0, dot) : originalKey;
  return `${base}.${spec.name}${spec.width}.webp`;
}
