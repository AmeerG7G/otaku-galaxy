import type { ImageVariant, ImageVariants } from './types';

/**
 * Turns an API media reference into a URL the browser can load.
 *
 * The API stores one relative representation (`/uploads/...`, migration 021)
 * and every client resolves it against the media origin it knows — the same
 * rule as the app's `resolveMediaUrl`. Absolute http(s) URLs pass through.
 * Anything else (javascript:, data:, protocol-relative) is dropped.
 */
export function resolveMediaUrl(reference: string | null | undefined, origin: string): string | null {
  const raw = reference?.trim();
  if (!raw) return null;
  if (raw.startsWith('https://') || raw.startsWith('http://')) return raw;
  if (raw.startsWith('/uploads/')) return `${origin.replace(/\/+$/, '')}${raw}`;
  return null;
}

/**
 * Resolves the API's variant map (G-10) the same way as the images it
 * describes: keys and variant URLs become loadable URLs; anything that does not
 * resolve is dropped (the image then falls back to its original).
 */
export function resolveImageVariants(
  map: Record<string, ImageVariants> | null | undefined,
  origin: string,
): Record<string, ImageVariants> {
  const resolved: Record<string, ImageVariants> = {};
  if (!map || typeof map !== 'object') return resolved;
  for (const [reference, variants] of Object.entries(map)) {
    const key = resolveMediaUrl(reference, origin);
    if (!key || !variants || typeof variants !== 'object') continue;
    const entry: ImageVariants = {};
    for (const name of ['thumb', 'medium'] as const) {
      const variant = resolveVariant(variants[name], origin);
      if (variant) entry[name] = variant;
    }
    if (entry.thumb || entry.medium) resolved[key] = entry;
  }
  return resolved;
}

function resolveVariant(variant: ImageVariant | undefined, origin: string): ImageVariant | null {
  const url = resolveMediaUrl(variant?.url, origin);
  if (!url || !variant) return null;
  return { url, width: variant.width, height: variant.height };
}

/**
 * The URL to load for `url` at a given use, falling back to the original:
 *   • `thumb`  — product cards, gallery thumbnails;
 *   • `medium` — the product page's main image, link previews (og:image).
 * A missing `medium` uses the original (a small image has none), never the
 * blurrier `thumb`. Zoom and JSON-LD use the original `url` itself.
 */
export function imageFor(
  url: string,
  variants: Record<string, ImageVariants> | null | undefined,
  size: keyof ImageVariants,
): string {
  return variants?.[url]?.[size]?.url ?? url;
}
