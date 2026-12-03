import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, Paginated, Product } from './types';

/**
 * The browsing pages after the navigation clean-up and the move to an
 * infinite listing: sorting only on «الكل», categories and subcategories
 * listing their products directly, the first batch in the server HTML with a
 * real link to the next page, and `/bff/products` reading the next batch with
 * the same filters.
 */

const ACC = 'd20bf102-00e0-43b3-ac22-344d4d25f9e2';
const SUB = '5b1d8f2e-1111-4a2a-9c3d-222222222222';

const category = (id: string, name: string, subs: Category['subcategories'] = []): Category => ({ id, name, imageUrl: null, sortOrder: 0, isActive: true, subcategories: subs });
const product = (id: string): Product => ({ id, name: `منتج ${id}`, price: 3000, stock: 4, images: [], pairPrice: null, previousPrice: null, discountPercent: null, restockAt: null }) as unknown as Product;

type ListOptions = { page?: number; limit?: number; categoryId?: string; subcategoryId?: string; sort?: string };
const state = vi.hoisted(() => ({
  listCalls: [] as Array<{ page?: number; limit?: number; categoryId?: string; subcategoryId?: string; sort?: string }>,
  searchCalls: [] as Array<{ q: string; page: number }>,
  result: null as unknown,
  fail: false,
}));
vi.mock('@/lib/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./catalog')>()),
  listCategories: async () => [category(ACC, 'الاكسسوارات', [{ id: SUB, name: 'بروشات', isActive: true } as Category['subcategories'][number]])],
  listProducts: async (options: ListOptions) => {
    state.listCalls.push(options);
    if (state.fail) {
      const { ApiError } = await import('./api');
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'الخدمة غير متاحة');
    }
    return state.result;
  },
  searchProducts: async (q: string, page: number) => {
    state.searchCalls.push({ q, page });
    return state.result;
  },
  getAppPromo: async () => null,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-nonce': 'n0nce' }) }));
vi.mock('@/lib/server-session', () => ({ readSession: async () => null, clearSession: async () => {} }));

vi.stubEnv('SITE_ORIGIN', 'https://otakugalaxystore.com');

const home = await import('@/app/(home)/page');
const categoryPage = await import('@/app/c/[id]/page');
const searchPage = await import('@/app/search/page');
const { GET } = await import('@/app/bff/products/route');

const query = (q: Record<string, string> = {}) => Promise.resolve(q);
const listing = (items: Product[], over: Partial<Paginated<Product>> = {}): Paginated<Product> => ({ items, page: 1, limit: 24, total: items.length, hasMore: false, ...over });
const html = async (element: Promise<ReactElement> | ReactElement) => renderToStaticMarkup(await element);
const decode = (markup: string) => markup.replaceAll('&amp;', '&');
const sortNavs = (markup: string) => markup.match(/aria-label="الترتيب"/g)?.length ?? 0;

beforeEach(() => {
  state.listCalls = [];
  state.searchCalls = [];
  state.fail = false;
  state.result = listing([product('a'), product('b')], { hasMore: true, total: 30 });
});

describe('sorting lives on «الكل» only', () => {
  it('the All Products page shows the sort row once, newest marked current', async () => {
    const markup = await html(home.default({ searchParams: query() }));
    expect(sortNavs(markup)).toBe(1);
    for (const label of ['الأحدث', 'السعر: من الأقل', 'السعر: من الأعلى', 'الأعلى تقييماً']) expect(markup).toContain(label);
    expect(markup).toMatch(/<a[^>]*aria-current="true"[^>]*>الأحدث<\/a>/);
  });

  it('sorting still works there: the API is asked in that order and the next batch keeps it', async () => {
    const markup = decode(await html(home.default({ searchParams: query({ sort: 'price_asc' }) })));
    expect(state.listCalls.at(-1)).toMatchObject({ page: 1, sort: 'price_asc' });
    expect(markup).toMatch(/<a[^>]*aria-current="true"[^>]*>السعر: من الأقل<\/a>/);
    expect(markup).toContain('href="/?sort=price_asc&page=2"');
  });

  it('[CRITICAL] a category page has no sort row — the category chips and its products only', async () => {
    const markup = await html(categoryPage.default({ params: Promise.resolve({ id: ACC }), searchParams: query() }));
    expect(sortNavs(markup)).toBe(0);
    expect(markup).not.toContain('السعر: من الأقل');
    expect(markup).toContain('aria-label="الأقسام"');
    expect(markup).toContain('aria-label="الأقسام الفرعية"');
    expect(markup).toContain('href="/p/a"');
    expect(state.listCalls.at(-1)).toMatchObject({ categoryId: ACC, subcategoryId: undefined });
  });

  it('[CRITICAL] a subcategory page has no sort row either, and lists the subcategory', async () => {
    const markup = decode(await html(categoryPage.default({ params: Promise.resolve({ id: ACC }), searchParams: query({ sub: SUB }) })));
    expect(sortNavs(markup)).toBe(0);
    expect(markup).toMatch(new RegExp(`<a[^>]*aria-current="true"[^>]*>بروشات</a>`));
    expect(state.listCalls.at(-1)).toMatchObject({ categoryId: ACC, subcategoryId: SUB });
    expect(markup).toContain(`href="/c/${ACC}?sub=${SUB}&page=2"`);
  });

  it('an older category link with ?sort= still orders the list, and the next batch keeps the order', async () => {
    const markup = decode(await html(categoryPage.default({ params: Promise.resolve({ id: ACC }), searchParams: query({ sort: 'price_desc' }) })));
    expect(state.listCalls.at(-1)).toMatchObject({ sort: 'price_desc' });
    expect(markup).toContain(`href="/c/${ACC}?sort=price_desc&page=2"`);
  });
});

