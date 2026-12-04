import bcrypt from 'bcryptjs';
import { assertAcceptablePassword } from '../domain/passwordPolicy.js';
import type pg from 'pg';
import type { AppLocale } from '../utils/locale.js';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { db, withTransaction } from '../database/pool.js';
import { adminEvents } from './adminEvents.js';
import { adminPushRepo } from '../repositories/adminPushRepo.js';
import { mediaRepo } from '../repositories/mediaRepo.js';
import { userRepo, toPublicUser, type UserRow } from '../repositories/userRepo.js';
import type { AuthUser, Gender, PublicUser } from '../types/index.js';
import { AppError, Errors } from '../utils/errors.js';
import { accountRequestRepo } from '../repositories/accountRequestRepo.js';
import { findLevel } from '../domain/galaxyPoints.js';
import { loginThrottleRepo } from '../repositories/loginThrottleRepo.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { RENEW_MIN_TOKEN_AGE_SECONDS } from '../domain/session.js';
import { authSessionRepo } from '../repositories/authSessionRepo.js';
import { deviceTokenRepo } from '../repositories/deviceTokenRepo.js';
import { sessionIdOf, sessionService, tokenSha256 } from './sessionService.js';
import { registrationClaimService, type RegistrationClaimTicket } from './registrationClaimService.js';

export interface AuthResult {
  token: string;
  user: PublicUser;
}

// التوقيع في `sessionService`: كل توكنٍ يصدر لجلسةٍ في `auth_sessions` (STEP 94)،
// والمدّة من الدور لا من البيئة — انظر `domain/session.ts`.

export interface LogoutResult {
  loggedOut: true;
  /** هل أنهى **هذا** الطلب جلسةً حيّة؟ `false` = كانت منتهية أو خرجت من قبل. */
  revoked: boolean;
}

export interface RenewResult {
  renewed: boolean;
  /** التوكن الجديد — غائبٌ حين لم يُجدَّد (`renewed: false`). */
  token?: string;
  /** موعد انتهاء الجلسة بعد هذا الردّ (الجديدة أو القائمة)، ISO. */
  expiresAt: string | null;
}

/**
 * الصورة الشخصية يجب أن تكون ملفاً **رفعه هذا المستخدم** عبر `POST /api/uploads`.
 *
 * قَبولُ أي رابط خارجي كان يحوّل الحقل إلى قناة تتبّع: يضع المستخدم رابط
 * خادم يملكه، فيصير كل عرضٍ لصورته تسريباً لعنوان المُشاهِد وبصمة متصفحه
 * إلى طرف ثالث — ويصلح الحقل نفسه لاستضافة محتوى متغيّر بعد الحفظ.
 *
 * [SECURITY] والوجودُ في `media_files` وحده لا يكفي: صورةُ زبونٍ آخر
 * (في المجتمع مثلاً) موجودةٌ في الجدول وليست ملكاً للسائل. الشرط
 * `uploaded_by = السائل`. القيمة الحالية نفسها تمرّ بلا فحص — تطبيقٌ يعيد
 * إرسال الصورة القائمة مع تعديل الاسم لا يجوز أن يُرفض لأن صفّها فقد
 * رافعَه لاحقاً.
 */
async function assertOwnedAvatar(
  user: { id: string; avatar_url: string | null },
  avatarUrl: string | null | undefined,
) {
  if (avatarUrl === undefined) return undefined;
  if (avatarUrl === null) return null;
  const trimmed = avatarUrl.trim();
  if (!trimmed) return null;
  if (trimmed === user.avatar_url) return trimmed;

  const media = await mediaRepo.findByUrl(db, trimmed);
  if (!media || media.uploaded_by !== user.id) {
    throw Errors.badRequest('صورة الملف الشخصي غير صالحة — أعد رفعها', 'INVALID_AVATAR_URL');
  }
  return trimmed;
}

