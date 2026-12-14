import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { db, withTransaction } from '../database/pool.js';
import type pg from 'pg';
import { accountDeletionRepo } from '../repositories/accountDeletionRepo.js';
import { adminAuditRepo } from '../repositories/adminAuditRepo.js';
import { analyticsPeriodsRepo } from '../repositories/analyticsPeriodsRepo.js';
import { userRepo } from '../repositories/userRepo.js';
import { storage } from '../storage/index.js';
import type { AuthUser } from '../types/index.js';
import { Errors } from '../utils/errors.js';

/** أبجدية Crockford (بلا I L O U) — مرجعٌ يُملى عبر واتساب بلا لبس. */
const REFERENCE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function newReference(): string {
  let body = '';
  for (let i = 0; i < 10; i += 1) body += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  return `DEL-${body}`;
}

export interface AccountDeletionResult {
  reference: string;
  deletedAt: string;
  retainedOrders: number;
}

export const accountDeletionService = {
  /**
   * حذف الحساب بطلب صاحبه — فوري، في معاملة واحدة (STEP 78).
   *
   * ═══ التحقّق من الهوية ═══ لا رمز SMS ولا بريد في هذا المشروع (قرارٌ
   * أساسي). صاحب الحساب يثبت ملكيته بما تثبت به كل عملية حسّاسة أخرى:
   * جلسةٌ صالحة **و**كلمة المرور الآن (كتغيير كلمة المرور). الجلسة وحدها لا
   * تكفي — جهازٌ مفتوح في يد غيره لا يحذف الحساب. والمسار مقيَّد العدد
   * بالحساب (`accountDeletionRateLimiter`) فلا يصير بابَ تخمين لمن سرق جلسة.
   *
   * [CRITICAL] الحكم كله يُعاد تحت القفل: جلسةٌ أُبطلت (تغيير كلمة المرور،
   * إيقاف) أثناء الطلب لا تحذف شيئاً، وطلبٌ قيد التنفيذ يمنع الحذف — الدفع
   * عند الاستلام يعني أن التوصيل ما يزال يحتاج الرقم والعنوان.
   *
   * ما يُمحى وما يبقى: `accountDeletionRepo` (`ERASED_TABLES` / `RETAINED_TABLES`).
   */
  async deleteOwn(auth: AuthUser, input: { password: string; reason?: string | null }): Promise<AccountDeletionResult> {
    if (auth.role !== 'customer') {
      throw Errors.forbidden('حذف الحساب متاح لحسابات الزبائن فقط', 'ACCOUNT_DELETION_CUSTOMERS_ONLY');
    }

    const user = await userRepo.findById(db, auth.id);
    if (!user || user.role !== 'customer') throw Errors.unauthorized('الحساب غير موجود');
    // التجزئة قبل المعاملة: لا عمل bcrypt ثقيل داخل قفل الصفّ.
    // [CRITICAL] 400 لا 401 — خطأ إدخال لا رفضُ جلسة (انظر `changePassword`).
    if (!(await bcrypt.compare(input.password, user.password_hash))) {
      throw Errors.badRequest('كلمة المرور الحالية غير صحيحة', 'INVALID_CURRENT_PASSWORD');
    }

    const reason = input.reason?.trim() ? input.reason.trim() : null;

    return eraseCustomer(auth.id, reason, (locked) => {
      if (!locked || locked.role !== 'customer' || locked.phone === null) {
        throw Errors.unauthorized('الحساب غير موجود');
      }
      // كلمة مرورٍ تغيّرت أو جلسةٌ أُبطلت بين الفحص والقفل: لا حذف بإثباتٍ قديم.
      if (locked.password_hash !== user.password_hash || locked.token_version !== auth.sessionTokenVersion) {
        throw Errors.unauthorized('انتهت صلاحية الجلسة — سجّل الدخول من جديد', 'SESSION_REVOKED');
      }
    });
  },

  /**
   * حذف حساب زبون من اللوحة — المسؤول الأعلى وحده (قرار المالك 2026-12-14).
   *
   * القواعد نفسها كحذف صاحبه: فوري، الطلبات تبقى كاملة، وطلبٌ قيد التنفيذ
   * يمنع الحذف (409). الإثبات هنا كلمة مرور **المسؤول** الآن — جلسةُ لوحةٍ
   * مفتوحة وحدها لا تمحو حساب أحد — والمسار مقيَّد العدد بالمسؤول.
   *
   * [CRITICAL] الهدف زبونٌ فقط: معرّف مسؤول أو شاهدٌ محذوف ← 404، فلا يصير
   * المسار طريقاً لمحو حساب إداري.
   *
   * سطر التدقيق يُكتب **بعد** المحو (المحو يفرّغ تفاصيل سطور هذا الزبون)،
   * ولا يحمل إلا المرجع وعدد الطلبات الباقية — لا اسم ولا رقم ولا السبب.
   */
  async deleteByAdmin(
    actor: AuthUser,
    customerId: string,
    input: { password: string; reason?: string | null },
  ): Promise<AccountDeletionResult> {
    const admin = await userRepo.findById(db, actor.id);
    if (!admin) throw Errors.unauthorized('الحساب غير موجود');
    if (!(await bcrypt.compare(input.password, admin.password_hash))) {
      throw Errors.badRequest('كلمة المرور الحالية غير صحيحة', 'INVALID_CURRENT_PASSWORD');
    }
    const reason = input.reason?.trim() ? input.reason.trim() : null;

    return eraseCustomer(
      customerId,
      reason,
      (locked) => {
        if (!locked || locked.role !== 'customer' || locked.phone === null) {
          throw Errors.notFound('الزبون غير موجود');
        }
      },
      async (tx, result) => {
        await adminAuditRepo.record(tx, {
          actorId: actor.id,
          action: 'customer.deleted',
          targetType: 'customer',
          targetId: customerId,
          details: { reference: result.reference, retainedOrders: result.retainedOrders },
        });
      },
    );
  },
};

