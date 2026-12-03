import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { db, withTransaction } from '../database/pool.js';
import { accountRequestRepo } from '../repositories/accountRequestRepo.js';
import { toPublicUser, type UserRow } from '../repositories/userRepo.js';
import { AppError, Errors } from '../utils/errors.js';
import type { AuthResult } from './authService.js';
import { sessionService } from './sessionService.js';

/**
 * الدخول التلقائي بعد موافقة الإدارة — «تذكرة التسجيل».
 *
 * ═══ المسار ═══
 *   ١. `POST /auth/register` يصدر تذكرةً (`id` + سرٌّ عشوائي ٣٢ بايتاً) لمن
 *      **كتب** كلمة مرور الحساب المعلَّق، أو أثبتها عند استئناف طلبه. السرّ
 *      يصل العميل مرةً واحدة؛ القاعدة تحفظ تجزئته وحدها.
 *   ٢. التطبيق يحفظها في التخزين الآمن (مع التوكن) ويسأل بها
 *      `POST /auth/register/claim` عند كل فتحٍ أو عودة.
 *   ٣. ما دام الطلب معلَّقاً: ‏202 `{status: 'pending'}` — التذكرة باقية.
 *      بعد الموافقة: ‏200 `{token, user}` — عقد الدخول نفسه — وتُستهلك التذكرة.
 *
 * ═══ ما يجعلها آمنة ═══
 * [SECURITY]
 * - **الخادم وحده يحكم**: لا إشعار ولا حالة من العميل تُفعِّل شيئاً؛ الحكم من
 *   `account_requests.status` و`users.phone_verified_at` تحت قفل الحساب.
 * - **لا كلمة مرور تُخزَّن أو تُعاد**: التذكرة تحلّ محلّها، والعميل يرمي كلمته
 *   بعد إرسال الاستمارة.
 * - **لا تذكرة لمن لا يعرف الكلمة**: استئناف طلبٍ معلَّق لا يكتب كلمة مرور
 *   (انظر `authService.register`)، فلا تُصدر له تذكرة إلا إن طابقت كلمته
 *   الكلمةَ المعلَّقة. وإلا لأخذ من يعرف رقم شخصٍ ينتظر الموافقة جلسةَ حسابه.
 * - **مربوطة بنسخة التوكن وقت إصدارها**: إعادة تعيين كلمة المرور، الإيقاف،
 *   الحذف، وإبطال الجلسات ترفع `token_version` فتُميت التذكرة. والموافقة نفسها
 *   لا ترفعها.
 * - **مرةٌ واحدة، ولها أجل**: الاستهلاك ذرّيّ تحت القفل ويستهلك كل تذاكر الحساب
 *   المفتوحة معاً؛ والأجل [REGISTRATION_CLAIM_TTL_DAYS].
 * - **ردٌّ واحد لكل تذكرةٍ غير صالحة** (غير موجودة، سرٌّ خاطئ، مستهلكة، منتهية،
 *   مُبطلة): ‏410 `REGISTRATION_CLAIM_INVALID`. لا يفرّق بينها لمن لا يملك السرّ،
 *   والعميل يفعل الشيء نفسه في كلها: يمسح التذكرة ويعرض الدخول اليدوي. الطلب
 *   نفسه لا يُمسّ — الحساب يبقى ويدخله صاحبه بكلمته.
 */

/** أجل التذكرة. الموافقة تأخذ أياماً عادةً؛ بعد الأجل يدخل الزبون بكلمته. */
export const REGISTRATION_CLAIM_TTL_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RegistrationClaimTicket {
  id: string;
  secret: string;
  expiresAt: string;
}

interface ClaimRow {
  id: string;
  user_id: string;
  account_request_id: string;
  secret_hash: Buffer;
  token_version: number;
  expires_at: Date;
  consumed_at: Date | null;
}

export type ClaimExchangeResult =
  | ({ status: 'approved' } & AuthResult)
  | { status: 'pending'; expiresAt: string };

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest();

function secretMatches(row: Pick<ClaimRow, 'secret_hash'>, secret: string): boolean {
  const given = sha256(secret);
  return given.length === row.secret_hash.length && timingSafeEqual(given, row.secret_hash);
}

export const claimInvalid = () =>
  new AppError(
    410,
    'REGISTRATION_CLAIM_INVALID',
    'تعذّر الدخول التلقائي — سجّل الدخول برقمك وكلمة مرورك',
  );

/** التذكرة صالحةٌ لهذا الحساب الآن؟ (بلا حكمٍ على حالة الطلب.) */
function boundToAccount(row: ClaimRow, user: UserRow | undefined): user is UserRow {
  return (
    user !== undefined &&
    user.id === row.user_id &&
    user.role === 'customer' &&
    user.token_version === row.token_version
  );
}

