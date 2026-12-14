import bcrypt from 'bcryptjs';
import { db } from '../database/pool.js';
import { adminAuditRepo } from '../repositories/adminAuditRepo.js';
import { userRepo } from '../repositories/userRepo.js';
import type { AuthUser } from '../types/index.js';
import { Errors } from '../utils/errors.js';
import { eraseCustomer, type AccountDeletionResult } from './accountDeletionService.js';

/**
 * حذف حساب زبون من اللوحة (STEP 101) — ملفٌّ إداري منفصل عن حذف الزبون لحسابه:
 * رسائل اللوحة عربية فقط، وملفّ `accountDeletionService` يراه الزبون فكل رسالة
 * فيه يجب أن تكون في المسرد الكردي (`tests/error-messages.test.ts`).
 */
export const adminCustomerDeletionService = {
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
  async deleteCustomer(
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