type LockedAccount = Awaited<ReturnType<typeof accountDeletionRepo.lockForDeletion>>;

/**
 * المحو نفسه في معاملة واحدة — مشتركٌ بين حذف صاحب الحساب وحذف المسؤول.
 * `check` يحكم تحت القفل (يرمي ليرفض)؛ `after` يكتب ما يخصّ المسار داخل المعاملة.
 */
async function eraseCustomer(
  userId: string,
  reason: string | null,
  check: (locked: LockedAccount) => void,
  after?: (tx: pg.PoolClient, result: AccountDeletionResult) => Promise<void>,
): Promise<AccountDeletionResult> {
  const { result, mediaKeys } = await withTransaction(async (tx) => {
    const locked = await accountDeletionRepo.lockForDeletion(tx, userId);
    check(locked);
    const phone = locked!.phone!;

    const orders = await accountDeletionRepo.orderCounts(tx, userId);
    if (orders.active > 0) {
      throw Errors.conflict(
        'لا يمكن حذف الحساب وله طلبٌ قيد التنفيذ — انتظر اكتماله أو تواصل مع الإدارة',
        'ACCOUNT_HAS_ACTIVE_ORDERS',
      );
    }

    const keys = await accountDeletionRepo.deletePersonalMedia(tx, userId);
    await accountDeletionRepo.erasePersonalRows(tx, userId, phone);
    await accountDeletionRepo.tombstone(tx, userId);
    // الزبون خرج من «الزبائن» ومن نشاطه اليومي: أيام الشهر المفتوح المحسوبة تُعاد.
    await analyticsPeriodsRepo.markOpenMonthsDirty(tx);
    const row = await accountDeletionRepo.record(tx, {
      reference: newReference(),
      userId,
      reason,
      retainedOrders: orders.total,
    });
    const done = { reference: row.reference, deletedAt: row.deleted_at.toISOString(), retainedOrders: orders.total };
    if (after) await after(tx, done);
    return { result: done, mediaKeys: keys };
  });

  // الملفات بعد الالتزام: حذفٌ تراجع لا يترك صوراً ممحوّة لحسابٍ باقٍ.
  // فشلُ ملفٍّ لا يُفشل الحذف — صفّه ذهب، ولا رابط يشير إليه بعد الآن.
  for (const key of mediaKeys) {
    await storage.remove(key).catch(() => undefined);
  }
  return result;
}
