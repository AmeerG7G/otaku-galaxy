import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ProductCard } from '@/components/ProductCard';
import { ProductGallery } from '@/components/ProductGallery';
import { imageFor, resolveImageVariants } from './media';
import { productJsonLd } from './seo';
import type { ImageVariants, Product } from './types';

/**
 * Image variants (G-10): the store loads the API's small WebP copies where it
 * has them and the original everywhere else — an older API (no
 * `imageVariants`), an image not backfilled yet, a small image without a
 * `medium`. Originals stay the identity of each image and the JSON-LD images.
 */

vi.stubEnv('MEDIA_ORIGIN', 'https://api.example.test');
const { withMedia } = await import('./catalog');

const O = 'https://api.example.test';
const A = '/uploads/product/2026/12/a.jpg';
const B = '/uploads/product/2026/12/b.png';
const variantsOf = (ref: string): ImageVariants => ({
  thumb: { url: ref.replace(/\.\w+$/, '.thumb400.webp'), width: 400, height: 400 },
  medium: { url: ref.replace(/\.\w+$/, '.medium1200.webp'), width: 1200, height: 1200 },
});

const apiProduct = (over: Partial<Product> = {}): Product =>
  ({
    id: 'p1',
    name: 'هودي',
    description: 'وصف',
    price: 25000,
    stock: 4,
    images: [A, B],
    categoryId: 'c1',
    subcategoryId: null,
    isActive: true,
    previousPrice: null,
    discountPercent: null,
    hasDeliveryPromo: false,
    deliveryPromoAmount: 0,
    restockAt: null,
    ...over,
  }) as Product;

describe('resolveImageVariants / imageFor', () => {
  it('re-keys the map by resolved URL and resolves each variant URL', () => {
    expect(resolveImageVariants({ [A]: variantsOf(A) }, O)).toEqual({
      [`${O}${A}`]: {
        thumb: { url: `${O}/uploads/product/2026/12/a.thumb400.webp`, width: 400, height: 400 },
        medium: { url: `${O}/uploads/product/2026/12/a.medium1200.webp`, width: 1200, height: 1200 },
      },
    });
  });

  it('drops what does not resolve (unsafe schemes, junk) instead of loading it', () => {
    const map = {
      [A]: { thumb: { url: 'javascript:alert(1)', width: 1, height: 1 } },
      'data:x': variantsOf(A),
      [B]: null as unknown as ImageVariants,
    };
    expect(resolveImageVariants(map, O)).toEqual({});
    expect(resolveImageVariants(undefined, O)).toEqual({});
  });

  it('[CRITICAL] falls back to the original: no map, no entry, or no such size', () => {
    const url = `${O}${A}`;
    expect(imageFor(url, undefined, 'thumb')).toBe(url);
    expect(imageFor(url, {}, 'medium')).toBe(url);
    expect(imageFor(url, { [url]: { thumb: variantsOf(A).thumb } }, 'medium')).toBe(url);
    expect(imageFor(url, { [url]: variantsOf(url) }, 'thumb')).toBe(`${O}/uploads/product/2026/12/a.thumb400.webp`);
  });
});

describe('withMedia', () => {
  it('resolves images and their variants together; `images` stays the originals', () => {
    const product = withMedia(apiProduct({ imageVariants: { [A]: variantsOf(A) } }));
    expect(product.images).toEqual([`${O}${A}`, `${O}${B}`]);
    expect(imageFor(product.images[0]!, product.imageVariants, 'thumb')).toBe(`${O}/uploads/product/2026/12/a.thumb400.webp`);
    // B has no variants (not backfilled yet): its original.
    expect(imageFor(product.images[1]!, product.imageVariants, 'thumb')).toBe(`${O}${B}`);
  });

  it('[CRITICAL] an older API without `imageVariants` keeps working', () => {
    const product = withMedia(apiProduct());
    expect(product.imageVariants).toEqual({});
    expect(imageFor(product.images[0]!, product.imageVariants, 'medium')).toBe(`${O}${A}`);
  });
});

describe('components', () => {
  it('product card loads the thumb; without variants, the original', () => {
    const withVariants = renderToStaticMarkup(
      createElement(ProductCard, { product: withMedia(apiProduct({ imageVariants: { [A]: variantsOf(A) } })) }),
    );
    expect(withVariants).toContain(`src="${O}/uploads/product/2026/12/a.thumb400.webp"`);
    expect(withVariants).not.toContain(`src="${O}${A}"`);

    const legacy = renderToStaticMarkup(createElement(ProductCard, { product: withMedia(apiProduct()) }));
    expect(legacy).toContain(`src="${O}${A}"`);
  });

  it('gallery: medium for the main image, thumb for thumbnail buttons, original where none', () => {
    const product = withMedia(apiProduct({ imageVariants: { [A]: variantsOf(A) } }));
    const html = renderToStaticMarkup(
      createElement(ProductGallery, { images: product.images, alt: 'هودي', variants: product.imageVariants }),
    );
    expect(html).toContain(`src="${O}/uploads/product/2026/12/a.medium1200.webp"`);
    expect(html).toContain(`src="${O}/uploads/product/2026/12/a.thumb400.webp"`);
    // B (no variants) still shows, as its original.
    expect(html).toContain(`src="${O}${B}"`);
  });

  it('gallery without a variant map renders the originals exactly as before', () => {
    const product = withMedia(apiProduct());
    const html = renderToStaticMarkup(createElement(ProductGallery, { images: product.images, alt: 'هودي' }));
    expect(html).toContain(`src="${O}${A}"`);
    expect(html).not.toContain('.webp');
  });

  it('[SEO] JSON-LD keeps the original images, not the variants', () => {
    const product = withMedia(apiProduct({ imageVariants: { [A]: variantsOf(A) } }));
    const data = productJsonLd('https://store.example.test', product);
    expect(data.image).toEqual([`${O}${A}`, `${O}${B}`]);
  });
});