export const registrationClaimService = {
  /**
   * تذكرةٌ **وهمية** بالشكل نفسه لا تقابلها صفوف — لمن لا تُصدر له تذكرةٌ حقيقية:
   * الرقم المفعَّل سلفاً، ومن استأنف طلباً معلَّقاً بكلمةٍ غير كلمته.
   *
   * [SECURITY] التسجيل لا يكشف أيّ الأرقام لها حساب (STEP 88): ردّ الرقم المفعَّل
   * يطابق ردّ الرقم الجديد بالشكل (`claim` كائنٌ في الحالتين، لا `null`). استبدال
   * الوهمية يعود بالردّ الموحَّد للتذكرة غير الصالحة (410) فيمسحها العميل ويعرض
   * الدخول اليدوي، كأيّ تذكرةٍ أُبطلت. لا شيء يُكتب في القاعدة.
   */
  decoy(): RegistrationClaimTicket {
    return {
      id: randomUUID(),
      secret: randomBytes(32).toString('base64url'),
      expiresAt: new Date(Date.now() + REGISTRATION_CLAIM_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    };
  },

  /**
   * يصدر تذكرةً داخل معاملة التسجيل نفسها — بعد كتابة الحساب وطلبه، فنسخة
   * التوكن هي ما سيبقى إن لم يتغيّر شيء.
   */
  async issue(
    tx: pg.PoolClient,
    input: { userId: string; accountRequestId: string; tokenVersion: number },
  ): Promise<RegistrationClaimTicket> {
    const secret = randomBytes(32).toString('base64url');
    const { rows: [row] } = await tx.query<{ id: string; expires_at: Date }>(
      `INSERT INTO registration_claims (user_id, account_request_id, secret_hash, token_version, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))
       RETURNING id, expires_at`,
      [input.userId, input.accountRequestId, sha256(secret), input.tokenVersion, REGISTRATION_CLAIM_TTL_DAYS],
    );
    return { id: row!.id, secret, expiresAt: row!.expires_at.toISOString() };
  },

  async exchange(input: { claimId: string; secret: string }): Promise<ClaimExchangeResult> {
    if (!UUID.test(input.claimId)) throw claimInvalid();
    const { rows: [claim] } = await db.query<ClaimRow & { live: boolean }>(
      `SELECT *, (consumed_at IS NULL AND expires_at > now()) AS live
         FROM registration_claims WHERE id = $1`,
      [input.claimId],
    );
    // السرّ أولاً: من لا يملكه لا يعرف شيئاً عن التذكرة ولا عن الحساب.
    if (!claim || !secretMatches(claim, input.secret) || !claim.live) throw claimInvalid();

    const request = await accountRequestRepo.findById(db, claim.account_request_id);
    if (!request || request.kind !== 'registration' || request.user_id !== claim.user_id) {
      throw claimInvalid();
    }
    if (request.status === 'rejected') {
      throw Errors.forbidden('تم رفض طلب إنشاء الحساب — تواصل مع الإدارة', 'ACCOUNT_REQUEST_REJECTED');
    }

    if (request.status === 'pending') {
      // [SECURITY] تذكرةٌ أُبطلت أثناء الانتظار (إعادة تعيين، إيقاف) لا تقول
      // «معلَّق» لساعاتٍ ثم تفشل عند الموافقة: يُحكم عليها الآن.
      const { rows: [user] } = await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [claim.user_id]);
      if (!boundToAccount(claim, user)) throw claimInvalid();
      return { status: 'pending', expiresAt: claim.expires_at.toISOString() };
    }

    // موافَق عليه — الحكم كله يُعاد تحت قفل الحساب ثم التذكرة (ترتيب كل
    // إبطالٍ آخر: users أولاً)، فلا تسبق جلستان بالتذكرة نفسها، ولا يسبق
    // الاستهلاكَ إيقافٌ أو إعادة تعيين.
    return withTransaction(async (tx) => {
      const { rows: [user] } = await tx.query<UserRow>(
        'SELECT * FROM users WHERE id = $1 FOR UPDATE',
        [claim.user_id],
      );
      if (!boundToAccount(claim, user) || user.phone_verified_at === null) throw claimInvalid();
      if (!user.is_active) throw Errors.forbidden('الحساب موقوف — تواصل مع الدعم', 'ACCOUNT_SUSPENDED');

      const { rows: [locked] } = await tx.query<{ id: string }>(
        `SELECT id FROM registration_claims
          WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()
          FOR UPDATE`,
        [claim.id],
      );
      if (!locked) throw claimInvalid();

      // كل تذاكر الحساب المفتوحة تنتهي هنا: جلسةٌ واحدة تصدر لكل موافقة.
      await tx.query(
        'UPDATE registration_claims SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL',
        [user.id],
      );
      // جلسةٌ جديدة في المعاملة نفسها (STEP 94) — كالدخول بكلمة المرور.
      const { token } = await sessionService.start(tx, user);
      return { status: 'approved', token, user: toPublicUser(user) };
    });
  },
};
