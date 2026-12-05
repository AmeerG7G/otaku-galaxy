import type { AdminPushStatus } from '../api/adminAccountsApi'
import type { AudiencePreview, BroadcastResult } from '../types/notifications'

/**
 * رسالة نجاح البثّ — [STEP 95] لا تقول «وصل» ولا «أُرسل إلى الهواتف» أبداً.
 *
 * الردّ لا ينتظر FCM: السجلّ داخل التطبيق أُنشئ، والدفع وُضع في الطابور لمن
 * يؤهَّل، والنتيجة الفعلية (قبول FCM، الرفض، التخطّي) في سجلّ الحملة.
 */
export function broadcastSuccessText(result: BroadcastResult): string {
  if (result.replayed) return 'هذا البثّ أُرسل مسبقاً — لم يُكرَّر'
  const inApp = `أُنشئ الإشعار داخل التطبيق لـ${result.recipients} زبوناً`
  if (result.push.configured === false || result.push.provider === 'not_configured') {
    return `${inApp}. الإشعارات الفورية غير مُعدّة — لن يصل أيّ إشعار إلى الهواتف.`
  }
  if (typeof result.push.eligible === 'number') {
    return result.push.eligible > 0
      ? `${inApp}. وُضع الإشعار الفوري في طابور الإرسال لـ${result.push.eligible} منهم — تابع القبول والرفض في سجلّ الحملات.`
      : `${inApp}. لا أحد منهم يستقبل إشعاراً فورياً الآن (لا جهاز مسجّل أو العروض مطفأة).`
  }
  return `${inApp}. الإشعار الفوري يُرسل لاحقاً حسب تفضيلات كل زبون — تابع النتيجة في سجلّ الحملات.`
}

/** تنبيه جاهزية الدفع قبل الإرسال — بلا أرقام وهمية حين لا يعرفها الخادم. */
export function pushReachNotice(preview: AudiencePreview | undefined): {
  type: 'warning' | 'info'
  message: string
} | null {
  const push = preview?.push
  if (!push) return null
  if (!push.configured || !push.delivers) {
    return {
      type: 'warning',
      message: push.configured
        ? `مزوّد الإشعارات «${push.provider}» لا يرسل إلى هواتف حقيقية في هذه البيئة — سيظهر الإشعار داخل التطبيق فقط.`
        : 'الإشعارات الفورية غير مُعدّة في هذه البيئة — سيظهر الإشعار داخل التطبيق فقط، ولن يصل إلى الهواتف.',
    }
  }
  // [STEP 99] وضع الاختبار: الهواتف التي يصلها الدفع هي حسابات الاختبار وحدها.
  if (push.customerAudience === 'test_accounts') {
    return {
      type: 'warning',
      message:
        `وضع الاختبار: الإشعار الفوري يُرسل إلى حسابات الاختبار وحدها (${push.eligible} من ${preview!.recipients} هنا). ` +
        'بقية الزبائن يرونه داخل التطبيق فقط حتى يُفعَّل الإرسال للجميع.',
    }
  }
  const offersOff = push.withDevice - push.eligible
  const noDevice = preview!.recipients - push.withDevice
  const counts =
    `الإشعار الفوري يُرسل فقط لمن فعّل «العروض» وله جهاز مسجّل: ${push.eligible} من ${preview!.recipients}. ` +
    `${offersOff} أطفؤوا العروض، و${noDevice} بلا جهاز مسجّل. `
  // [STEP 96] زبونٌ أطفأ «العروض» لا يُرسل إليه إشعارٌ فوري — تفضيله لا يُتجاوز
  // أبداً، والمسؤول يعرف ذلك قبل الإرسال لا بعده.
  if (offersOff > 0) {
    return {
      type: 'warning',
      message:
        counts +
        'من أطفأ العروض لن يصله إشعارٌ فوري على هاتفه — يُحترم اختياره ولا يُتجاوز. ' +
        'الإشعار داخل التطبيق يُنشأ له مع ذلك ويراه في الجرس.',
    }
  }
  return {
    type: 'info',
    message: counts + 'القبول لدى FCM لا يضمن الظهور على الهاتف.',
  }
}

/**
 * جاهزية الإشعارات الفورية لهذه البيئة (STEP 95) — فوق صفحة الإشعارات.
 *
 * [CRITICAL] لا يستطيع المسؤول أن يفهم «أُنشئ» على أنه «وصل الهواتف» وهو لا
 * يرى أن الدفع غير مُعدّ. ومشروع Firebase ظاهرٌ هنا ليُرى بالعين أن الاختبار
 * لا يرسل عبر مشروع الإنتاج (ولا العكس).
 */
export function pushReadinessText(status: AdminPushStatus): {
  type: 'success' | 'warning'
  message: string
  description: string
} {
  if (!status.configured) {
    return {
      type: 'warning',
      message: 'الإشعارات الفورية غير مُعدّة في هذه البيئة',
      description:
        'كل إشعار يُنشأ داخل التطبيق فقط ولا يصل إلى أيّ هاتف' +
        (status.reason ? ` (${status.reason})` : '') +
        '.',
    }
  }
  if (status.delivers === false) {
    return {
      type: 'warning',
      message: `مزوّد الإشعارات «${status.provider ?? '—'}» لا يرسل إلى هواتف حقيقية`,
      description: 'هذه بيئة تطوير: لا يصل أيّ إشعار إلى الهواتف.',
    }
  }
  if (status.customerAudience === 'test_accounts') {
    return {
      type: 'warning',
      message: 'وضع الاختبار: الإشعار الفوري يصل حسابات الاختبار وحدها',
      description:
        (status.projectId ? `مشروع Firebase: ${status.projectId}. ` : '') +
        `حسابات الاختبار المسموح لها: ${status.testAccounts ?? 0}. ` +
        'بقية الزبائن يرون الإشعارات داخل التطبيق ولا تصل هواتفهم حتى يُفعَّل الإرسال للجميع على الخادم.',
    }
  }
  return {
    type: 'success',
    message: 'الإشعارات الفورية مُعدّة',
    description:
      (status.projectId ? `مشروع Firebase: ${status.projectId}. ` : '') +
      'الإرسال يتبع تفضيلات كل زبون؛ النتيجة الفعلية لكل حملة في سجلّ الحملات.',
  }
}
