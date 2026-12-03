import type { Paginated, Product, ProductSort } from './types';

/**
 * Infinite product listing — the part that has no React or DOM in it.
 *
 * The API pages listings by offset (`page` + `limit`, `hasMore`), the same
 * contract the server-rendered `?page=N` pages and the sitemap use. The
 * browser asks for the next page through `/bff/products` and appends it.
 * Offset pages can overlap when the catalogue changes between two reads (a
 * new product pushes everything down by one), so appended items are kept
 * once by id.
 */

/** Products per batch — the size the server-rendered first page already uses. */
export const LISTING_PAGE_SIZE = 24;
/** The same upper bound `parsePage` puts on `?page=N`. */
export const LISTING_MAX_PAGE = 1000;

const PRODUCT_SORTS: readonly ProductSort[] = ['newest', 'price_asc', 'price_desc', 'rating'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a listing lists: the catalogue (optionally one category/subcategory, optionally sorted) or a search. */
export type ListingSource =
  | { kind: 'products'; categoryId?: string; subcategoryId?: string; sort?: ProductSort }
  | { kind: 'search'; q: string };

/** The query `/bff/products` takes for `page` of `source`. `newest` is the API's default and is left out. */
export function listingQuery(source: ListingSource, page: number): URLSearchParams {
  const params = new URLSearchParams();
  if (source.kind === 'search') {
    params.set('q', source.q);
  } else {
    if (source.categoryId) params.set('categoryId', source.categoryId);
    if (source.subcategoryId) params.set('subcategoryId', source.subcategoryId);
    if (source.sort && source.sort !== 'newest') params.set('sort', source.sort);
  }
  params.set('page', String(page));
  return params;
}

/** A stable identity for a listing — a different source is a different list, never appended to this one. */
export function listingKey(source: ListingSource): string {
  return listingQuery(source, 1).toString();
}

/**
 * The BFF's reading of a request, or null when anything in it is malformed —
 * checked here so a bad value is a 400 from the site, not a pass-through.
 */
export function parseListingRequest(params: URLSearchParams): { source: ListingSource; page: number } | null {
  const rawPage = params.get('page') ?? '1';
  const page = Number(rawPage);
  if (!/^\d+$/.test(rawPage) || page < 1 || page > LISTING_MAX_PAGE) return null;

  const q = params.get('q');
  if (q !== null) {
    const trimmed = q.trim();
    if (!trimmed || trimmed.length > 120) return null;
    return { source: { kind: 'search', q: trimmed }, page };
  }

  const categoryId = params.get('categoryId') ?? undefined;
  const subcategoryId = params.get('subcategoryId') ?? undefined;
  const sort = params.get('sort') ?? undefined;
  if (categoryId !== undefined && !UUID.test(categoryId)) return null;
  if (subcategoryId !== undefined && (!UUID.test(subcategoryId) || categoryId === undefined)) return null;
  if (sort !== undefined && !PRODUCT_SORTS.includes(sort as ProductSort)) return null;
  return { source: { kind: 'products', categoryId, subcategoryId, sort: sort as ProductSort | undefined }, page };
}

/** `existing` followed by those of `incoming` not already in the list (or earlier in `incoming`). */
export function appendUnique(existing: readonly Product[], incoming: readonly Product[]): Product[] {
  const seen = new Set(existing.map((product) => product.id));
  const added: Product[] = [];
  for (const product of incoming) {
    if (seen.has(product.id)) continue;
    seen.add(product.id);
    added.push(product);
  }
  return added.length === 0 ? (existing as Product[]) : [...existing, ...added];
}

export type ListingStatus = 'idle' | 'loading' | 'error' | 'done';

export interface ListingState {
  items: Product[];
  /** The last page read. */
  page: number;
  status: ListingStatus;
}

/** A listing as the server rendered it: `idle` while the API says there is more, else `done`. */
export function initialListingState(initial: { items: Product[]; page: number; hasMore: boolean }): ListingState {
  return {
    items: appendUnique([], initial.items),
    page: initial.page,
    status: initial.hasMore && initial.items.length > 0 && initial.page < LISTING_MAX_PAGE ? 'idle' : 'done',
  };
}

export type FetchPage = (page: number) => Promise<Paginated<Product>>;

/**
 * Holds one listing and reads its next page on request.
 *
 * - One request at a time: `loadMore` while a page is on its way does nothing.
 * - Nothing after the end: once the API says `hasMore: false` (or sends an
 *   empty page, or the page bound is reached) the listing is `done`.
 * - A failed read leaves the products in place and the listing in `error`;
 *   `loadMore` again is the retry, for the same page.
 * - After `dispose` (the component went away, or the source changed) a late
 *   answer is dropped.
 */
export class ListingLoader {
  private state: ListingState;
  private disposed = false;
  private inFlight: Promise<void> | null = null;

  constructor(
    initial: { items: Product[]; page: number; hasMore: boolean },
    private readonly fetchPage: FetchPage,
    private readonly onChange: (state: ListingState) => void = () => {},
  ) {
    this.state = initialListingState(initial);
  }

  get current(): ListingState {
    return this.state;
  }

  loadMore(): Promise<void> {
    if (this.disposed || this.state.status === 'done') return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    const nextPage = this.state.page + 1;
    this.set({ ...this.state, status: 'loading' });
    this.inFlight = this.fetchPage(nextPage).then(
      (result) => {
        this.inFlight = null;
        if (this.disposed) return;
        const items = appendUnique(this.state.items, result.items);
        const ended = !result.hasMore || result.items.length === 0 || nextPage >= LISTING_MAX_PAGE;
        this.set({ items, page: nextPage, status: ended ? 'done' : 'idle' });
      },
      () => {
        this.inFlight = null;
        if (this.disposed) return;
        this.set({ ...this.state, status: 'error' });
      },
    );
    return this.inFlight;
  }

  dispose(): void {
    this.disposed = true;
  }

  private set(next: ListingState): void {
    this.state = next;
    this.onChange(next);
  }
}

/** What a listing looked like when the shopper left it: its products, how far it had read, where they had scrolled. */
export interface ListingSnapshot {
  state: ListingState;
  scrollY: number;
}

/**
 * Listings the shopper may come back to with the browser's Back button, so
 * they return to the products they had scrolled through rather than to the
 * first batch at the top. In memory only (a reload starts fresh), a few
 * entries, and short-lived — prices and stock must not go stale behind Back.
 */
export class ListingSnapshots {
  private readonly entries = new Map<string, ListingSnapshot & { at: number }>();

  constructor(
    private readonly ttlMs = 10 * 60_000,
    private readonly max = 8,
    private readonly now: () => number = Date.now,
  ) {}

  save(key: string, snapshot: ListingSnapshot): void {
    this.entries.delete(key);
    this.entries.set(key, { ...snapshot, state: { ...snapshot.state, status: snapshot.state.status === 'done' ? 'done' : 'idle' }, at: this.now() });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value as string);
  }

  /**
   * The snapshot for `key` if it is fresh enough. Reading does not consume it:
   * React may render a mount more than once before committing it (a
   * navigation's render can be discarded and retried), and each attempt must
   * see the same snapshot. Leaving the listing again replaces it.
   */
  read(key: string): ListingSnapshot | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() - entry.at > this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    return { state: entry.state, scrollY: entry.scrollY };
  }
}

/** The server-rendered URL of `page` of a listing at `basePath` (page 1 has no `page` parameter). */
export function pageHref(basePath: string, extra: Record<string, string>, page: number): string {
  const params = new URLSearchParams({ ...extra, ...(page > 1 ? { page: String(page) } : {}) });
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}
