import { Router } from 'express';
import { authController } from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import {
  accountDeletionRateLimiter,
  accountRequestRateLimiter,
  authRateLimiter,
  loginRateLimiter,
  registrationClaimRateLimiter,
} from '../middleware/error-handler.js';

export const authRoutes = Router();

/**
 * لكل غرض دلوه.
 *
 * كانت النقاط تتقاسم نسخةً واحدة من الحدّ (10 طلبات/15 دقيقة لكل IP)، فرحلةُ
 * تسجيلٍ واحدة تستهلك نصفه ثم يُرفض *تسجيل الدخول* أيضاً بـ429. الفصل هنا
 * يجعل استهلاك مسارٍ لا يُغلق مساراً آخر.
 *
 * ═══ ما لم يعد هنا ═══ `/verify` و`/resend-code` و`/reset-password`:
 * كانت مسارات رمز SMS. التسجيل ونسيان كلمة المرور صارا **طلبين** تحسمهما
 * الإدارة من اللوحة بعد تحقّق واتساب — انظر `authService` و
 * `routes/admin.ts` (`/account-requests`). لا مسار عام يفعّل حساباً أو
 * يغيّر كلمة مرور بلا جلسة.
 */
const floodGuard = authRateLimiter();

authRoutes.post('/register', floodGuard, accountRequestRateLimiter(), authController.register);
authRoutes.post('/login', floodGuard, loginRateLimiter(), authController.login);
// الدخول التلقائي بعد موافقة الإدارة — تذكرةٌ أصدرها `/register` تُستبدل بجلسة
// مرةً واحدة (`registrationClaimService`). لا يفعّل حساباً: الموافقة قرار اللوحة.
authRoutes.post('/register/claim', registrationClaimRateLimiter(), authController.claimRegistration);
authRoutes.post('/forgot-password', floodGuard, accountRequestRateLimiter(), authController.forgotPassword);

// تجديد جلسة الزبون عند نشاطٍ حقيقي — انظر `domain/session.ts`.
authRoutes.post('/session/renew', authenticate, authController.renewSession);
// خروج هذا الجهاز وحده — يُبطل جلسة التوكن المرسَل (STEP 94). بلا `authenticate`
// عمداً: التحقق من التوقيع في الخدمة، والردّ ٢٠٠ للتوكن المنتهي أو الذي خرج.
authRoutes.post('/logout', authController.logout);

authRoutes.get('/me', authenticate, authController.me);
authRoutes.patch('/me', authenticate, authController.updateProfile);
authRoutes.patch('/me/password', authenticate, authController.changePassword);
// [STEP 78] حذف الحساب بطلب صاحبه — جلسةٌ وكلمة المرور الآن، وسقفٌ بالحساب.
authRoutes.post('/me/delete', authenticate, accountDeletionRateLimiter(), authController.deleteAccount);
