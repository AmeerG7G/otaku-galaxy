import { z } from 'zod';
import { APP_LOCALES } from '../utils/locale.js';
import { GENDERS } from '../types/index.js';
import { normalizeIraqiPhone } from '../utils/phone.js';
import {
  ADMIN_PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_MESSAGES,
  PASSWORD_MIN_LENGTH,
  passwordPatternProblem,
} from '../domain/passwordPolicy.js';

/**
 * رقم الهاتف — يُتحقَّق منه ثم **يُحوَّل** إلى الصيغة المعتمدة.
 *
 * المخرَج دائماً `+9647XXXXXXXXX`، فكل ما بعد التحقق (الخدمات، القاعدة،
 * مزوّد الرسائل) يتعامل مع تمثيل واحد لا غير. المستخدم يبقى حراً في كتابة
 * `07…` أو `+964…` أو `00964…` — التطبيع مسؤولية الخادم لا مسؤوليته.
 */
const phone = z
  .string()
  .refine((v) => normalizeIraqiPhone(v) !== null, {
    message: 'رقم الهاتف غير صالح — أدخل رقم موبايل عراقي مثل 07XXXXXXXXX',
  })
  .transform((v) => normalizeIraqiPhone(v)!);

/**
 * سياسة كلمة المرور عند **الضبط** (تسجيل، إعادة تعيين، تغيير) — القواعد في
 * `domain/passwordPolicy.ts`، وهذا غلافها لـzod.
 *
 * الحدّ الأعلى ٧٢ **بايتاً** لا حرفاً: bcrypt يتوقّف عند ٧٢ بايتاً ويتجاهل ما
 * بعدها بصمت، والحرف العربي بايتان في UTF-8 — أي أن عبارة مرور عربية من ٤٠
 * حرفاً كانت تُقتطع دون أن يعلم صاحبها. الرفض الصريح أصدق من الاقتطاع الصامت.
 *
 * ما يحتاج معرفة صاحب الحساب (رقمه، اسمه، دوره) تفحصه الخدمة بـ
 * `assertAcceptablePassword` قبل التجزئة.
 */
function settablePassword(minLength: number, minMessage: string) {
  return z
    .string()
    .min(minLength, minMessage)
    .refine((v) => Buffer.byteLength(v, 'utf8') <= PASSWORD_MAX_BYTES, {
      message: PASSWORD_MESSAGES.tooLong,
    })
    .superRefine((v, ctx) => {
      const problem = passwordPatternProblem(v);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    });
}

const newPassword = settablePassword(PASSWORD_MIN_LENGTH, PASSWORD_MESSAGES.tooShort);

/** كلمة مرور حساب مسؤول — حساباتٌ تقرأ بيانات كل الزبائن، فالحدّ ١٢. */
const adminNewPassword = settablePassword(ADMIN_PASSWORD_MIN_LENGTH, PASSWORD_MESSAGES.adminTooShort);

/**
 * كلمة المرور عند **الدخول** — تُقبل كما هي.
 *
 * [CRITICAL] لا يجوز تطبيق الحدّ الأدنى الجديد هنا. حسابات أُنشئت أيام
 * الحدّ القديم (ستة أحرف) ما تزال قائمة، وفرضُ الثمانية على الدخول كان
 * سيقفل أصحابها خارج حساباتهم بلا أي إشعار ولا مسار استرجاع — تشديدُ
 * سياسةٍ يجب أن يسري على ما يُضبط لاحقاً لا على ما ضُبط سلفاً.
 */
const loginPassword = z
  .string()
  .min(1, 'أدخل كلمة المرور')
  .max(200, 'كلمة المرور طويلة جداً');

/**
 * الأسماء: عربية وإنجليزية وأي نصّ يونيكود مشروع.
 *
 * لا قيد ASCII — الاسم العربي هو الحالة الغالبة هنا لا الاستثناء. المرفوض
 * هو محارف التحكّم ومحارف التنسيق غير المرئية (RLO وأخواتها)، فهي لا تظهر
 * للعين وتُستعمل لقلب اتجاه النصّ أو تهريب محتوى داخل اسمٍ يبدو عادياً.
 */
const NO_CONTROL_CHARS = /^[^\p{Cc}\p{Cf}]+$/u;

const username = z
  .string()
  .trim()
  .min(2, 'اسم المستخدم قصير جداً')
  .max(40, 'اسم المستخدم طويل جداً')
  .regex(NO_CONTROL_CHARS, 'الاسم يحتوي محارف غير مسموحة');

/** رمز التحقق: ستة أرقام، بلا فراغات داخلية. */
/**
 * الجنس — تعدادٌ مغلق لا نصّ حر.
 *
 * قيمةٌ حرة كانت ستصل القاعدة فيرفضها القيد بخطأ ٥٠٠ مبهم، أو تمرّ صيغةٌ
 * ثالثة لا تعرف طبقةُ العرض كيف تصرّف الخطاب معها.
 */
