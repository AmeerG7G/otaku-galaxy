import { isoToStoreParts, parseStoreDateTime } from './storeDate'
import type { CampaignPayload, CampaignSkipReason, CampaignStatus } from '../types/discountCampaigns'

/**
 * «العروض والخصومات» (102) — نصوص اللوحة وتحويل النموذج إلى حمولة.
 * لا تسعير هنا: الأسعار والفائز وسبب التخطّي من الخادم.
 */

export const SKIP_REASON_LABELS: Record<CampaignSkipReason, string> = {
  excluded: 'مستثنى',
  unpriced: 'بلا سعر معلن',
  manual_offer: 'عليه عرض يدوي (سعر سابق)',
  pair_offer: 'عليه عرض قطعتين',
  amount_not_below_price: 'الخصم ≥ سعره',
  inactive: 'موقوف',
}

export const STATUS_LABELS: Record<CampaignStatus, { label: string; color: string }> = {
  draft: { label: 'مسودّة', color: 'default' },
  scheduled: { label: 'مجدولة', color: 'blue' },
  active: { label: 'نشطة', color: 'green' },
  paused: { label: 'موقوفة', color: 'orange' },
  expired: { label: 'انتهت مدّتها', color: 'default' },
  ended: { label: 'أُنهيت', color: 'red' },
}

/** لحظةٌ بتوقيت بغداد صراحةً — لا بمنطقة متصفّح المسؤول. */
export function storeMoment(iso: string): string {
  const { date, time } = isoToStoreParts(iso)
  return `${date} ${time}`
}

export interface CampaignFormValues {
  name: string
  amount: number
  startDate: string
  startTime: string
  noEnd: boolean
  endDate?: string
  endTime?: string
  categoryIds: string[]
  subcategoryIds: string[]
  productIds: string[]
  excludedProductIds: string[]
}

/** القيم ← حمولة الخادم، أو رسالة خطأ للمسؤول. */
export function toPayload(values: CampaignFormValues): { payload: CampaignPayload } | { error: string } {
  const start = parseStoreDateTime(values.startDate, values.startTime, { requireTime: true })
  if (start.kind !== 'ok') return { error: start.kind === 'error' ? `البدء: ${start.message}` : 'اكتب موعد البدء' }
  let endsAt: string | null = null
  if (!values.noEnd) {
    const end = parseStoreDateTime(values.endDate, values.endTime, { requireTime: true })
    if (end.kind !== 'ok') return { error: end.kind === 'error' ? `الانتهاء: ${end.message}` : 'اكتب موعد الانتهاء أو اختر «بلا انتهاء»' }
    if (new Date(end.iso).getTime() <= new Date(start.iso).getTime()) {
      return { error: 'الانتهاء يجب أن يكون بعد البدء' }
    }
    endsAt = end.iso
  }
  const scope = {
    categoryIds: values.categoryIds ?? [],
    subcategoryIds: values.subcategoryIds ?? [],
    productIds: values.productIds ?? [],
    excludedProductIds: values.excludedProductIds ?? [],
  }
  if (scope.categoryIds.length + scope.subcategoryIds.length + scope.productIds.length === 0) {
    return { error: 'اختر قسماً أو قسماً فرعياً أو منتجاً واحداً على الأقل' }
  }
  const excluded = new Set(scope.excludedProductIds)
  if (scope.productIds.some((id) => excluded.has(id))) {
    return { error: 'منتجٌ لا يكون مشمولاً ومستثنى في الحملة نفسها' }
  }
  return {
    payload: { name: values.name.trim(), amount: values.amount, startsAt: start.iso, endsAt, ...scope },
  }
}
