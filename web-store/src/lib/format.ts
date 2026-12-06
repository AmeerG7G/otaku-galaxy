/**
 * Display helpers shared by server and client components.
 *
 * Prices follow the mobile app exactly (`priceIqd`: "{amount} د.ع", whole
 * dinars, Western digits) so the same order never reads differently on the
 * website and in the app. These helpers only format; every amount shown at
 * checkout comes from the server.
 */

import type { Governorate } from './types';

export function formatIqd(amount: number): string {
  // A no-break space keeps the amount and its currency on one line on narrow screens.
  return `${Math.round(amount).toFixed(0)}\u00A0د.ع`;
}

/**
 * The delivery price shown for a governorate in the picker: its zone range when it has
 * zones («3000–4000 د.ع» for Najaf — a zone fee replaces the flat fee, BR-05), else its fee.
 */
export function governorateFeeLabel(governorate: Pick<Governorate, 'deliveryFee' | 'zoneFeeMin' | 'zoneFeeMax'>): string {
  const { zoneFeeMin: min, zoneFeeMax: max } = governorate;
  if (min == null || max == null) return formatIqd(governorate.deliveryFee);
  if (min === max) return formatIqd(min);
  return `${Math.round(min).toFixed(0)}–${Math.round(max).toFixed(0)}\u00A0د.ع`;
}

/** «قطعتان بـ7000 د.ع» — the two-piece offer label; `null` when the product has none. */
export function pairOfferLabel(pairPrice: number | null | undefined): string | null {
  return pairPrice === null || pairPrice === undefined ? null : `قطعتان بـ${formatIqd(pairPrice)}`;
}

/** Shown instead of a price while it is not announced (migration 084). */
export const PRICE_COMING_SOON = 'قريباً — السعر يُعلن لاحقاً';

/** The store's UTC offset (Baghdad, +03:00, no DST since 2008). */
const STORE_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * «2026-10-13» — the calendar day in the store's timezone as `YYYY-MM-DD`,
 * like the app's `formatStoreIsoDate` (STEP 77: availability dates are numeric,
 * never a month name). The dashboard stores a chosen day as Baghdad midnight
 * (21:00Z the previous day), so a UTC or browser-local reading would show the
 * day before.
 */
export function formatStoreDate(value: string | Date): string {
  const store = new Date((typeof value === 'string' ? new Date(value) : value).getTime() + STORE_OFFSET_MS);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${store.getUTCFullYear()}-${two(store.getUTCMonth() + 1)}-${two(store.getUTCDate())}`;
}

/**
 * The expected-availability date a shopper sees, or `null` — the app's
 * `Product.displayRestockAt`, one rule on both clients:
 * - no announced price: the date while it is still ahead (not buyable now);
 * - priced, out of stock, dated: «قريباً يتوفر» with its date;
 * - in stock: never (stock is the source of truth, not the date).
 */
export function displayRestockAt(
  product: { price: number | null; stock: number; restockAt: string | null },
  now: Date = new Date(),
): string | null {
  // A malformed date is shown as no date, never as a fabricated one.
  if (!product.restockAt || Number.isNaN(Date.parse(product.restockAt))) return null;
  if (product.price === null) return new Date(product.restockAt) > now ? product.restockAt : null;
  return product.stock <= 0 ? product.restockAt : null;
}

/**
 * «ذكرني» (2026-11-20): a product whose price is not announced and whose expected
 * date is still ahead — the same rule as the API (`isReminderEligible`) and the app
 * (`Product.remindMeEligible`). The catalog never returns an inactive product to a
 * shopper, so "active" is implied. No date, or a past date: no button.
 */
export function isReminderEligible(
  product: { price: number | null; restockAt: string | null },
  now: Date = new Date(),
): boolean {
  if (product.price !== null || !product.restockAt || Number.isNaN(Date.parse(product.restockAt))) return false;
  return new Date(product.restockAt) > now;
}

export const COMING_SOON = 'قريباً يتوفر';

/**
 * «2027-02-23 09:00» in the store's timezone, like the app's
 * `formatStoreIsoDateTime`: the time is dropped at midnight («2027-02-23»), so a
 * day-only schedule never reads «00:00». Numeric, 24-hour.
 */
export function formatStoreDateTime(value: string | Date): string {
  const store = new Date((typeof value === 'string' ? new Date(value) : value).getTime() + STORE_OFFSET_MS);
  const date = formatStoreDate(value);
  if (store.getUTCHours() === 0 && store.getUTCMinutes() === 0) return date;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date} ${two(store.getUTCHours())}:${two(store.getUTCMinutes())}`;
}

/**
 * What replaces the price (and the add-to-cart button) on a product that cannot
 * be bought yet: the sales date of a scheduled «coming soon» product (100), the
 * app's `notOnSaleLabel` — the Baghdad calendar day, numeric — otherwise the
 * price-not-announced label (084). Never compared with the browser clock: the
 * API sends the date only while sales are still closed.
 */
export function notOnSaleLabel(product: { availableForSaleAt?: string | null }): string {
  const at = product.availableForSaleAt;
  return at && !Number.isNaN(Date.parse(at)) ? `قريباً — يُطرح للبيع ${formatStoreDateTime(at)}` : PRICE_COMING_SOON;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING_ADMIN_CONFIRMATION: 'بانتظار تأكيد الإدارة',
  CONFIRMED: 'تم تأكيد الطلب',
  PREPARING: 'قيد التجهيز',
  OUT_FOR_DELIVERY: 'في الطريق إليك',
  COMPLETED: 'تم الاستلام',
  REJECTED: 'مرفوض',
};

/** An unknown status (a later API) reads as «قيد المعالجة», never as a raw English code. */
export function orderStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? 'قيد المعالجة';
}

/** "2026/10/17 14:30" in the store's timezone (Baghdad), as the app shows it. */
export function formatDateTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Baghdad',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}/${pick('month')}/${pick('day')} ${pick('hour')}:${pick('minute')}`;
}

/** "+9647XXXXXXXXX" (stored form) → "07XXXXXXXXX" (what Iraqi customers type and read). */
export function localPhone(e164: string): string {
  return e164.startsWith('+964') ? `0${e164.slice(4)}` : e164;
}

/**
 * «ينتهي العرض: 2026/12/05 21:00» — a discount campaign's end (102) in the
 * store's timezone, or `null` when there is no campaign or it has no end.
 * The date comes from the API; nothing is computed about the price here.
 */
export function campaignEndsLabel(endsAt: string | null | undefined): string | null {
  if (!endsAt || Number.isNaN(Date.parse(endsAt))) return null;
  return `ينتهي العرض: ${formatDateTime(endsAt)}`;
}
