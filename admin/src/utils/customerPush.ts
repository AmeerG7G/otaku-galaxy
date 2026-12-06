import type { CustomerPrefKey, CustomerPushDevice, CustomerPushRow } from '../types/notifications'

/** أسماء التفضيلات كما يراها الزبون في التطبيق (`prefOrders`…) — وما يحكمه كلٌّ منها. */
export const CUSTOMER_PREF_LABELS: Record<CustomerPrefKey, { label: string; governs: string }> = {
  orders: { label: 'الطلبات', governs: 'قبول/رفض الطلب، التوصيل، الاستلام وتذكير التقييم' },
  reviews: { label: 'التقييمات', governs: 'اعتماد التقييم أو رفضه' },
  stock: { label: 'توفر المنتجات', governs: 'عاد للمخزون، موعد التوفر' },
  offers: { label: 'العروض', governs: 'الإعلانات والرسائل المرسلة من اللوحة' },
  points: { label: 'نقاط المجرّة', governs: 'ميزة مستوى' },
  birthday: { label: 'عيد الميلاد', governs: 'إشعار هدية عيد الميلاد' },
}

export const CUSTOMER_PREF_ORDER: CustomerPrefKey[] = ['orders', 'reviews', 'stock', 'offers', 'points', 'birthday']

export function deviceStateLabel(device: CustomerPushDevice): { label: string; color: string } {
  if (device.reachable) return { label: 'يصله الإشعار الفوري', color: 'green' }
  if (device.reason === 'session_ended') return { label: 'انتهت جلسته — لا يصله', color: 'orange' }
  return { label: 'معطّل — لا يصله', color: 'default' }
}

const SKIP_REASONS: Record<string, string> = {
  pref_disabled: 'أطفأ الزبون هذا النوع',
  no_devices: 'لا جهاز مسجّل يصله',
  push_not_configured: 'الدفع غير مُعدّ على الخادم',
  test_mode: 'وضع الاختبار — الدفع لحسابات الاختبار وحدها',
}

/** حالة الدفع كما في الصندوق — «قبلته FCM» لا «وصل»: الوصول إلى الهاتف لا يُثبته الخادم. */
export function pushRowLabel(row: CustomerPushRow): { label: string; color: string } {
  switch (row.status) {
    case 'pending':
      return { label: row.attempts > 0 ? 'يُعاد إرساله' : 'في الطابور', color: 'processing' }
    case 'sent':
      return { label: `قبلته FCM لـ${row.devicesAccepted ?? 0} جهاز`, color: 'blue' }
    case 'failed':
      return { label: 'فشل', color: 'red' }
    case 'skipped':
      return { label: `لم يُرسل: ${SKIP_REASONS[row.lastError ?? ''] ?? row.lastError ?? '—'}`, color: 'default' }
    default:
      return { label: row.status, color: 'default' }
  }
}