const gender = z.enum(GENDERS, {
  // «ذكراً» بالنصب: مفعولٌ به لفعل الأمر. وهي صيغة بقية رسائل هذا الملف
  // نفسه («اختر محافظة صالحة»، «اختر زبوناً واحداً على الأقل»).
  message: 'اختر ذكراً أو أنثى',
});

/**
 * [CRITICAL] الجنس **مطلوب** عند التسجيل الجديد وحده.
 *
 * الحسابات القائمة تبقى بلا قيمة (`NULL`) ولا يُطالب أصحابها بشيء لفتح
 * التطبيق؛ فرضُه هنا يضمن ألا ينمو عدد المجهولين مع كل تسجيل جديد.
 */
export const registerSchema = z.object({
  username,
  phone,
  password: newPassword,
  gender,
});

export const loginSchema = z.object({ phone, password: loginPassword });

/**
 * نسيت كلمة المرور — معلومات تعريفٍ للمسؤول، لا رمز.
 *
 * الأربعة تُحفظ كما أُرسلت لتقارنها الإدارة بالمخزَّن قبل التحقّق عبر
 * واتساب. تطابقُها لا يصادق أحداً — انظر `authService.forgotPassword`.
 * `levelKey` يُتحقَّق منه في الخدمة مقابل السلّم لا هنا (المصدر واحد).
 */
export const forgotPasswordSchema = z.object({
  phone,
  username,
  gender,
  levelKey: z.string().trim().min(1, 'مستوى غير معروف').max(32),
});

export const updateProfileSchema = z.object({
  username: username.optional(),
  /**
   * لغة المخاطبة المختارة في التطبيق.
   *
   * تُرسَل مع بقية الملف الشخصي لا في نقطةٍ خاصة: هي تفضيلُ مستخدمٍ كالجنس
   * والاسم، ونقطةٌ ثانية كانت ستعني مسارين يكتبان الجدول نفسه.
   */
  preferredLanguage: z.enum(APP_LOCALES).optional(),
  /**
   * مرجع الصورة كما يعيده مسار الرفع — نسبي (`/uploads/...`) وفق تمثيل
   * الوسائط الموحّد.
   *
   * الأصول الخارجية مرفوضة هنا عمداً: كان الشرط يقبل أي `https://…`، فيصلح
   * الحقل لتخزين رابط يملكه المستخدم ويُحمَّل عند كل عرض لصورته. الشكل وحده
   * لا يكفي أيضاً — الخدمة تتأكد أن المرجع ملفٌ في `media_files`.
   */
  avatarUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v.startsWith('/uploads/'), 'رابط صورة غير صالح — ارفع الصورة أولاً')
    .nullable()
    .optional(),
  /**
   * تعديل الجنس من الإعدادات. اختياري في الطلب (الغائب = لا تغيير)، ولا يقبل
   * `null`: لا مسار يعيد حساباً اختار صاحبُه إلى «مجهول».
   */
  gender: gender.optional(),
});

/** تغيير كلمة المرور من الإعدادات — مستخدم مسجّل دخوله بالفعل، بلا رمز تحقق. */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'أدخل كلمة المرور الحالية').max(200),
  newPassword,
});

/** حذف الحساب (STEP 78): كلمة المرور الآن، وسببٌ اختياري. */
export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'أدخل كلمة المرور').max(200),
  reason: z.string().max(500, 'السبب طويل — 500 حرف على الأكثر').nullish(),
});

/**
 * تذكرة الدخول التلقائي — شكلها وحده هنا؛ معرّفٌ ليس UUID يُرَدّ في الخدمة بالردّ
 * الموحَّد للتذكرة غير الصالحة (لا ‏422 يفرّق «مشوّهة» عن «مجهولة»).
 */
export const registrationClaimSchema = z.object({
  claimId: z.string().max(64),
  secret: z.string().max(128),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/**
 * المخطّطات نفسها لإدارة المسؤولين (`validators/adminAccounts.ts`) — سياسةٌ
 * واحدة للرقم وكلمة المرور والاسم، لا نسخةٌ ثانية تتباعد عنها.
 */
export {
  phone as iraqiPhoneSchema,
  newPassword as newPasswordSchema,
  adminNewPassword as adminNewPasswordSchema,
  loginPassword as currentPasswordSchema,
  username as usernameSchema,
};

/**
 * الحقول نفسها لمسار التحقق عبر واتساب (`validators/whatsappSignup.ts`) — مصدرٌ
 * واحد لقاعدة الرقم والاسم والجنس وكلمة المرور، لا نسخةٌ ثانية تنحرف عنه.
 */
export const whatsappSignupFields = { phone, username, gender, newPassword } as const;
