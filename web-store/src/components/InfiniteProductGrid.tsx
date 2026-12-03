'use client';

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import Link from '@/components/Link';
import { bff } from '@/components/client-api';
import {
  ListingLoader,
  ListingSnapshots,
  initialListingState,
  listingKey,
  listingQuery,
  pageHref,
  type ListingSource,
  type ListingState,
} from '@/lib/listing';
import type { Paginated, Product } from '@/lib/types';
import { ProductCard } from './ProductCard';

/**
 * A product grid that reads its next page as the shopper nears its end.
 *
 * The first page is rendered on the server, as before, so it is in the HTML
 * search engines and no-JavaScript visitors get. The «عرض المزيد» control
 * under the grid is a real link to the next server-rendered page (`?page=N`):
 * without JavaScript it simply navigates there; with it, it appends the next
 * page in place, either when clicked or — the normal case — when it comes
 * within reach of the viewport (an IntersectionObserver, set up again after
 * each page so a short page keeps loading until the screen is filled).
 */

/** How far below the viewport the next page is already asked for. */
const PREFETCH_MARGIN = '0px 0px 600px 0px';
/** Where a listing marks its own browser-history entry (merged into the router's state, never replacing it). */
const HISTORY_FIELD = '__ogListing';

const snapshots = new ListingSnapshots();
let snapshotSeq = 0;

/** The listing mark on the current history entry, if any. */
function historyMark(): { key: string; id: string } | null {
  const state: unknown = window.history.state;
  const mark = state && typeof state === 'object' ? (state as Record<string, unknown>)[HISTORY_FIELD] : null;
  return mark && typeof mark === 'object' && typeof (mark as { id?: unknown }).id === 'string' ? (mark as { key: string; id: string }) : null;
}

async function fetchListingPage(source: ListingSource, page: number): Promise<Paginated<Product>> {
  const result = await bff<Paginated<Product>>(`/bff/products?${listingQuery(source, page).toString()}`);
  if (!result.ok || !result.data) throw new Error(result.error?.code ?? 'LISTING_FAILED');
  return result.data;
}

