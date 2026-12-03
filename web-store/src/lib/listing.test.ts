import { describe, expect, it } from 'vitest';
import {
  appendUnique,
  ListingLoader,
  ListingSnapshots,
  listingKey,
  listingQuery,
  LISTING_MAX_PAGE,
  pageHref,
  parseListingRequest,
  type ListingState,
} from './listing';
import type { Paginated, Product } from './types';

/**
 * The infinite listing's logic: one request at a time, appended without
 * duplicates, nothing after the last page, retry after a failure, and the
 * BFF accepting only well-formed listing requests.
 */

const CAT = 'd20bf102-00e0-43b3-ac22-344d4d25f9e2';
const SUB = '5b1d8f2e-1111-4a2a-9c3d-222222222222';

const product = (id: string): Product => ({ id, name: id, images: [] }) as unknown as Product;
const ids = (state: ListingState) => state.items.map((item) => item.id);
const batch = (page: number, itemIds: string[], hasMore: boolean): Paginated<Product> => ({
  items: itemIds.map(product),
  page,
  limit: 24,
  total: 0,
  hasMore,
});

/** A controllable fetcher: every call waits until the test answers it. */
function deferredFetcher() {
  const calls: Array<{ page: number; resolve: (value: Paginated<Product>) => void; reject: (error: Error) => void }> = [];
  const fetchPage = (page: number) =>
    new Promise<Paginated<Product>>((resolve, reject) => {
      calls.push({ page, resolve, reject });
    });
  return { calls, fetchPage };
}

