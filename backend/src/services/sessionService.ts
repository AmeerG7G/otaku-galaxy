import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { sessionTtlSeconds } from '../domain/session.js';
import { authSessionRepo } from '../repositories/authSessionRepo.js';
import type { UserRow } from '../repositories/userRepo.js';
import { Errors } from '../utils/errors.js';

type Db = pg.Pool | pg.PoolClient;

export interface IssuedSession {
  token: string;
  sessionId: string;
  expiresAt: Date;
}

/** تجزئة التوكن الخام — هوية التوكن القديم (بلا `sid`) في `auth_sessions`. */
export function tokenSha256(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `sid` التوكن: `undefined` = توكنٌ قديم بلا معرّف (يُقبل كما كان)؛ `null` = معرّفٌ
 * مشوَّه (التوكن غير صالح). التوكن موقَّع، فالمشوَّه لا يأتي إلا من خللٍ في الخادم.
 */
export function sessionIdOf(payload: jwt.JwtPayload): string | null | undefined {
  if (!('sid' in payload) || payload.sid === undefined) return undefined;
  return typeof payload.sid === 'string' && UUID_PATTERN.test(payload.sid) ? payload.sid : null;
}

const revoked = () => Errors.unauthorized('انتهت صلاحية الجلسة — سجّل الدخول من جديد', 'SESSION_REVOKED');

function sign(user: UserRow, sessionId: string, expiresAt: Date): string {
  // `tv` مفتاح إبطال كل الجلسات (تغيير كلمة المرور، الإيقاف، الحذف) كما كان؛
  // `sid` مفتاح إبطال هذه الجلسة وحدها (الخروج). `exp` صريحٌ ليطابق صفّ الجلسة.
  const payload = {
    sub: user.id,
    role: user.role,
    phone: user.phone,
    tv: user.token_version,
    sid: sessionId,
    exp: Math.floor(expiresAt.getTime() / 1000),
  };
  return jwt.sign(payload, config.jwtSecret);
}

function freshExpiry(user: UserRow): Date {
  // ثوانٍ كاملة: `exp` في التوكن بالثواني، والصفّ يطابقه تماماً.
  const nowSeconds = Math.floor(Date.now() / 1000);
  return new Date((nowSeconds + sessionTtlSeconds(user.role)) * 1000);
}

/**
 * إصدار التوكنات وجلساتها (STEP 94). المدد من `domain/session.ts` كما هي: الزبون
 * ٩٠ يوماً منزلقة، المسؤول ٧ أيام ثابتة.
 */
export const sessionService = {
  /** جلسةٌ جديدة — الدخول، والدخول التلقائي بعد الموافقة. */
  async start(db: Db, user: UserRow): Promise<IssuedSession> {
    const sessionId = randomUUID();
    const expiresAt = freshExpiry(user);
    await authSessionRepo.create(db, { id: sessionId, userId: user.id, expiresAt });
    return { token: sign(user, sessionId, expiresAt), sessionId, expiresAt };
  },

  /**
   * توكنٌ جديد **للجلسة نفسها** — التجديد، وتوكن الجهاز الذي غيّر كلمة مروره.
   *
   * [SECURITY] جلسةٌ مُبطلة لا تُمدّ: `SESSION_REVOKED`. توكنٌ قديم بلا `sid`
   * ([legacyTokenSha256]) يصير له صفٌّ يحمل تجزئته — خروجٌ لاحق بأيٍّ من التوكنين
   * يُسقط الاثنين، وتوكنٌ قديم خرج من قبل لا يُجدَّد.
   */
  async continue(
    db: Db,
    user: UserRow,
    current: { sessionId?: string | null; legacyTokenSha256?: Buffer | null },
  ): Promise<IssuedSession> {
    const expiresAt = freshExpiry(user);
    let sessionId: string;
    if (current.sessionId) {
      const live = await authSessionRepo.extend(db, { id: current.sessionId, userId: user.id, expiresAt });
      if (!live) throw revoked();
      sessionId = current.sessionId;
    } else if (current.legacyTokenSha256) {
      const adopted = await authSessionRepo.adoptLegacy(db, {
        newId: randomUUID(),
        userId: user.id,
        tokenSha256: current.legacyTokenSha256,
        expiresAt,
      });
      if (!adopted) throw revoked();
      sessionId = adopted;
    } else {
      return sessionService.start(db, user);
    }
    return { token: sign(user, sessionId, expiresAt), sessionId, expiresAt };
  },

  /** تنظيفٌ لا يُفشل ما يستدعيه — صفوفٌ انتهت توكناتها منذ أيام. */
  async pruneQuietly(db: Db): Promise<void> {
    try {
      await authSessionRepo.prune(db);
    } catch (error) {
      console.error('[sessions] prune skipped:', (error as Error)?.message);
    }
  },
};
