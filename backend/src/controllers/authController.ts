import { trackingService } from '../services/trackingService.js';
import type { RequestHandler } from 'express';
import { accountDeletionService } from '../services/accountDeletionService.js';
import { authService } from '../services/authService.js';
import { registrationClaimService } from '../services/registrationClaimService.js';
import { ok } from '../utils/response.js';
import { parse } from '../utils/zod.js';
import {
  changePasswordSchema,
  deleteAccountSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  registrationClaimSchema,
  updateProfileSchema,
} from '../validators/auth.js';

export const authController = {
  register: (async (req, res) => {
    const input = parse(registerSchema, req.body);
    const result = await authService.register(input);
    // 202 لا 201: أُنشئ طلبٌ ينتظر قراراً، لا حسابٌ جاهز.
    return ok(res, result, 'استلمنا طلبك — ستتواصل معك الإدارة عبر واتساب لتأكيد إنشاء الحساب', 202);
  }) as RequestHandler,

  login: (async (req, res) => {
    const input = parse(loginSchema, req.body);
    const result = await authService.login(input.phone, input.password);
    // [D3] تسجيل دخول زبون — عدّادٌ في يومه، مطفأ افتراضياً.
    if (result.user.role === 'customer') trackingService.customerLogin(result.user.id);
    return ok(res, result, 'تم تسجيل الدخول');
  }) as RequestHandler,

  /**
   * الدخول التلقائي بعد الموافقة: ‏202 `{status: 'pending'}` ما دام الطلب معلَّقاً،
   * و‏200 `{token, user}` — عقد الدخول بالضبط — بعدها.
   */
  claimRegistration: (async (req, res) => {
    const input = parse(registrationClaimSchema, req.body);
    const result = await registrationClaimService.exchange(input);
    if (result.status === 'pending') {
      return ok(res, { status: 'pending', expiresAt: result.expiresAt }, 'طلبك قيد مراجعة الإدارة', 202);
    }
    if (result.user.role === 'customer') trackingService.customerLogin(result.user.id);
    return ok(res, { token: result.token, user: result.user }, 'تم تسجيل الدخول');
  }) as RequestHandler,

  forgotPassword: (async (req, res) => {
    const input = parse(forgotPasswordSchema, req.body);
    const result = await authService.forgotPassword(input);
    return ok(res, result, 'استلمنا طلبك — ستتواصل معك الإدارة عبر واتساب لإعادة تعيين كلمة المرور', 202);
  }) as RequestHandler,

  /**
   * خروج هذا الجهاز (STEP 94) — بلا وسيط المصادقة: التوكن المنتهي أو الذي خرج من
   * قبل يأخذ `200` أيضاً (`revoked: false`)، فالخروج المكرَّر لا يبدو للعميل خطأً.
   */
  logout: (async (req, res) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    return ok(res, await authService.logout(token), 'تم تسجيل الخروج');
  }) as RequestHandler,

  renewSession: (async (req, res) => {
    const result = await authService.renewSession(req.auth!);
    return ok(res, result);
  }) as RequestHandler,

  me: (async (req, res) => {
    const user = await authService.me(req.auth!);
    return ok(res, { user });
  }) as RequestHandler,

  updateProfile: (async (req, res) => {
    const input = parse(updateProfileSchema, req.body);
    const user = await authService.updateProfile(req.auth!, input);
    return ok(res, { user });
  }) as RequestHandler,

  changePassword: (async (req, res) => {
    const input = parse(changePasswordSchema, req.body);
    // تغيير كلمة المرور يُبطل الجلسات السابقة، فيُعاد توكن جديد لهذا الجهاز
    // كي لا يخرج صاحبُ الطلب من التطبيق فور نجاح العملية.
    const result = await authService.changePassword(
      req.auth!,
      input.currentPassword,
      input.newPassword,
    );
    return ok(res, result, 'تم تغيير كلمة المرور بنجاح');
  }) as RequestHandler,

  deleteAccount: (async (req, res) => {
    const input = parse(deleteAccountSchema, req.body);
    const result = await accountDeletionService.deleteOwn(req.auth!, input);
    return ok(res, result, 'تم حذف حسابك');
  }) as RequestHandler,
};