describe('ListingLoader', () => {
  it('starts from the server-rendered first batch', () => {
    const loader = new ListingLoader({ items: [product('a'), product('b')], page: 1, hasMore: true }, async () => batch(2, [], false));
    expect(ids(loader.current)).toEqual(['a', 'b']);
    expect(loader.current).toMatchObject({ page: 1, status: 'idle' });
  });

  it('appends the next page and keeps every product already shown', async () => {
    const seen: ListingState[] = [];
    const loader = new ListingLoader(
      { items: [product('a'), product('b')], page: 1, hasMore: true },
      async (page) => batch(page, page === 2 ? ['c', 'd'] : ['e'], page === 2),
      (state) => seen.push(state),
    );
    await loader.loadMore();
    expect(ids(loader.current)).toEqual(['a', 'b', 'c', 'd']);
    expect(loader.current).toMatchObject({ page: 2, status: 'idle' });
    await loader.loadMore();
    expect(ids(loader.current)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(loader.current.status).toBe('done');
    // loading → idle → loading → done, each one change.
    expect(seen.map((state) => state.status)).toEqual(['loading', 'idle', 'loading', 'done']);
  });

  it('[CRITICAL] a product the next page repeats (offset shift) is not appended twice', async () => {
    const loader = new ListingLoader({ items: [product('a'), product('b')], page: 1, hasMore: true }, async () => batch(2, ['b', 'c', 'c'], false));
    await loader.loadMore();
    expect(ids(loader.current)).toEqual(['a', 'b', 'c']);
  });

  it('[CRITICAL] only one request at a time, however often the end is reached', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const loader = new ListingLoader({ items: [product('a')], page: 1, hasMore: true }, fetchPage);
    const first = loader.loadMore();
    void loader.loadMore();
    void loader.loadMore();
    expect(calls.map((call) => call.page)).toEqual([2]);
    expect(loader.current.status).toBe('loading');
    calls[0]!.resolve(batch(2, ['b'], true));
    await first;
    void loader.loadMore();
    expect(calls.map((call) => call.page)).toEqual([2, 3]);
  });

  it('[CRITICAL] no request after the last page', async () => {
    let requests = 0;
    const loader = new ListingLoader({ items: [product('a')], page: 1, hasMore: true }, async (page) => {
      requests += 1;
      return batch(page, ['b'], false);
    });
    await loader.loadMore();
    await loader.loadMore();
    await loader.loadMore();
    expect(requests).toBe(1);
    expect(loader.current.status).toBe('done');
  });

  it('no request at all when the first page was the only one, or empty', async () => {
    let requests = 0;
    const count = async () => {
      requests += 1;
      return batch(2, [], false);
    };
    const single = new ListingLoader({ items: [product('a')], page: 1, hasMore: false }, count);
    const empty = new ListingLoader({ items: [], page: 1, hasMore: true }, count);
    await single.loadMore();
    await empty.loadMore();
    expect(requests).toBe(0);
    expect([single.current.status, empty.current.status]).toEqual(['done', 'done']);
  });

  it('an empty page ends the listing even if hasMore claims otherwise (no endless loop)', async () => {
    const loader = new ListingLoader({ items: [product('a')], page: 1, hasMore: true }, async () => batch(2, [], true));
    await loader.loadMore();
    expect(loader.current.status).toBe('done');
  });

  it('stops at the page bound ?page=N already has', async () => {
    let requests = 0;
    const loader = new ListingLoader({ items: [product('a')], page: LISTING_MAX_PAGE - 1, hasMore: true }, async (page) => {
      requests += 1;
      return batch(page, [`x${page}`], true);
    });
    await loader.loadMore();
    await loader.loadMore();
    expect(requests).toBe(1);
    expect(loader.current).toMatchObject({ page: LISTING_MAX_PAGE, status: 'done' });
  });

  it('[CRITICAL] a failed read keeps the products, reports the error, and the retry asks for the same page', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const loader = new ListingLoader({ items: [product('a')], page: 1, hasMore: true }, fetchPage);
    const first = loader.loadMore();
    calls[0]!.reject(new Error('NETWORK_ERROR'));
    await first;
    expect(loader.current).toMatchObject({ page: 1, status: 'error' });
    expect(ids(loader.current)).toEqual(['a']);
    const retry = loader.loadMore();
    expect(calls.map((call) => call.page)).toEqual([2, 2]);
    calls[1]!.resolve(batch(2, ['b'], false));
    await retry;
    expect(ids(loader.current)).toEqual(['a', 'b']);
    expect(loader.current.status).toBe('done');
  });

  it('a slow answer that arrives after dispose (unmounted, or the source changed) is dropped', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const seen: ListingState[] = [];
    const loader = new ListingLoader({ items: [product('a')], page: 1, hasMore: true }, fetchPage, (state) => seen.push(state));
    const pending = loader.loadMore();
    loader.dispose();
    calls[0]!.resolve(batch(2, ['b'], true));
    await pending;
    expect(seen.map((state) => state.status)).toEqual(['loading']);
    await loader.loadMore();
    expect(calls).toHaveLength(1);
  });

  it('duplicates in the server-rendered batch itself are shown once', () => {
    const loader = new ListingLoader({ items: [product('a'), product('a'), product('b')], page: 1, hasMore: false }, async () => batch(2, [], false));
    expect(ids(loader.current)).toEqual(['a', 'b']);
  });
});

describe('appendUnique', () => {
  it('returns the same array when nothing is new (no needless re-render)', () => {
    const existing = [product('a')];
    expect(appendUnique(existing, [product('a')])).toBe(existing);
  });
});

