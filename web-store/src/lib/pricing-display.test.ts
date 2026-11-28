import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { pairOfferLabel, PRICE_COMING_SOON } from './format';
import type { Product } from './types';

/**
 * [CRITICAL] «قريباً — السعر يُعلن لاحقاً» (084) and «قطعتان بسعر» (085) on the
 * storefront. A product without a price is shown and never sold: no price
 * figure (never «0 د.ع»), no add-to-cart. Every amount still comes from the
 * API — these only label what the server decided.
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

const base: Product = {
  id: '6a1f0e76-7d4c-4a54-9f86-0d6a2f1e9b10',
  name: 'حقيبة',
  description: 'وصف',
  price: 4000,
  pairPrice: null,
  stock: 5,
  images: [],
  categoryId: 'c1',
  subcategoryId: null,
  isActive: true,
  previousPrice: null,
  discountPercent: null,
  hasDeliveryPromo: false,
  deliveryPromoAmount: 0,
  restockAt: null,
  options: [],
};

async function page(product: Product): Promise<string> {
  state.product = product;
  return renderToStaticMarkup(await ProductPage({ params: Promise.resolve({ id: product.id }), searchParams: Promise.resolve({}) }));
}
const card = (product: Product) => renderToStaticMarkup(createElement(ProductCard, { product }));

describe('pairOfferLabel', () => {
  it('names the two-piece price, and nothing without an offer', () => {
    expect(pairOfferLabel(7000)).toBe('قطعتان بـ7000 د.ع');
    expect(pairOfferLabel(null)).toBeNull();
    expect(pairOfferLabel(undefined)).toBeNull();
  });
});

describe('[CRITICAL] coming soon — price not announced', () => {
  const unpriced = { ...base, price: null, stock: 0 };

  it('product page: the notice, no price figure, no add-to-cart', async () => {
    const html = await page(unpriced);
    expect(html).toContain(PRICE_COMING_SOON);
    expect(html).not.toContain('د.ع');
    expect(html).not.toContain('data-add-to-cart');
  });

  it('card: the notice instead of a price, and no stock state for something not on sale', () => {
    const html = card(unpriced);
    expect(html).toContain(PRICE_COMING_SOON);
    expect(html).not.toContain('د.ع');
    expect(html).not.toContain('نفدت الكمية');
  });

  it('a priced product keeps its price and add-to-cart', async () => {
    const html = await page(base);
    expect(html).toContain('4000 د.ع');
    expect(html).toContain('data-add-to-cart');
    expect(html).not.toContain(PRICE_COMING_SOON);
  });
});

describe('two pieces for one price', () => {
  it('product page and card name the offer; without one there is no offer line', async () => {
    const offer = { ...base, pairPrice: 7000 };
    expect(await page(offer)).toContain('قطعتان بـ7000 د.ع بدل 8000 د.ع');
    expect(card(offer)).toContain('قطعتان بـ7000 د.ع');
    expect(await page(base)).not.toContain('قطعتان');
    expect(card(base)).not.toContain('قطعتان');
  });
});

describe('[CRITICAL] scheduled «coming soon» — sales open later (100)', () => {
  // The API sends a scheduled product with `price: null` and its sales date
  // while sales are closed (Baghdad 2099-02-23 09:00 = 06:00Z).
  const scheduled = { ...base, price: null, pairPrice: null, stock: 4, availableForSaleAt: '2099-02-23T06:00:00.000Z' };
  const label = 'قريباً — يُطرح للبيع 2099-02-23 09:00';

  it('product page: the sales date, no price figure, no add-to-cart, no restock date', async () => {
    const html = await page({ ...scheduled, restockAt: '2099-01-01T21:00:00.000Z' });
    expect(html).toContain(label);
    expect(html).toContain('يُتاح الطلب عند فتح البيع.');
    expect(html).not.toContain(PRICE_COMING_SOON);
    expect(html).not.toContain('د.ع');
    expect(html).not.toContain('data-add-to-cart');
    expect(html).not.toContain('متوقع التوفر');
  });

  it('card: the sales date instead of a price, no stock state', () => {
    const html = card(scheduled);
    expect(html).toContain(label);
    expect(html).not.toContain('د.ع');
    expect(html).not.toContain('كمية محدودة');
  });

  it('Baghdad day and hour, not UTC: 21:30Z is 00:30 the next day; midnight shows the day alone', () => {
    expect(card({ ...scheduled, availableForSaleAt: '2099-02-22T21:30:00.000Z' })).toContain('قريباً — يُطرح للبيع 2099-02-23 00:30');
    const midnight = card({ ...scheduled, availableForSaleAt: '2099-02-22T21:00:00.000Z' });
    expect(midnight).toContain('قريباً — يُطرح للبيع 2099-02-23<');
    expect(midnight).not.toContain('00:00');
  });

  it('a malformed date falls back to the price-not-announced notice', () => {
    expect(card({ ...scheduled, availableForSaleAt: 'tomorrow' })).toContain(PRICE_COMING_SOON);
  });
});