/**
 * تجزئةٌ وهمية لرقمٍ بلا حساب — بالكلفة نفسها (`bcryptRounds`).
 *
 * [SECURITY] كان الدخول برقمٍ غير مسجَّل يعود فوراً بلا bcrypt، والمسجَّل بعد
 * ~٧٠ ملّي ثانية من المقارنة — فرقٌ يُقاس من الخارج ويكشف أيّ الأرقام لها
 * حسابات رغم أن الرسالة واحدة. والتسجيل كذلك: الرقم المأخوذ والطلب المعلَّق لا
 * يجزّئان كلمة مرور. الآن يمرّ كل مسارٍ بكلفة bcrypt واحدة. القيمة عشوائية لكل
 * عملية، فلا كلمة مرور تطابقها.
 */
let dummyHash: Promise<string> | null = null;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function dummyPasswordHash(): Promise<string> {
  dummyHash ??= bcrypt.hash(randomBytes(24).toString('hex'), config.bcryptRounds);
  return dummyHash;
}
async function spendHashTime(password: string): Promise<void> {
  await bcrypt.compare(password, await dummyPasswordHash());
}

/**
 * إيصال طلب تسجيلٍ لا يُميَّز عن الحقيقي — للرقم المفعَّل سلفاً.
 *
 * المعرّف عشوائي ولا يقابله صفّ: العميلان لا يستعملانه (لا متابعة بالمعرّف)،
 * ولا مسار عام يقرأ طلباً بمعرّفه.
 */
function indistinguishableReceipt() {
  return {
    request: { id: randomUUID(), status: 'pending' as const, createdAt: new Date().toISOString() },
    // تذكرةٌ وهمية بالشكل نفسه: غيابها كان سيكشف أن الرقم له حساب.
    claim: registrationClaimService.decoy(),
  };
}