describe('listing URLs', () => {
  it('the BFF query carries the category, subcategory and sort; newest is the default and left out', () => {
    expect(listingQuery({ kind: 'products', sort: 'price_asc' }, 2).toString()).toBe('sort=price_asc&page=2');
    expect(listingQuery({ kind: 'products', sort: 'newest' }, 3).toString()).toBe('page=3');
    expect(listingQuery({ kind: 'products', categoryId: CAT, subcategoryId: SUB }, 2).toString()).toBe(`categoryId=${CAT}&subcategoryId=${SUB}&page=2`);
    expect(listingQuery({ kind: 'search', q: 'هودي' }, 2).get('q')).toBe('هودي');
  });

  it('a different sort, subcategory or search is a different listing', () => {
    const keys = [
      listingKey({ kind: 'products' }),
      listingKey({ kind: 'products', sort: 'price_asc' }),
      listingKey({ kind: 'products', categoryId: CAT }),
      listingKey({ kind: 'products', categoryId: CAT, subcategoryId: SUB }),
      listingKey({ kind: 'search', q: 'a' }),
      listingKey({ kind: 'search', q: 'b' }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(listingKey({ kind: 'products', sort: 'newest' })).toBe(listingKey({ kind: 'products' }));
  });

  it('pageHref is the server-rendered page URL (no page parameter for page 1)', () => {
    expect(pageHref('/', {}, 1)).toBe('/');
    expect(pageHref('/', { sort: 'rating' }, 2)).toBe('/?sort=rating&page=2');
    expect(pageHref(`/c/${CAT}`, { sub: SUB }, 3)).toBe(`/c/${CAT}?sub=${SUB}&page=3`);
    expect(pageHref('/search', { q: 'ون بيس' }, 2)).toBe('/search?q=%D9%88%D9%86+%D8%A8%D9%8A%D8%B3&page=2');
  });
});

describe('parseListingRequest (what /bff/products accepts)', () => {
  const parse = (query: string) => parseListingRequest(new URLSearchParams(query));

  it('reads a catalogue, category, subcategory or search page', () => {
    expect(parse('page=2')).toEqual({ source: { kind: 'products', categoryId: undefined, subcategoryId: undefined, sort: undefined }, page: 2 });
    expect(parse(`categoryId=${CAT}&subcategoryId=${SUB}&sort=price_desc&page=4`)).toEqual({
      source: { kind: 'products', categoryId: CAT, subcategoryId: SUB, sort: 'price_desc' },
      page: 4,
    });
    expect(parse('q=%20هودي%20&page=2')).toEqual({ source: { kind: 'search', q: 'هودي' }, page: 2 });
  });

  it('round-trips what the browser sends', () => {
    const source = { kind: 'products', categoryId: CAT, subcategoryId: SUB, sort: 'rating' } as const;
    expect(parseListingRequest(listingQuery(source, 7))).toEqual({ source, page: 7 });
  });

  it('rejects malformed pages, ids, sorts and searches', () => {
    for (const query of [
      'page=0',
      'page=-1',
      'page=1.5',
      'page=x',
      `page=${LISTING_MAX_PAGE + 1}`,
      'categoryId=nope&page=2',
      `subcategoryId=${SUB}&page=2`,
      `categoryId=${CAT}&subcategoryId=nope&page=2`,
      'sort=constructor&page=2',
      'sort=__proto__&page=2',
      'q=&page=2',
      'q=%20%20&page=2',
      `q=${'a'.repeat(121)}&page=2`,
    ]) {
      expect(parse(query), query).toBeNull();
    }
  });
});

describe('ListingSnapshots (Back to a listing)', () => {
  const state: ListingState = { items: [product('a'), product('b')], page: 2, status: 'idle' };

  it('gives back the products and scroll position while fresh — the same on every read (a render React retries)', () => {
    let now = 0;
    const store = new ListingSnapshots(1000, 4, () => now);
    store.save('k', { state, scrollY: 1234 });
    now = 999;
    expect(store.read('k')).toEqual({ state, scrollY: 1234 });
    expect(store.read('k')).toEqual({ state, scrollY: 1234 });
    expect(store.read('other')).toBeNull();
  });

  it('forgets stale snapshots (prices and stock must not go stale behind Back) and keeps only a few', () => {
    let now = 0;
    const store = new ListingSnapshots(1000, 2, () => now);
    store.save('old', { state, scrollY: 0 });
    now = 1001;
    expect(store.read('old')).toBeNull();
    store.save('a', { state, scrollY: 0 });
    store.save('b', { state, scrollY: 0 });
    store.save('c', { state, scrollY: 0 });
    expect(store.read('a')).toBeNull();
    expect(store.read('c')).not.toBeNull();
  });

  it('a page still on its way when the shopper left is asked for again, not shown as loading forever', () => {
    const store = new ListingSnapshots();
    store.save('k', { state: { ...state, status: 'loading' }, scrollY: 0 });
    expect(store.read('k')?.state.status).toBe('idle');
    store.save('k', { state: { ...state, status: 'error' }, scrollY: 0 });
    expect(store.read('k')?.state.status).toBe('idle');
    store.save('k', { state: { ...state, status: 'done' }, scrollY: 0 });
    expect(store.read('k')?.state.status).toBe('done');
  });
});
