import type { BirthdayReward, BirthdayRewardStatus } from '../types/notifications'

export const BIRTHDAY_STATUS_LABELS: Record<BirthdayRewardStatus, { label: string; color: string }> = {
  available: { label: 'متاحة اليوم', color: 'green' },
  redeemed: { label: 'استُعملت', color: 'blue' },
  expired: { label: 'انتهت بلا استعمال', color: 'default' },
}

/** حالة الإشعار الفوري كما في الصندوق — بلا «وصل». */
export function birthdayPushLabel(reward: BirthdayReward): string {
  const n = reward.notification
  if (!n) return 'بلا إشعار'
  const push = n.push
  const inApp = n.read ? 'قُرئ داخل التطبيق' : 'أُنشئ داخل التطبيق'
  if (!push) return inApp
  switch (push.status) {
    case 'pending':
      return `${inApp} · فوري: في الطابور`
    case 'sent':
      return `${inApp} · فوري: قبلته FCM`
    case 'failed':
      return `${inApp} · فوري: فشل${push.lastError ? ` (${push.lastError})` : ''}`
    case 'skipped':
      return `${inApp} · فوري: تُخطّي${push.lastError ? ` (${push.lastError})` : ''}`
    default:
      return `${inApp} · فوري: ${push.status}`
  }
}