export const authService = {
  /**
   * إنشاء حساب — طلبٌ تحسمه الإدارة، لا رمزٌ يُرسل.
   *
   * ═══ القرار ═══ لا SMS ولا بريد. الزبون يملأ الاستمارة نفسها كما كانت
   * (الاسم، الرقم، كلمة المرور، الجنس)، والخادم:
   *   ١. ينشئ صفّ `users` **غير مفعَّل** (`phone_verified_at IS NULL`) يحمل
   *      تجزئة كلمة المرور — الآلية القائمة أصلاً للحساب المعلَّق، وبوّابة
   *      الدخول ترفضه حتى تفعّله الإدارة.
   *   ٢. ينشئ طلب `registration` معلَّقاً تراه اللوحة.
   * الإدارة تتحقّق عبر واتساب يدوياً ثم توافق (`adminService.approveAccountRequest`)
   * فيُفعَّل الحساب — أو ترفض فيبقى الطلب في السجل.
   *
   * [CRITICAL] الرقم المسجَّل بلا تفعيل **ليس** رقماً مأخوذاً: إعادة التسجيل
   * تستأنف الطلب المعلَّق بدل أن تكدّس نسخاً، وتُحدّث ما **أرسله** الطالب في
   * الطلب ليراه المسؤول. الرقم المفعَّل وحده هو المأخوذ.
   *
   * [SECURITY] ما دام للرقم طلبٌ **معلَّق**، فالاستئناف **لا يمسّ كلمة مرور**
   * الحساب. كان يكتب كلمة المرور الجديدة فوق الأولى، فمن يعرف رقم شخصٍ ينتظر
   * الموافقة يعيد التسجيل بكلمته هو، ثم يتحقّق المسؤول عبر واتساب من صاحب
   * الرقم الحقيقي ويوافق — فيُفعَّل الحساب بكلمة المهاجم. الآن تُفعِّل الموافقةُ
   * كلمةَ صاحب الطلب المعلَّق. الاسم والجنس (بياناتٌ لا اعتماد) يُحدَّثان كما
   * كانا، ويعدّلهما صاحب الحساب بعد الدخول إن شاء. من نسي كلمته قبل الموافقة
   * يطلب إعادة تعيين من «نسيت كلمة المرور».
   *
   * بلا طلبٍ معلَّق (رُفض الطلب السابق، أو صفٌّ قديم بلا طلب) فهذا تسجيلٌ
   * جديد على صفٍّ غير مفعَّل: تُكتب بياناته كما أُرسلت، ويُفتح طلبٌ جديد.
   */
  async register(input: {
    username: string;
    phone: string;
    password: string;
    gender: Gender;
  }) {
    // قبل أي قراءة: كلمةٌ تحوي رقم الطالب أو اسمه تُرفض أياً كان مآل الرقم.
    assertAcceptablePassword(input.password, {
      identities: [{ phone: input.phone, username: input.username }],
    });
    const existing = await userRepo.findByPhone(db, input.phone);

    // [SECURITY] رقمٌ مفعَّل: ردٌّ **مطابق** لطلبٍ جديد (202 وإيصالٌ معلَّق)، لا
    // 409 `PHONE_TAKEN`. كان الفرق يجعل التسجيل أداةَ تعداد لأرقام الزبائن. لا
    // شيء يُكتب ولا تُنبَّه الإدارة؛ صاحب الرقم الحقيقي يدخل بكلمته أو يطلب
    // إعادة تعيينها — والعميلان يقولان له ذلك تحت إيصال الطلب.
    if (existing && existing.phone_verified_at !== null) {
      await spendHashTime(input.password);
      return indistinguishableReceipt();
    }

    const hasPendingRequest = async (client: pg.Pool | pg.PoolClient, phone: string) =>
      (await accountRequestRepo.findLatest(client, 'registration', phone))?.status === 'pending';

    // التجزئة قبل المعاملة عمداً (لا عمل حسابيّ ثقيل داخل قفل)، وبعد
    // الفحوص: الرقم المأخوذ واستئناف المعلَّق لا يكتبان كلمة مرور، فلا تُستهلك
    // عليهما دورة bcrypt.
    const resumesPending = existing !== null && (await hasPendingRequest(db, existing.phone));
    // الاستئناف لا يكتب كلمة مرور، لكنه يدفع كلفة bcrypt واحدة: زمن الردّ لا
    // يجوز أن يميّز «رقمٌ له طلب معلَّق» من «رقمٌ جديد».
    //
    // [SECURITY] تذكرة الدخول التلقائي (`registrationClaimService`) لمن يعرف كلمة
    // الحساب المعلَّق وحده: المقارنة هنا هي نفسها كلفة التجزئة المطلوبة، فتُصدر
    // التذكرة لمن طابقت كلمتُه الكلمةَ المعلَّقة فقط — وإلا أخذ من يعرف الرقم
    // جلسةَ صاحبه بعد الموافقة. الردّ لا يقول «كلمة خاطئة»: الإيصال نفسه بلا تذكرة.
    let passwordHash: string | null = null;
    let resumeProvesPassword = false;
    if (resumesPending && existing) {
      resumeProvesPassword = await bcrypt.compare(input.password, existing.password_hash);
    } else {
      passwordHash = await bcrypt.hash(input.password, config.bcryptRounds);
    }

    // [CRITICAL] الصفّ المعلَّق وطلبه وحدةٌ واحدة (CA-9). كانا كتابتين
    // منفصلتين، فعطلٌ بينهما يترك حساباً غير مفعَّل بلا طلب: اللوحة لا تراه،
    // والدخول يقول للزبون «بانتظار موافقة الإدارة» عن طلبٍ لا يراه أحد.
    let registered: {
      request: Awaited<ReturnType<typeof accountRequestRepo.upsertPending>>;
      claim: RegistrationClaimTicket | null;
    };
    try {
      registered = await withTransaction(async (tx) => {
        let written: UserRow;
        // تُصدر تذكرةٌ لمن كتب كلمة المرور الآن، أو أثبت الكلمة المعلَّقة.
        let mayClaim = true;
        if (existing) {
          // [SECURITY] الحكم **كله** يُعاد تحت قفل الصفّ، لا من القراءتين قبله:
          //   • تفعيلٌ وقع بينهما (وافقت الإدارة): الرقم صار مأخوذاً. كان الطلب
          //     يمضي فيكتب كلمة مروره على حسابٍ مفعَّل — دخولٌ لمن لا يملكه.
          //   • طلبٌ معلَّق رُفض بينهما: هذا تسجيلٌ جديد بكلمة مروره هو. كان
          //     يُعامَل استئنافاً فيفتح طلباً جديداً على كلمة الطالب السابق.
          // وتسجيلان متزامنان لا يقرأ أحدهما «لا طلب معلَّق» بعد أن فتحه الآخر.
          const { rows } = await tx.query<{ phone_verified_at: Date | null; password_hash: string }>(
            'SELECT phone_verified_at, password_hash FROM users WHERE id = $1 FOR UPDATE',
            [existing.id],
          );
          if (!rows[0] || rows[0].phone_verified_at !== null) {
            throw Errors.conflict('هذا الرقم مسجّل بالفعل — جرّب تسجيل الدخول', 'PHONE_TAKEN');
          }
          if (await hasPendingRequest(tx, existing.phone)) {
            // استئناف معلَّق: الاسم والجنس فقط — كلمة المرور لا تُمسّ (انظر
            // [SECURITY] أعلاه). [CRITICAL] **ولا نسخة التوكن**: لا توكن لحسابٍ
            // معلَّق أصلاً يُبطَل، والنسخة هي ما تربط به تذاكر الدخول التلقائي —
            // رفعُها هنا كان يُميت تذكرة صاحب الطلب كلما أعاد أحدٌ إرسال رقمه.
            written = await userRepo.update(tx, existing.id, {
              username: input.username,
              gender: input.gender,
            });
            // الإثبات كان على الكلمة المقروءة قبل القفل؛ إن تبدّلت منذئذٍ (رُفض
            // الطلب وسجّل غيره بكلمته) فليس إثباتاً لهذا الطلب.
            mayClaim = resumeProvesPassword && rows[0].password_hash === existing.password_hash;
          } else {
            // تسجيلٌ جديد على صفٍّ غير مفعَّل. زيادة نسخة التوكن تُبطل أي توكن
            // قد يكون صدر لمحاولةٍ سابقة. التجزئة هنا داخل القفل في حالةٍ واحدة
            // نادرة: ظُنّ استئنافاً قبل القفل ثم رُفض الطلب.
            written = await userRepo.update(tx, existing.id, {
              username: input.username,
              gender: input.gender,
              passwordHash: passwordHash ?? (await bcrypt.hash(input.password, config.bcryptRounds)),
              bumpTokenVersion: true,
            });
          }
        } else {
          written = await userRepo.create(tx, {
            username: input.username,
            phone: input.phone,
            passwordHash: passwordHash!,
            gender: input.gender,
          });
        }

        const pending = await accountRequestRepo.upsertPending(tx, {
          kind: 'registration',
          userId: written.id,
          submittedPhone: written.phone,
          submittedUsername: input.username,
          submittedGender: input.gender,
        });
        // تنبيه المسؤول بطلبٍ **جديد** فقط: استئناف طلبٍ معلَّق لا يرنّ ثانيةً.
        if (pending.inserted) {
          await adminEvents.accountRequest(tx, {
            id: pending.id,
            kind: 'registration',
            username: input.username,
          });
        }
        const ticket: RegistrationClaimTicket | null = mayClaim
          ? await registrationClaimService.issue(tx, {
            userId: written.id,
            accountRequestId: pending.id,
            tokenVersion: written.token_version,
          })
          : null;
        return { request: pending, claim: ticket };
      });
    } catch (error) {
      // تفعيلٌ وقع بين القراءة والقفل: الرقم صار مأخوذاً — الردّ نفسه كالمأخوذ أعلاه
      // (بلا تذكرة).
      if (error instanceof AppError && error.code === 'PHONE_TAKEN') return indistinguishableReceipt();
      throw error;
    }

    // لا جلسة ولا توكن: الحساب لا يُصادَق قبل موافقة الإدارة. التذكرة ليست جلسة —
    // لا تفتح شيئاً قبل الموافقة (انظر `registrationClaimService`). ولا بيانات حساب
    // في الردّ (لا `user`) — الإيصال والتذكرة وحدهما، بالشكل نفسه في كل المسارات.
    const { request, claim } = registered;
    return {
      request: { id: request.id, status: request.status, createdAt: request.created_at.toISOString() },
      // بلا تذكرةٍ حقيقية (استئنافٌ بكلمةٍ غير المعلَّقة) تُرسَل وهمية: `null` كان
      // سيفرّق هذا الردّ عن ردّ التسجيل الجديد ويُخبر من يجرّب كلماتٍ بصحّتها.
      claim: claim ?? registrationClaimService.decoy(),
    };
  },

  async login(phone: string, password: string): Promise<AuthResult> {
    // [SECURITY] حدّ الرقم عبر كل العناوين (097) — قبل أي قراءةٍ أو تجزئة، ولكل
    // رقمٍ مسجَّلاً كان أم لا (الرقم مطبَّعٌ في `loginSchema`).
    const claim = await withTransaction((tx) => loginThrottleRepo.claim(tx, phone));
    if (!claim.allowed) {
      throw Errors.tooManyRequests(
        'محاولات دخول كثيرة لهذا الرقم — حاول بعد قليل',
        'LOGIN_RATE_LIMITED',
        claim.retryAfterSeconds,
      );
    }

    const user = await userRepo.findByPhone(db, phone);
    if (!user) {
      await spendHashTime(password);
      throw Errors.unauthorized('رقم الهاتف أو كلمة المرور غير صحيحة');
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) throw Errors.unauthorized('رقم الهاتف أو كلمة المرور غير صحيحة');
    // كلمة المرور صحيحة: العدّاد يُمحى — حتى لو رُفض الدخول بعدها لحسابٍ موقوف
    // أو معلَّق، فصاحب الكلمة أثبت معرفتها ولا يُحسب عليه خطؤه السابق.
    await loginThrottleRepo.clear(db, phone);

    if (!user.is_active) throw Errors.forbidden('الحساب موقوف — تواصل مع الدعم', 'ACCOUNT_SUSPENDED');

    // بوّابة التفعيل: كلمة مرور صحيحة لحساب لم توافق عليه الإدارة لا تفتح
    // جلسة. الرسالة تفرّق بين «معلَّق» و«مرفوض» ليعرف الزبون أين يقف — لكن
    // لا شيء هنا يُفعِّل الحساب: التفعيل قرار اللوحة وحدها.
    if (user.phone_verified_at === null) {
      const latest = await accountRequestRepo.findLatest(db, 'registration', user.phone);
      if (latest?.status === 'rejected') {
        throw Errors.forbidden('تم رفض طلب إنشاء الحساب — تواصل مع الإدارة', 'ACCOUNT_REQUEST_REJECTED');
      }
      throw Errors.forbidden('حسابك بانتظار موافقة الإدارة — سنتواصل معك عبر واتساب', 'ACCOUNT_PENDING_APPROVAL');
    }

    const { token } = await sessionService.start(db, user);
    // صفوف جلساتٍ انتهت منذ أيام — بلا انتظار ولا أثرٍ على الدخول.
    void sessionService.pruneQuietly(db);
    return { token, user: toPublicUser(user) };
  },

  /**
   * نسيت كلمة المرور — طلبٌ للإدارة لا رمزٌ للزبون.
   *
   * الزبون يرسل الرقم والاسم والجنس ومستوى حسابه. هذه **معلومات تعريف
   * للمسؤول** يقارنها بالمخزَّن ليحكم إن كان الطالب صاحبَ الحساب فعلاً —
   * وليست مصادقة: تطابقُها كاملاً **لا** يغيّر كلمة المرور ولا يفتح جلسة.
   * الإدارة تتحقّق عبر واتساب ثم تضع كلمة مرور جديدة **دائمة** من اللوحة
   * (`adminService.setCustomerPassword`) وتبلّغها الزبون، فيدخل بها عادياً.
   *
   * [CRITICAL] الردّ واحد وُجد الرقم أم لا: طلبٌ يُنشأ في الحالتين، والحساب
   * يُربط في القاعدة فقط إن وُجد (`user_id`)، فلا تصير النقطة أداةَ تعداد
   * لأرقام المسجَّلين. رقمٌ بلا حساب يصل اللوحة بلا حساب مرتبط فتُرفضه.
   */
  async forgotPassword(input: {
    phone: string;
    username: string;
    gender: Gender;
    levelKey: string;
  }) {
    // مفتاح المستوى يُقبل فقط إن كان من السلّم — لا نصٌّ حرّ يُخزَّن.
    if (!findLevel(input.levelKey)) {
      throw Errors.badRequest('مستوى غير معروف', 'UNKNOWN_LEVEL');
    }
    const user = await userRepo.findByPhone(db, input.phone);
    const request = await withTransaction(async (tx) => {
      const pending = await accountRequestRepo.upsertPending(tx, {
        kind: 'password_reset',
        // حساب موقوف لا يُربط: الإدارة تراه بلا حساب وتقرّر.
        userId: user && user.is_active ? user.id : null,
        submittedPhone: input.phone,
        submittedUsername: input.username,
        submittedGender: input.gender,
        submittedLevelKey: input.levelKey,
      });
      if (pending.inserted) {
        await adminEvents.accountRequest(tx, {
          id: pending.id,
          kind: 'password_reset',
          username: input.username,
        });
      }
      return pending;
    });
    return {
      request: { id: request.id, status: request.status, createdAt: request.created_at.toISOString() },
    };
  },

  /**
   * تجديد جلسة زبونٍ نشِط — نافذة التسعين يوماً تبدأ من جديد.
   *
   * لا يصل هنا إلا توكنٌ اجتاز `authenticate`: صالح التوقيع، غير منتهٍ، حسابٌ
   * فعّال، ونسخةٌ مطابقة. فالمنتهي والمُبطَل يُرفضان بـ401 كأي طلب، وتجديدُهما
   * مستحيل. التوكن الجديد يحمل النسخة **من الصفّ** — والصفّ يطابق التوكن
   * القائم وإلا ما وصلنا هنا.
   *
   * [SECURITY] للزبائن وحدهم: جلسة المسؤول سبعة أيام ثابتة (`domain/session.ts`).
   * والتوكن الأحدث من `RENEW_MIN_TOKEN_AGE_SECONDS` لا يُعاد توقيعه — عميلٌ معطوب
   * يجدّد مع كل طلب لا يحوّل الخادم إلى آلة توقيع.
   */
  async renewSession(auth: AuthUser): Promise<RenewResult> {
    if (auth.role !== 'customer') {
      throw Errors.forbidden('تجديد الجلسة متاح لحسابات الزبائن فقط', 'SESSION_RENEWAL_CUSTOMERS_ONLY');
    }
    const current = auth.sessionExpiresAt ? auth.sessionExpiresAt.toISOString() : null;
    const issuedAt = auth.sessionIssuedAt;
    if (issuedAt && Date.now() - issuedAt.getTime() < RENEW_MIN_TOKEN_AGE_SECONDS * 1000) {
      return { renewed: false, expiresAt: current };
    }
    const user = await userRepo.findById(db, auth.id);
    if (!user || !user.is_active || user.role !== 'customer') throw Errors.unauthorized('الحساب غير موجود أو موقوف');
    if (user.token_version !== auth.sessionTokenVersion) {
      // أُبطلت بين المصادقة والقراءة (تغيير كلمة مرور متزامن): لا تجديد لجلسةٍ ميتة.
      throw Errors.unauthorized('انتهت صلاحية الجلسة — سجّل الدخول من جديد', 'SESSION_REVOKED');
    }
    // [STEP 94] الجلسة نفسها تُمدّ — بشرط أنها لم تخرج: خروجٌ سبق التجديد (ولو
    // بلحظة) يردّه `SESSION_REVOKED`، وتجديدٌ سبق الخروج يسقط معه (المعرّف نفسه).
    const issued = await sessionService.continue(db, user, {
      sessionId: auth.sessionId,
      legacyTokenSha256: auth.legacyTokenSha256,
    });
    return { renewed: true, token: issued.token, expiresAt: issued.expiresAt.toISOString() };
  },

  /**
   * خروج **هذا الجهاز** — يُبطل جلسة التوكن المرسَل وحدها (STEP 94).
   *
   * ═══ الردّ ═══ `200 { loggedOut: true, revoked }` لكل توكنٍ صحيح التوقيع —
   * منتهٍ، خرج من قبل، نسخته قديمة، حسابه موقوف أو محذوف. `revoked` يقول هل أنهى
   * هذا الطلب جلسةً حيّة؛ الخروج الثاني يعود `revoked: false` ولا يكتب شيئاً.
   * فالعميل لا يرى من خروجٍ مكرَّر إلا نجاحاً. توكنٌ غائب أو مشوَّه أو بتوقيعٍ
   * آخر: `401 UNAUTHORIZED` كأي طلب.
   *
   * ═══ ما لا يمسّه ═══ جلسات الأجهزة الأخرى، و`token_version`، وكلمة المرور.
   *
   * ═══ التوكن المنتهي ═══ لا يُبطل شيئاً: الجلسة ربما جُدِّدت بتوكنٍ أحدث على
   * الجهاز نفسه، وتوكنٌ قديمٌ منتهٍ ليس إذناً بإنهائها.
   *
   * ═══ التوكن القديم (بلا `sid`) ═══ يُبطَل بتجزئته حتى موعد انتهائه **الموثَّق**
   * (`exp` بعد التحقق من التوقيع) — إدراجٌ واحد فريد، فالتكرار والتزامن لا ينشئان
   * صفّين ولا يرجعان خطأ.
   *
   * أجهزة الإشعار التي سجّلتها هذه الجلسة تُعطَّل في المعاملة نفسها — زبوناً
   * ومسؤولاً — وأجهزة الجلسات الأخرى لا تُمسّ.
   */
  async logout(rawToken: string | undefined): Promise<LogoutResult> {
    if (!rawToken) throw Errors.unauthorized('مطلوب تسجيل الدخول');
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(rawToken, config.jwtSecret, { ignoreExpiration: true }) as jwt.JwtPayload;
    } catch {
      throw Errors.unauthorized('الرمز منتهي أو غير صالح');
    }
    const sessionId = sessionIdOf(payload);
    const userId = payload.sub;
    if (typeof userId !== 'string' || !UUID_PATTERN.test(userId) || sessionId === null || typeof payload.exp !== 'number') {
      throw Errors.unauthorized('رمز غير صالح');
    }
    if (payload.exp * 1000 <= Date.now()) return { loggedOut: true, revoked: false };

    return withTransaction(async (tx) => {
      let ended: string | null;
      let revoked: boolean;
      if (sessionId) {
        revoked = await authSessionRepo.revoke(tx, { id: sessionId, userId });
        ended = sessionId;
      } else {
        const legacy = await authSessionRepo.revokeLegacy(tx, {
          newId: randomUUID(),
          userId,
          tokenSha256: tokenSha256(rawToken),
          expiresAt: new Date(payload.exp! * 1000),
        });
        revoked = legacy.revokedNow;
        ended = legacy.sessionId;
      }
      if (ended) {
        await deviceTokenRepo.deactivateSession(tx, userId, ended);
        await adminPushRepo.deactivateSession(tx, userId, ended);
      }
      return { loggedOut: true as const, revoked };
    });
  },

  async me(auth: AuthUser): Promise<PublicUser> {
    const user = await userRepo.findById(db, auth.id);
    if (!user || !user.is_active) throw Errors.unauthorized('الحساب غير موجود أو موقوف');
    return toPublicUser(user);
  },

  async updateProfile(
    auth: AuthUser,
    input: {
      username?: string;
      avatarUrl?: string | null;
      gender?: Gender;
      preferredLanguage?: AppLocale;
    },
  ) {
    const user = await userRepo.findById(db, auth.id);
    if (!user || user.role === 'deleted') throw Errors.unauthorized('الحساب غير موجود');
    const avatarUrl = await assertOwnedAvatar(user, input.avatarUrl);
    const updated = await userRepo.update(db, auth.id, {
      username: input.username,
      avatarUrl,
      gender: input.gender,
      preferredLanguage: input.preferredLanguage,
    });
    return toPublicUser(updated);
  },

  /** تغيير كلمة المرور من الإعدادات — يتحقق من الحالية دون رمز تحقق (مسجَّل دخوله بالفعل). */
  async changePassword(auth: AuthUser, currentPassword: string, newPassword: string): Promise<AuthResult> {
    const user = await userRepo.findById(db, auth.id);
    if (!user || user.role === 'deleted') throw Errors.unauthorized('الحساب غير موجود');
    const ok = await bcrypt.compare(currentPassword, user.password_hash);
    // [CRITICAL] 400 لا 401. كلمة حالية خاطئة خطأُ إدخالٍ لا رفضُ توكن: التطبيق
    // يُنهي الجلسة عند 401 لأن 401 يعني «التوكن مرفوض»، فكان خطأٌ مطبعي في
    // هذا الحقل يُخرج صاحب الحساب من التطبيق كله. الرمز الخاص يميّزه لأي
    // عميل يقرأ الرمز لا الحالة.
    if (!ok) throw Errors.badRequest('كلمة المرور الحالية غير صحيحة', 'INVALID_CURRENT_PASSWORD');
    // المسار مشترك بين الزبون والمسؤول، فحدّ المسؤول (١٢) يُفرض هنا حيث يُعرف الدور.
    assertAcceptablePassword(newPassword, {
      admin: user.role === 'admin',
      identities: [{ phone: user.phone, username: user.username }],
    });
    const passwordHash = await bcrypt.hash(newPassword, config.bcryptRounds);
    // [SECURITY] المسار مفتوحٌ للمسؤول أيضاً (الفرعي بلا قسم «المسؤولين» لا يملك
    // غيره). الجلسات تسقط بالنسخة، وأجهزة إشعار المسؤول معها في المعاملة نفسها —
    // كما في `adminAccountsService.updateOwn`: وإلا بقي متصفّحٌ سجّلته جلسةٌ
    // مُبطلة يستقبل بيانات الزبائن حتى انتهائها. الترتيب users ثم الأجهزة هو
    // ترتيب كل إبطالٍ آخر. للزبون لا صفوف هنا فلا أثر.
    // الجلسات الأخرى تسقط بزيادة النسخة؛ نُعيد توكناً جديداً لهذا الجهاز — **لجلسته
    // نفسها** (STEP 94) — كي لا يُطرَد صاحبُ الطلب نفسه بعد نجاح العملية. جلسةٌ خرجت
    // في الأثناء تُرجع المعاملة كلها (`SESSION_REVOKED`): لا كلمة مرور تتغيّر بها.
    const { updated, token } = await withTransaction(async (tx) => {
      const row = await userRepo.update(tx, user.id, { passwordHash, bumpTokenVersion: true });
      await adminPushRepo.deactivateAll(tx, user.id);
      const issued = await sessionService.continue(tx, row, {
        sessionId: auth.sessionId,
        legacyTokenSha256: auth.legacyTokenSha256,
      });
      return { updated: row, token: issued.token };
    });
    return { token, user: toPublicUser(updated) };
  },
};
