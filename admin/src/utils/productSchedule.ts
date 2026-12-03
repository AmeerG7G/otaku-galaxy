/**
 * جدولة ظهور المنتج وطرحه للبيع (100، STEP 90) — تحويلٌ بين حقول النموذج وما
 * يُرسَل، والمرحلة كما يراها الزبون. التوقيت توقيت بغداد دائماً (`storeDate`).
 *
 * الخادم هو الحكم: الظهور والبيع يُحسمان وقت كل استعلام، والحالة هنا معاينةٌ
 * لما سيراه الزبون بالقيم المكتوبة — لا مصدر.
 */
import { isoToStoreParts, parseStoreDateTime } from './storeDate'

export type VisibilityMode = 'hidden' | 'scheduled' | 'now'
export type SaleMode = 'with_publish' | 'scheduled'
export type ProductLifecycle = 'hidden' | 'scheduled' | 'coming_soon' | 'sale_blocked' | 'on_sale'
export type SaleBlocker = 'NO_PRICE' | 'NO_STOCK' | 'NO_ACTIVE_DESIGN'

export const LIFECYCLE_LABEL: Record<ProductLifecycle, string> = {
  hidden: 'مخفي',
  scheduled: 'مجدول للظهور',
  coming_soon: 'قريباً',
  sale_blocked: 'ظاهر — البيع متعذّر',
  on_sale: 'يُباع',
}

export const LIFECYCLE_COLOR: Record<ProductLifecycle, string> = {
  hidden: 'default',
  scheduled: 'blue',
  coming_soon: 'gold',
  sale_blocked: 'red',
  on_sale: 'green',
}

export const SALE_BLOCKER_TEXT: Record<SaleBlocker, string> = {
  NO_PRICE: 'لا سعر للمنتج',
  NO_STOCK: 'لا مخزون',
  NO_ACTIVE_DESIGN: 'لا تصميم فعّال',
}

/** حقول الجدولة في النموذج — نصوص تُكتب باليد، لا لحظات. */
export interface ScheduleFields {
  visibility: VisibilityMode
  publishDate?: string
  publishTime?: string
  saleMode: SaleMode
  saleDate?: string
  saleTime?: string
}

export interface ScheduleLoaded {
  isActive: boolean
  publishAt?: string | null
  availableForSaleAt?: string | null
}

/** الحقول الابتدائية من المنتج المحمَّل (أو منتجٍ جديد: ظاهرٌ ويُباع فوراً). */
export function scheduleToFields(loaded: ScheduleLoaded | undefined, now = new Date()): ScheduleFields {
  const publishAt = loaded?.publishAt ?? null
  const saleAt = loaded?.availableForSaleAt ?? null
  const publish = publishAt ? isoToStoreParts(publishAt) : null
  const sale = saleAt ? isoToStoreParts(saleAt) : null
  const visibility: VisibilityMode =
    loaded && !loaded.isActive
      ? 'hidden'
      : publishAt && Date.parse(publishAt) > now.getTime()
        ? 'scheduled'
        : 'now'
  return {
    visibility,
    publishDate: publish?.date,
    publishTime: publish?.time,
    saleMode: saleAt ? 'scheduled' : 'with_publish',
    saleDate: sale?.date,
    saleTime: sale?.time,
  }
}

export type ScheduleResult =
  | { ok: true; isActive: boolean; publishAt: string | null; availableForSaleAt: string | null }
  | { ok: false; field: 'publishDate' | 'saleDate'; message: string }

/**
 * الحقول ← ما يُرسَل. موعدٌ لم يُغيَّر عن المحمَّل يُعاد كما هو ولو صار ماضياً
 * (لا يُرفض حفظُ منتجٍ ظهر في موعده). الموعد الجديد يجب أن يكون قادماً.
 */