describe('the listing in the server HTML', () => {
  it('[CRITICAL] the first batch is server-rendered with a crawlable link to the next page, not page buttons', async () => {
    const markup = await html(home.default({ searchParams: query() }));
    expect(markup).toContain('href="/p/a"');
    expect(markup).toContain('href="/p/b"');
    expect(markup).toMatch(/<a[^>]*href="\/\?page=2"[^>]*rel="next"[^>]*>عرض المزيد<\/a>|<a[^>]*rel="next"[^>]*href="\/\?page=2"[^>]*>عرض المزيد<\/a>/);
    expect(markup).not.toContain('aria-label="الصفحات"');
    expect(markup).toContain('role="status"');
    expect(markup).toContain('aria-live="polite"');
  });

  it('the last batch has no «more» link', async () => {
    state.result = listing([product('a')], { hasMore: false });
    const markup = await html(home.default({ searchParams: query() }));
    expect(markup).toContain('href="/p/a"');
    expect(markup).not.toContain('عرض المزيد');
    expect(markup).not.toContain('rel="next"');
  });

  it('a later page opened directly (a crawler, an old link) links back to the one before', async () => {
    state.result = listing([product('c')], { page: 3, hasMore: true });
    const markup = await html(home.default({ searchParams: query({ page: '3' }) }));
    expect(markup).toMatch(/href="\/\?page=2"[^>]*rel="prev"|rel="prev"[^>]*href="\/\?page=2"/);
    expect(markup).toContain('href="/?page=4"');
  });

  it('empty results show the empty state, no grid and no «more» link', async () => {
    state.result = listing([]);
    const homeMarkup = await html(home.default({ searchParams: query() }));
    expect(homeMarkup).toContain('لا توجد منتجات متاحة حالياً.');
    expect(homeMarkup).not.toContain('product-grid');
    const categoryMarkup = await html(categoryPage.default({ params: Promise.resolve({ id: ACC }), searchParams: query() }));
    expect(categoryMarkup).toContain('لا توجد منتجات في هذا القسم حالياً.');
    const searchMarkup = await html(searchPage.default({ searchParams: query({ q: 'لاشيء' }) }));
    expect(searchMarkup).toContain('لا توجد نتائج مطابقة — جرّب كلمة أخرى.');
    expect(searchMarkup).not.toContain('عرض المزيد');
  });

  it('search uses the same listing: results, count, and the next page keeps the query', async () => {
    const markup = decode(await html(searchPage.default({ searchParams: query({ q: 'هودي' }) })));
    expect(state.searchCalls).toEqual([{ q: 'هودي', page: 1 }]);
    expect(markup).toContain('30 منتج');
    expect(markup).toContain('href="/p/a"');
    expect(markup).toContain('href="/search?q=%D9%87%D9%88%D8%AF%D9%8A&page=2"');
  });

  it('the product card markup is unchanged: same link, lazy images past the first row', async () => {
    state.result = listing(['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...product(id), images: [`https://media.example/${id}.jpg`] }) as Product));
    const markup = await html(home.default({ searchParams: query() }));
    expect(markup.match(/class="product-card"/g)).toHaveLength(5);
    expect(markup.match(/loading="eager"/g)).toHaveLength(4);
    expect(markup.match(/loading="lazy"/g)).toHaveLength(1);
  });
});

describe('/bff/products', () => {
  const get = (search: string) => GET(new Request(`https://otakugalaxystore.com/bff/products?${search}`));

  it('reads the next page of the catalogue with the same filters and page size', async () => {
    state.result = listing([product('c')], { page: 2, hasMore: true });
    const response = await get(`categoryId=${ACC}&subcategoryId=${SUB}&sort=price_asc&page=2`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(state.listCalls).toEqual([{ page: 2, limit: 24, categoryId: ACC, subcategoryId: SUB, sort: 'price_asc' }]);
    expect(((await response.json()) as { data: Paginated<Product> }).data.items.map((item) => item.id)).toEqual(['c']);
  });

  it('reads the next page of a search', async () => {
    const response = await get('q=%D9%87%D9%88%D8%AF%D9%8A&page=3');
    expect(response.status).toBe(200);
    expect(state.searchCalls).toEqual([{ q: 'هودي', page: 3 }]);
    expect(state.listCalls).toEqual([]);
  });

  it('a malformed request is a 400 and never reaches the API', async () => {
    for (const search of ['page=0', 'categoryId=x&page=2', 'sort=bogus&page=2', 'q=&page=2']) {
      expect((await get(search)).status, search).toBe(400);
    }
    expect(state.listCalls).toEqual([]);
    expect(state.searchCalls).toEqual([]);
  });

  it('an API failure passes through with its status and Arabic message (the browser shows Retry)', async () => {
    state.fail = true;
    const response = await get('page=2');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE', message: 'الخدمة غير متاحة' } });
  });
});