export function InfiniteProductGrid({
  initial,
  source,
  basePath,
  extra = {},
}: {
  initial: Paginated<Product>;
  source: ListingSource;
  basePath: string;
  /** Query parameters the server-rendered page URLs keep (`sort`, `sub`, `q`). */
  extra?: Record<string, string>;
}) {
  const key = `${basePath}|${listingKey(source)}|${initial.page}`;
  // Back/Forward to an entry this listing marked: show what was read there before. A link or a
  // reload never restores — a new entry has no mark, and after a reload the in-memory store is empty.
  const [{ snapshotId, restored }] = useState(() => {
    if (typeof window === 'undefined') return { snapshotId: '', restored: null };
    const mark = historyMark();
    const snapshot = mark && mark.key === key ? snapshots.read(mark.id) : null;
    if (mark && snapshot) return { snapshotId: mark.id, restored: snapshot };
    snapshotSeq += 1;
    return { snapshotId: `${Date.now().toString(36)}-${snapshotSeq}`, restored: null };
  });
  const [state, setState] = useState<ListingState>(() => restored?.state ?? initialListingState(initial));
  const loaderRef = useRef<ListingLoader | null>(null);
  const moreRef = useRef<HTMLAnchorElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);
  const controlFocused = useRef(false);
  const stateRef = useRef(state);
  const sourceRef = useRef(source);
  // Latest values for the effects and callbacks below, kept outside render.
  useLayoutEffect(() => {
    stateRef.current = state;
    sourceRef.current = source;
  });

  // One loader per listing; a late answer after unmount is dropped.
  useEffect(() => {
    const start = stateRef.current;
    const loader = new ListingLoader(
      { items: start.items, page: start.page, hasMore: start.status !== 'done' },
      (page) => fetchListingPage(sourceRef.current, page),
      setState,
    );
    loaderRef.current = loader;
    return () => {
      loader.dispose();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, [key]);

  const scrollYRef = useRef(restored?.scrollY ?? 0);

  // Back to this listing: the products read before, at the same scroll position.
  useLayoutEffect(() => {
    if (restored) window.scrollTo(0, restored.scrollY);
  }, [restored]);

  // Mark this history entry as this listing's, once the router has settled on it.
  useEffect(() => {
    try {
      window.history.replaceState({ ...(window.history.state as object | null), [HISTORY_FIELD]: { key, id: snapshotId } }, '');
    } catch {
      // Without history state there is simply nothing to restore.
    }
  }, [key, snapshotId]);

  // Keep the snapshot current: the products after every page, the scroll position as it changes.
  useEffect(() => {
    snapshots.save(snapshotId, { state, scrollY: scrollYRef.current });
  }, [snapshotId, state]);
  // A layout effect, so the listener is gone before the next page scrolls itself to the top.
  useLayoutEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        scrollYRef.current = window.scrollY;
        snapshots.save(snapshotId, { state: stateRef.current, scrollY: scrollYRef.current });
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [snapshotId]);

  // Ask for the next page when the «more» link comes within reach; observed afresh after every page.
  useEffect(() => {
    const node = moreRef.current;
    if (state.status !== 'idle' || !node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loaderRef.current?.loadMore();
      },
      { rootMargin: PREFETCH_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [state.status, state.page]);

  // The control goes away at the end of the list; a keyboard user on it lands on the closing message, not on <body>.
  useEffect(() => {
    if (state.status === 'done' && controlFocused.current) {
      controlFocused.current = false;
      statusRef.current?.focus();
    }
  }, [state.status]);

  const loadMore = (event: MouseEvent) => {
    if (!loaderRef.current) return; // before hydration the link just navigates
    event.preventDefault();
    void loaderRef.current.loadMore();
  };

  const status =
    state.status === 'loading'
      ? 'جارٍ تحميل المزيد من المنتجات…'
      : state.status === 'error'
        ? 'تعذّر تحميل المزيد من المنتجات.'
        : state.status === 'done' && state.page > initial.page
          ? 'عُرضت كل المنتجات.'
          : '';

  return (
    <>
      {initial.page > 1 ? (
        <p className="listing-prev">
          <Link className="btn" href={pageHref(basePath, extra, initial.page - 1)} rel="prev">
            المنتجات السابقة
          </Link>
        </p>
      ) : null}
      <ul className="product-grid" aria-busy={state.status === 'loading'}>
        {state.items.map((product, index) => (
          <li key={product.id}>
            <ProductCard product={product} eager={index < 4} />
          </li>
        ))}
      </ul>
      <div className="listing-more">
        {/* Announced to screen readers; while loading, the control itself shows the progress. */}
        <p
          ref={statusRef}
          tabIndex={-1}
          className={state.status === 'loading' ? 'visually-hidden' : state.status === 'error' ? 'listing-more__status' : 'listing-more__status muted'}
          role="status"
          aria-live="polite"
        >
          {status}
        </p>
        {state.status !== 'done' ? (
          // One control from first page to last — «more», then progress, then retry — so keyboard focus is never dropped.
          <Link
            ref={moreRef}
            className="btn listing-more__control"
            href={pageHref(basePath, extra, state.page + 1)}
            rel="next"
            aria-disabled={state.status === 'loading' ? 'true' : undefined}
            onClick={loadMore}
            onFocus={() => (controlFocused.current = true)}
            onBlur={() => (controlFocused.current = false)}
          >
            {state.status === 'loading' ? <span className="listing-more__spinner" aria-hidden="true" /> : null}
            {state.status === 'loading' ? 'جارٍ التحميل…' : state.status === 'error' ? 'إعادة المحاولة' : 'عرض المزيد'}
          </Link>
        ) : null}
      </div>
    </>
  );
}
