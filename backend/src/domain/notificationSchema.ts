import { NOTIFICATION_TYPES, type NotificationType } from '../types/index.js';

/**
 * أيّ أنواع الإشعارات يقدر العميل على قراءتها (STEP 96).
 *
 * ═══════════════ لماذا ═══════════════
 *
 * تطبيق Android حتى 1.0.1 يقرأ النوع بـ`NotificationType.values.byName`:
 * نوعٌ لا يعرفه يرمي، فتسقط **قائمة الجرس كلها** (حادثة `restockScheduled`،
 * 2026-12-04). الاحتياط `unknown` في 1.0.2 لا يحمي النسخ المثبَّتة قبله. فكل
 * نوعٍ جديد يُخفى عن كل عميلٍ لم يعلن أنه يقرؤه.
 *
 * ═══════════════ الإعلان لا النسخة ═══════════════
 *
 * العميل الأحدث يرسل `X-Notification-Schema: 2`. لا يُستنتج من `X-App-Version`:
 * المتجر على الويب (BFF) ولوحة التحكم لا يرسلانه، ونسخةٌ لا تُعلن شيئاً هي
 * بالضبط النسخة القديمة التي يجب حمايتها. الغياب ⇒ المجموعة القديمة.
 *
 * ═══════════════ إضافة نوعٍ لاحقاً ═══════════════
 *
 * نوعٌ جديد لا يُضاف إلى المخطّط 2 بعد شحن تطبيقٍ يعلن 2، لأن ذلك التطبيق
 * أيضاً لا يعرفه (وإن كان يتحمّله بـ`unknown`): يُرفع الرقم إلى 3 ويُعلنه
 * التطبيق الذي يعرض النوع الجديد. الاختبار `notification-schema.test.ts` يثبّت
 * المجموعتين.
 */
export const NOTIFICATION_SCHEMA_HEADER = 'x-notification-schema';

/** ما يقرؤه `NotificationType` في التطبيق حتى 1.0.1 (f9b87dc) — حرفياً. */
export const LEGACY_NOTIFICATION_TYPES = [
  'orderAccepted',
  'orderRejected',
  'deliveryUpdate',
  'receiptReminder',
  'reviewApproved',
  'reviewRejected',
  'backInStock',
  'promotion',
  'rewardClaimed',
] as const satisfies readonly NotificationType[];

/** المخطّط 2 = تطبيق 1.0.2 والمتجر على الويب: كل الأنواع الحالية. */
const SCHEMA_2_TYPES: readonly NotificationType[] = NOTIFICATION_TYPES;

export const CURRENT_NOTIFICATION_SCHEMA = 2;

/** الأنواع المرئية لعميلٍ بحسب ما أعلنه. */
export function visibleNotificationTypes(declared: unknown): readonly NotificationType[] {
  const schema = typeof declared === 'string' ? Number.parseInt(declared.trim(), 10) : NaN;
  if (Number.isInteger(schema) && schema >= 2) return SCHEMA_2_TYPES;
  return LEGACY_NOTIFICATION_TYPES;
}
