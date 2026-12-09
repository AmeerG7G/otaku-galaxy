import { cache } from 'react';
import { apiFetch } from './api';
import { playStoreUrl } from './app-link';
import { toAppPromo, type AppPromo } from './app-promo';
import { mediaOrigin } from './config';
import { LISTING_PAGE_SIZE } from './listing';
import { resolveImageVariants, resolveMediaUrl } from './media';
import { NO_SOCIAL_LINKS, toSocialLinks, type SocialLinks } from './social-links';
import type { Category, Governorate, LoyaltyLevel, Paginated, Product, ProductSort, Review, Zone } from './types';

/**
 * Public catalog reads. Like every API call they are made per request with the
 * shopper's signed IP and are not cached (see `apiFetch`), so pages always show
 * the current price and stock. The API re-checks both at cart, quote and
 * submit time regardless.
 *
 * Readers that a page and its `generateMetadata` both need are wrapped in
 * React's `cache`, which shares one result within a single request only.
 */

export function withMedia(product: Product): Product {
  const origin = mediaOrigin();
  return {
    ...product,
    images: product.images.map((ref) => resolveMediaUrl(ref, origin)).filter((url): url is string => Boolean(url)),
    // Re-keyed by the resolved URL, so a resolved image finds its variants.
    imageVariants: resolveImageVariants(product.imageVariants, origin),
    ...(product.variants
      ? { variants: product.variants.map((variant) => ({ ...variant, imageUrl: resolveMediaUrl(variant.imageUrl, origin) ?? '' })) }
      : {}),
  };
}

export const listCategories = cache(async (): Promise<Category[]> => {
  const { data } = await apiFetch<{ items: Category[] }>('/catalog/categories');
  return data.items.filter((category) => category.isActive);
});

export async function listProducts(options: {
  page?: number;
  categoryId?: string;
  subcategoryId?: string;
  sort?: ProductSort;
  limit?: number;
}): Promise<Paginated<Product>> {
  const { data } = await apiFetch<Paginated<Product>>('/catalog/products', {
    query: {
      page: options.page ?? 1,
      limit: options.limit ?? LISTING_PAGE_SIZE,
      categoryId: options.categoryId,
      subcategoryId: options.subcategoryId,
      sort: options.sort,
    },
  });
  return { ...data, items: data.items.map(withMedia) };
}

/** The API's largest page (`limit` max 50) and a bound on how many pages one walk may read. */
const SITEMAP_PAGE_SIZE = 50;
const LISTING_MAX_PAGES = 200;

/**
 * Every product the store lists, page by page until the API says there is no
 * more — what the sitemap needs. Stops at `LISTING_MAX_PAGES` (10,000
 * products) rather than walk forever; a product that moves between pages
 * while this runs is kept once.
 */
export async function listAllProducts(): Promise<Product[]> {
  const seen = new Map<string, Product>();
  for (let page = 1; page <= LISTING_MAX_PAGES; page += 1) {
    const result = await listProducts({ page, limit: SITEMAP_PAGE_SIZE });
    for (const product of result.items) if (!seen.has(product.id)) seen.set(product.id, product);
    if (!result.hasMore || result.items.length === 0) break;
  }
  return [...seen.values()];
}

export async function searchProducts(q: string, page = 1): Promise<Paginated<Product>> {
  const { data } = await apiFetch<Paginated<Product>>('/catalog/products/search', { query: { q, page, limit: LISTING_PAGE_SIZE } });
  return { ...data, items: data.items.map(withMedia) };
}

/**
 * One product. With a customer's token the API adds that customer's own
 * favourite and restock state (`viewer`) and marks the answer uncacheable; the
 * product itself is the same for everyone.
 */
export const getProduct = cache(async (id: string, token?: string | null): Promise<Product> => {
  const { data } = await apiFetch<Product>(`/catalog/products/${encodeURIComponent(id)}`, { token: token ?? null });
  return withMedia(data);
});

/** Approved reviews of a product, newest first — bounded pages (the API caps `limit` at 50). */
export async function listProductReviews(productId: string, page: number, limit: number): Promise<Review[]> {
  const { data } = await apiFetch<Review[]>(`/catalog/products/${encodeURIComponent(productId)}/reviews`, { query: { page, limit } });
  return data.map((review) => withReviewMedia(review));
}

export function withReviewMedia(review: Review): Review {
  const origin = mediaOrigin();
  return { ...review, photoUrls: review.photoUrls.map((ref) => resolveMediaUrl(ref, origin)).filter((url): url is string => Boolean(url)) };
}

export async function listGovernorates(): Promise<Governorate[]> {
  const { data } = await apiFetch<{ items: Governorate[] }>('/catalog/governorates');
  return data.items.filter((governorate) => governorate.isActive);
}

export async function listZones(governorateId: string): Promise<Zone[]> {
  const { data } = await apiFetch<{ items: Zone[] }>(`/catalog/governorates/${encodeURIComponent(governorateId)}/zones`);
  return data.items;
}

export async function listLoyaltyLevels(): Promise<LoyaltyLevel[]> {
  const { data } = await apiFetch<{ items: LoyaltyLevel[] }>('/catalog/loyalty-levels');
  return data.items;
}

/**
 * The Google Play link from the admin's app-update setting, or null. A failure
 * here never breaks a page: the link is simply left out.
 */
export const getPlayStoreLink = cache(async (): Promise<string | null> => {
  try {
    const { data } = await apiFetch<{ androidStoreUrl?: unknown; updateUrl?: unknown }>('/catalog/app-version');
    return playStoreUrl(data.androidStoreUrl) ?? playStoreUrl(data.updateUrl);
  } catch {
    return null;
  }
});

/** UUID check before a path parameter reaches the API (it rejects others with 400). */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export type { SocialLinks } from './social-links';

/** `/catalog/settings` once per request — the footer links and the app promotion both read it. */
const getPublicSettings = cache(async () => {
  const { data } = await apiFetch<{ social?: Record<string, unknown>; webAppPromo?: unknown }>('/catalog/settings');
  return data;
});

/**
 * The store's social links from the admin settings (`/catalog/settings`), the
 * same the app's account screen shows. Only the configured ones are returned;
 * a failure here never breaks a page — the links are simply left out.
 */
export const getSocialLinks = cache(async (): Promise<SocialLinks> => {
  try {
    return toSocialLinks((await getPublicSettings()).social);
  } catch {
    return NO_SOCIAL_LINKS;
  }
});

/**
 * The admin's «download the app» promotion, or null (off, not configured, an
 * API older than the setting, or any failure) — the catalog then shows as before.
 */
export const getAppPromo = cache(async (): Promise<AppPromo | null> => {
  try {
    return toAppPromo((await getPublicSettings()).webAppPromo, mediaOrigin());
  } catch {
    return null;
  }
});
