import { db, withTransaction } from '../database/pool.js';
import { authSessionRepo } from '../repositories/authSessionRepo.js';
import {
  deviceTokenRepo,
  type DevicePlatform,
} from '../repositories/deviceTokenRepo.js';
import { adminPushRepo } from '../repositories/adminPushRepo.js';
import { Errors } from '../utils/errors.js';

/**
 * أجهزة الزبون لإشعارات الهاتف.
 *
 * [CRITICAL] الدفع **إضافة** فوق سجلّ الإشعارات داخل التطبيق، لا بديل عنه،
 * ولا يحدث هنا: كل سجلٍّ في `notifications` يضع صفّه في `push_outbox`
 * (زناد الهجرة ٠٧٠) وترسله `jobs/pushOutboxJob.ts` خارج الطلبات.
 */
/** [STEP 97] أقصى عدد أجهزة مفعّلة للزبون — الأقدم ظهوراً يُعطَّل عند التجاوز. */
export const MAX_ACTIVE_DEVICES_PER_CUSTOMER = 10;

export const pushService = {
  /** تسجيل جهاز — المستخدم من سياق المصادقة لا من الطلب. */
  /**
   * [STEP 97] حدٌّ تقني لا قاعدة عمل: زبونٌ واحد بأكثر من عشرة هواتف مفعّلة نادر،
   * وتجاوزُه يُعطّل الأقدم ظهوراً فقط — يعود حين يفتح ذلك الهاتف التطبيق.
   */
  async registerDevice(
    userId: string,
    input: { token: string; platform: DevicePlatform },
    sessionId: string | null = null,
  ) {
    // [SECURITY] رمزُ جهاز مسؤولٍ فعّال لا يُسجَّل جهازَ زبون: لا يُنقل منه
    // ولا يُضاعَف، فلا يصل إشعارُ زبونٍ متصفّحَ اللوحة ولا يُطفأ جهاز المسؤول.
    if (await adminPushRepo.isActiveAdminToken(db, input.token)) {
      throw Errors.conflict('هذا الجهاز مسجَّل للوحة التحكم', 'DEVICE_TOKEN_TAKEN');
    }
    // [STEP 94] الجهاز يُربط بجلسة من سجّله، تحت قفل صفّها: خروجٌ سبق التسجيل يُرى
    // فيُرفض (`SESSION_REVOKED`)، وخروجٌ تأخّر ينتظره فيعطّل الجهاز الجديد معه.
    const result = await withTransaction(async (tx) => {
      if (sessionId && !(await authSessionRepo.lockLive(tx, { id: sessionId, userId }))) {
        throw Errors.unauthorized('انتهت صلاحية الجلسة — سجّل الدخول من جديد', 'SESSION_REVOKED');
      }
      const registered = await deviceTokenRepo.register(tx, {
        userId,
        token: input.token,
        platform: input.platform,
        sessionId,
      });
      await deviceTokenRepo.capActive(tx, userId, MAX_ACTIVE_DEVICES_PER_CUSTOMER);
      return registered;
    });
    return { registered: true, created: result.created };
  },

  async unregisterDevice(userId: string, token: string) {
    const removed = await deviceTokenRepo.deactivate(db, userId, token);
    return { unregistered: removed };
  },

  async myDevices(userId: string) {
    return deviceTokenRepo.listMine(db, userId);
  },
};
