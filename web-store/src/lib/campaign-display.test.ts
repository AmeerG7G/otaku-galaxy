import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { campaignEndsLabel } from './format';
import type { Product } from './types';

/**
 * [CRITICAL] Discount campaigns «العروض والخصومات» (migration 102) on the
 * storefront. The API sends `price` already after the campaign and
 * `previousPrice` before it; the store only labels what the server decided —
 * no subtraction, no percentage maths here.
 */

const state = vi.hoisted(() => ({ product: null as unknown }));
vi.mock('@/lib/catalog', () => ({
  isUuid: () => true,
  getProduct: async () => state.product,
  listProductReviews: async () => [],
  listCategories: async () => [],
  listProducts: async () => ({ items: [], page: 1, limit: 5, total: 0, hasMore: false }),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-nonce': 'test-nonce' }) }));
vi.mock('@/lib/server-session', () => ({ readSession: async () => null }));
vi.mock('@/components/AddToCart', () => ({ AddToCart: () => createElement('button', { 'data-add-to-cart': '' }, 'add') }));

const { default: ProductPage } = await import('@/app/p/[id]/page');
const { ProductCard } = await import('@/components/ProductCard');

const campaignProduct: Product = {
  id: '6a1f0e76-7d4c-4a54-9f86-0d6a2f1e9b10',
  name: 'ميدالية',
  description: 'وصف',
  price: 9000,
  pairPrice: null,
  stock: 5,
  images: [],
  categoryId: 'c1',
  subcategoryId: null,
  isActive: true,
  previousPrice: 10000,
  discountPercent: 10,
  campaign: { amount: 1000, originalPrice: 10000, finalPrice: 9000, percent: 10, endsAt: '2026-12-05T18:00:00.000Z' },
  hasDeliveryPromo: false,
  deliveryPromoAmount: 0,
  restockAt: null,
  options: [],
};

async function renderPage(product: Product) {
  state.product = product;
  return renderToStaticMarkup(await ProductPage({ params: Promise.resolve({ id: product.id }), searchParams: Promise.resolve({}) }));
}

describe('campaign display', () => {
  it('the end label is Baghdad time, and absent without an end date', () => {
    // 18:00Z = 21:00 in Baghdad.
    expect(campaignEndsLabel('2026-12-05T18:00:00.000Z')).toBe('ينتهي العرض: 2026/12/05 21:00');
    expect(campaignEndsLabel(null)).toBeNull();
    expect(campaignEndsLabel('not-a-date')).toBeNull();
  });

  it('the product page shows the server price, the struck original, the percent and the end', async () => {
    const html = await renderPage(campaignProduct);
    expect(html).toContain('9000');
    expect(html).toContain('price-previous');
    expect(html).toContain('10000');
    expect(html).toContain('خصم 10٪');
    expect(html).toContain('ينتهي العرض: 2026/12/05 21:00');
  });

  it('no end date → no end line; no campaign → no badge', async () => {
    const open = await renderPage({ ...campaignProduct, campaign: { ...campaignProduct.campaign!, endsAt: null } });
    expect(open).not.toContain('ينتهي العرض');
    const plain = await renderPage({ ...campaignProduct, price: 10000, previousPrice: null, discountPercent: null, campaign: null });
    expect(plain).not.toContain('price-previous');
    expect(plain).not.toContain('ينتهي العرض');
  });

  it('the card shows the campaign price from the API as is', () => {
    const html = renderToStaticMarkup(createElement(ProductCard, { product: campaignProduct }));
    expect(html).toContain('9000');
    expect(html).toContain('10000');
  });
});