export function scheduleFromFields(
  fields: ScheduleFields,
  loaded?: ScheduleLoaded,
  now = new Date(),
): ScheduleResult {
  const instant = (date: string | undefined, time: string | undefined, loadedIso: string | null | undefined) => {
    const parsed = parseStoreDateTime(date, time, { requireTime: true })
    if (parsed.kind !== 'ok') return parsed
    if (loadedIso && Date.parse(loadedIso) === Date.parse(parsed.iso)) return { kind: 'ok' as const, iso: loadedIso }
    if (Date.parse(parsed.iso) <= now.getTime()) {
      return { kind: 'error' as const, message: 'الموعد في الماضي — اختر تاريخاً ووقتاً قادمين (بتوقيت بغداد)' }
    }
    return parsed
  }

  let publishAt: string | null = null
  if (fields.visibility === 'scheduled') {
    const parsed = instant(fields.publishDate, fields.publishTime, loaded?.publishAt)
    if (parsed.kind === 'empty') return { ok: false, field: 'publishDate', message: 'اكتب موعد الظهور' }
    if (parsed.kind === 'error') return { ok: false, field: 'publishDate', message: parsed.message }
    publishAt = parsed.iso
  } else if (fields.visibility === 'hidden') {
    // المخفي يحفظ موعده المكتوب (إن وُجد) ليعود إليه حين يُنشر.
    const parsed = parseStoreDateTime(fields.publishDate, fields.publishTime, { requireTime: true })
    if (parsed.kind === 'error') return { ok: false, field: 'publishDate', message: parsed.message }
    publishAt = parsed.kind === 'ok' ? parsed.iso : null
  } else {
    // «الآن»: موعدٌ ماضٍ محفوظ يبقى سجلّاً؛ غيره يُمسح فيظهر فوراً.
    const kept = loaded?.publishAt
    publishAt = kept && Date.parse(kept) <= now.getTime() ? kept : null
  }

  let availableForSaleAt: string | null = null
  if (fields.saleMode === 'scheduled') {
    const parsed = instant(fields.saleDate, fields.saleTime, loaded?.availableForSaleAt)
    if (parsed.kind === 'empty') return { ok: false, field: 'saleDate', message: 'اكتب موعد البيع' }
    if (parsed.kind === 'error') return { ok: false, field: 'saleDate', message: parsed.message }
    availableForSaleAt = parsed.iso
    if (publishAt && Date.parse(availableForSaleAt) < Date.parse(publishAt)) {
      return { ok: false, field: 'saleDate', message: 'موعد البيع لا يسبق موعد الظهور' }
    }
  }
  return { ok: true, isActive: fields.visibility !== 'hidden', publishAt, availableForSaleAt }
}

/** هل يلزم السعر الآن؟ لا للمخفي ولا لـ«قريباً» (بيعٌ مجدول). */
export function priceRequired(fields: Pick<ScheduleFields, 'visibility' | 'saleMode'>): boolean {
  return fields.visibility !== 'hidden' && fields.saleMode !== 'scheduled'
}

/** «2027-02-23 09:00» بتوقيت بغداد. */
export function formatStoreInstant(iso: string): string {
  const { date, time } = isoToStoreParts(iso)
  return `${date} ${time}`
}

/**
 * ما سيراه الزبون بالقيم المكتوبة الآن — معاينة. المرحلة بالقاعدة نفسها التي
 * يحسم بها الخادم (`scheduleFields` في `catalogRepo.ts`).
 */
export function previewLifecycle(
  result: Extract<ScheduleResult, { ok: true }>,
  product: { price: number | null; stock: number },
  now = new Date(),
): { lifecycle: ProductLifecycle; blockers: SaleBlocker[] } {
  const blockers: SaleBlocker[] = []
  if (product.price === null) blockers.push('NO_PRICE')
  if (product.stock <= 0) blockers.push('NO_STOCK')
  const lifecycle: ProductLifecycle = !result.isActive
    ? 'hidden'
    : result.publishAt && Date.parse(result.publishAt) > now.getTime()
      ? 'scheduled'
      : result.availableForSaleAt && Date.parse(result.availableForSaleAt) > now.getTime()
        ? 'coming_soon'
        : blockers.includes('NO_PRICE')
          ? 'sale_blocked'
          : 'on_sale'
  return { lifecycle, blockers }
}
