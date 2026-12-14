import jwt from 'jsonwebtoken';
import { config } from '../../config/index.js';

/**
 * حدّ التماس مع مزوّد الإشعارات الفورية.
 *
 * يتبع نمط `services/sms/index.ts` حرفياً — نفس الفكرة ونفس الضمانات: بقية
 * النظام لا تعرف أي مزوّد بعينه، وتبديله إعدادٌ لا إعادة كتابة.
 */
export interface PushMessage {
  tokens: string[];
  title: string;
  body: string;
  /** بيانات التوجيه (فتح طلب بعينه مثلاً) — تصل التطبيق كما هي. */
  data?: Record<string, string>;
  /**
   * رسالة بيانات لا إشعار: يعرضها العميل بنفسه (عامل خدمة اللوحة، ليضبط
   * رابط النقر). غيابه = إشعارٌ يعرضه نظام الهاتف ولو كان التطبيق مغلقاً.
   */
  dataOnly?: boolean;
  /**
   * قناة أندرويد لإشعارٍ يعرضه النظام (غيابها = قناة الزبون `ANDROID_CHANNEL_ID`).
   * تطبيق «إشعارات الإدارة» يُنشئ `ADMIN_ANDROID_CHANNEL_ID`.
   */
  androidChannelId?: string;
  /**
   * وسم الإشعار في شريط أندرويد حين لا يحمل `data.notificationId` (أحداث المسؤول
   * لا إشعار داخل تطبيق لها): إعادة الإرسال للجهاز نفسه تستبدل بدل أن تكرّر.
   */
  tag?: string;
}

/** نتيجة الإرسال: كم وصل، وأي الرموز رفضها المزوّد. */
export interface PushResult {
  sent: number;
  /** رموز ردّ المزوّد بأنها غير صالحة/منتهية — تُعطَّل عند المستدعي. */
  invalidTokens: string[];
  /** رموز فشلت لعطلٍ عابر (شبكة، مهلة، 429، 5xx) — يُعاد إرسالها لاحقاً. */
  transientFailures?: number;
  /**
   * [STEP 97] الرموز التي قبلت FCM الرسالةَ لها، والتي فشلت عطلاً عابراً — لإعادة
   * الإرسال إلى الفاشلة وحدها. مزوّدٌ لا يذكرها ⇒ لا تتبّع لكل جهاز (السلوك السابق).
   */
  acceptedTokens?: string[];
  transientTokens?: string[];
  /**
   * رموز رفض المزوّدُ الرسالةَ إليها رفضاً دائماً لعلّة إعداد/حمولة (لا الرمز):
   * لا تُعطَّل ولا يُعاد إرسالها. `rejectionCode` أوّل رمز خطأ (لِسجلّ الصفّ).
   */
  rejected?: number;
  rejectionCode?: string;
  /** أكبر `Retry-After` (ثوانٍ) أعاده المزوّد مع 429/503 — تُحترم في إعادة المحاولة. */
  retryAfterSeconds?: number;
}

/** إرسالٌ متوازٍ محدود لرموز الرسالة الواحدة — لا يتجاوز مهلة الحجز بتسلسلٍ طويل. */
export const PUSH_SEND_CONCURRENCY = 4;

/** `Retry-After`: ثوانٍ أو تاريخ HTTP — وإلا `undefined`. */
export function parseRetryAfter(header: string | null, now: number = Date.now()): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(header);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

export interface PushProvider {
  readonly name: string;
  send(message: PushMessage): Promise<PushResult>;
}

export class PushDeliveryError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PushDeliveryError';
  }
}

/** مزوّد التطوير: يطبع بدل أن يرسل. ممنوع خارج التطوير. */
class ConsolePushProvider implements PushProvider {
  readonly name = 'console';

  async send({ tokens, title }: PushMessage): Promise<PushResult> {
    console.log(`[push:console] ${tokens.length} جهاز — «${title}»`);
    return { sent: tokens.length, invalidTokens: [] };
  }
}

/** مزوّد صامت — للاختبارات: يتحقق المسار كاملاً بلا شبكة. */
class NoopPushProvider implements PushProvider {
  readonly name = 'noop';
  async send(): Promise<PushResult> {
    return { sent: 0, invalidTokens: [] };
  }
}

/** تبادل رمز الوصول لحساب الخدمة (OAuth2 JWT bearer). */
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/** قناة أندرويد الافتراضية — يُنشئها التطبيق بالاسم نفسه عند الإقلاع. */
export const ANDROID_CHANNEL_ID = 'otaku_default';
/** قناة تطبيق «إشعارات الإدارة» (`admin_notifier/`) — تطابق ما يُنشئه التطبيق بالاسم نفسه. */
export const ADMIN_ANDROID_CHANNEL_ID = 'otaku_admin';

type FcmErrorPayload = { error?: { status?: string; message?: string; details?: unknown[] } };

function fcmErrorCodes(payload: unknown): string[] {
  const error = (payload as FcmErrorPayload)?.error;
  return (error?.details ?? [])
    .map((detail) => (detail as { errorCode?: string })?.errorCode)
    .filter((code): code is string => typeof code === 'string');
}

/**
 * رفضُ FCM لرمزٍ بعينه لا للرسالة: الرمز لم يعد مسجَّلاً، أو ليس رمزاً أصلاً.
 * هذه وحدها تُعطِّل الرمز.
 *
 * [CRITICAL] (STEP 95) `SENDER_ID_MISMATCH` و٤٠٤ بلا `UNREGISTERED` ليسا رفضاً
 * للرمز بل لإعداد الخادم: مشروع Firebase في `FCM_PROJECT_ID` غير مشروع التطبيق
 * (staging ↔ prod مثلاً) أو معرّف مشروعٍ خاطئ. معاملتهما «رمزاً ميتاً» كانت
 * ستعطّل أجهزة الزبائن **كلها** من أول دورة بسبب خطأ إعداد واحد.
 */
function isTokenRejection(status: number, payload: unknown): boolean {
  const error = (payload as FcmErrorPayload)?.error;
  if (fcmErrorCodes(payload).includes('UNREGISTERED')) return true;
  return (
    status === 400 &&
    error?.status === 'INVALID_ARGUMENT' &&
    /registration token/i.test(error?.message ?? '')
  );
}

/**
 * رفضٌ دائم للرسالة لا للرمز — إعدادٌ أو حمولةٌ خاطئة: إعادة المحاولة لا
 * تُصلحه، وتعطيل الرمز عليه يُسقط أجهزةً سليمة. يُعاد رمزه ليظهر في اللوحة.
 */
export function providerRejectionCode(status: number, payload: unknown): string | null {
  const codes = fcmErrorCodes(payload);
  if (codes.includes('SENDER_ID_MISMATCH')) return 'SENDER_ID_MISMATCH';
  if (codes.includes('THIRD_PARTY_AUTH_ERROR')) return 'THIRD_PARTY_AUTH_ERROR';
  if (status === 404) return 'NOT_FOUND';
  if (status === 403) return 'PERMISSION_DENIED';
  if (status === 400) return 'INVALID_ARGUMENT';
  return null;
}

/**
 * Firebase Cloud Messaging عبر HTTP v1 — بلا مكتبة إضافية ولا خدمة مدفوعة.
 *
 * [CRITICAL] لا مفاتيح في الشيفرة. الاعتماد كلّه من البيئة
 * (`FCM_PROJECT_ID`، `FCM_CLIENT_EMAIL`، `FCM_PRIVATE_KEY`).
 *
 * رمز الوصول: تأكيد JWT موقَّع RS256 بمفتاح حساب الخدمة يُبادَل عند Google
 * برمز وصول يعيش ساعة؛ يُخبَّأ ويُجدَّد قبل انتهائه بدقيقة، ويُمسح عند ٤٠١.
 * كل نداء شبكة (التبادل والإرسال) له مهلة `PUSH_TIMEOUT_MS`.
 */
export class FcmPushProvider implements PushProvider {
  readonly name = 'fcm';
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly settings: {
      projectId: string;
      clientEmail: string;
      privateKey: string;
      timeoutMs: number;
    },
    private readonly now: () => number = Date.now,
  ) {}

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.settings.timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /** تبادلٌ جارٍ — الإرسال المتوازي ينتظره بدل أن يطلب كلٌّ رمزاً. */
  private inflight: Promise<string> | null = null;

  /** رمز وصول OAuth2 لحساب الخدمة — مخبّأ حتى قبل انتهائه بستين ثانية. */
  async obtainAccessToken(): Promise<string> {
    const now = this.now();
    if (this.accessToken && now < this.accessToken.expiresAt - 60_000) {
      return this.accessToken.value;
    }
    this.inflight ??= this.exchangeAccessToken(now).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async exchangeAccessToken(now: number): Promise<string> {
    let assertion: string;
    try {
      const iat = Math.floor(now / 1000);
      assertion = jwt.sign(
        { iss: this.settings.clientEmail, scope: FCM_SCOPE, aud: GOOGLE_TOKEN_URL, iat, exp: iat + 3600 },
        this.settings.privateKey,
        { algorithm: 'RS256' },
      );
    } catch (error) {
      // مفتاحٌ فاسد في البيئة: لا يُطبع المفتاح، يُقال إنه فاسد.
      throw new PushDeliveryError('FCM_PRIVATE_KEY غير صالح لتوقيع RS256', { cause: error });
    }
    let response: Response;
    try {
      response = await this.fetchWithTimeout(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
      });
    } catch (error) {
      throw new PushDeliveryError('تعذّر الوصول إلى خادم رموز Google', { cause: error });
    }
    if (!response.ok) {
      throw new PushDeliveryError(`رفض تبادل رمز وصول FCM (HTTP ${response.status})`);
    }
    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: unknown;
      expires_in?: unknown;
    };
    if (typeof payload.access_token !== 'string' || !payload.access_token) {
      throw new PushDeliveryError('ردّ تبادل الرمز بلا access_token');
    }
    const ttlSeconds = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
    this.accessToken = { value: payload.access_token, expiresAt: now + ttlSeconds * 1000 };
    return payload.access_token;
  }

  private messageFor(token: string, { title, body, data, dataOnly, androidChannelId, tag }: PushMessage) {
    const payloadData = data ?? {};
    if (dataOnly) {
      // عامل خدمة اللوحة يعرض الإشعار بنفسه من هذه الحقول.
      return {
        token,
        data: { ...payloadData, title, body },
        webpush: { headers: { Urgency: 'high' } },
        android: { priority: 'HIGH' as const },
      };
    }
    return {
      token,
      notification: { title, body },
      data: payloadData,
      android: {
        priority: 'HIGH' as const,
        // النقر يفتح نشاط التطبيق الافتراضي؛ `firebase_messaging` يسلّمه
        // الرسالة (`getInitialMessage`/`onMessageOpenedApp`) فيوجّه منها.
        // [STEP 97] الوسم = معرّف الإشعار: إعادة إرسالٍ للجهاز نفسه (إعادة محاولة،
        // رمزٌ تجدّد) تستبدل الإشعار في الشريط بدل أن تكرّره.
        notification: {
          channel_id: androidChannelId ?? ANDROID_CHANNEL_ID,
          ...(typeof payloadData.notificationId === 'string' && payloadData.notificationId
            ? { tag: payloadData.notificationId }
            : tag
              ? { tag }
              : {}),
        },
      },
      apns: { payload: { aps: { sound: 'default' } } },
    };
  }

  async send(message: PushMessage): Promise<PushResult> {
    const { tokens } = message;
    if (tokens.length === 0) return { sent: 0, invalidTokens: [], transientFailures: 0 };

    const endpoint = `https://fcm.googleapis.com/v1/projects/${this.settings.projectId}/messages:send`;
    let sent = 0;
    let transientFailures = 0;
    const acceptedTokens: string[] = [];
    const transientTokens: string[] = [];
    let retryAfterSeconds: number | undefined;
    let rejected = 0;
    let rejectionCode: string | undefined;
    const invalidTokens: string[] = [];

    // FCM v1 يرسل رسالةً لجهاز واحد في الطلب الواحد؛ رمزٌ فاسد لا يُفشل البقية.
    // الإرسال متوازٍ بحدٍّ (`PUSH_SEND_CONCURRENCY`) فلا يطول التسلسل حتى يتجاوز
    // مهلة الحجز ويلتقط عاملٌ آخر الصفّ نفسه.
    const sendOne = async (token: string) => {
      const accessToken = await this.obtainAccessToken();
      let response: Response;
      try {
        response = await this.fetchWithTimeout(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: this.messageFor(token, message) }),
        });
      } catch {
        // انقطاع شبكة أو مهلة: لا يُعطَّل الرمز — العطل في الطريق لا فيه.
        transientFailures += 1;
        transientTokens.push(token);
        return;
      }
      if (response.ok) {
        sent += 1;
        acceptedTokens.push(token);
        return;
      }
      const payload = await response.json().catch(() => null);
      if (isTokenRejection(response.status, payload)) {
        invalidTokens.push(token);
        return;
      }
      const rejection = providerRejectionCode(response.status, payload);
      if (rejection) {
        rejected += 1;
        rejectionCode ??= rejection;
        return;
      }
      // ٤٠١: رمز الوصول انتهى أو أُلغي — يُمسح ليُطلب جديدٌ في المحاولة التالية.
      if (response.status === 401) this.accessToken = null;
      if (response.status === 429 || response.status === 503) {
        const after = parseRetryAfter(response.headers.get('retry-after'), this.now());
        if (after !== undefined) retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, after);
      }
      transientFailures += 1;
      transientTokens.push(token);
    };

    const queue = [...tokens];
    const workers = Array.from({ length: Math.min(PUSH_SEND_CONCURRENCY, queue.length) }, async () => {
      for (let token = queue.shift(); token !== undefined; token = queue.shift()) {
        await sendOne(token);
      }
    });
    await Promise.all(workers);

    return {
      sent,
      invalidTokens,
      transientFailures,
      acceptedTokens,
      transientTokens,
      ...(rejected > 0 ? { rejected, ...(rejectionCode ? { rejectionCode } : {}) } : {}),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    };
  }
}

/**
 * بناء المزوّد من الإعدادات — يسقط الإقلاع بدل العمل الصامت.
 *
 * مزوّدٌ غير مضبوط في الإنتاج يعني أن كل إشعار «يُرسل» بنجاح ظاهري ولا يصل
 * هاتفاً واحداً؛ وهو عطلٌ صامت لا يكتشفه أحد إلا من الزبائن.
 */
export function createPushProvider(): PushProvider {
  const { provider, projectId, clientEmail, privateKey, timeoutMs } = config.push;

  switch (provider) {
    case 'console':
      if (config.isProduction || config.isStaging) {
        throw new Error(
          `PUSH_PROVIDER=console غير مسموح في ${config.appEnv} — اضبط مزوّداً حقيقياً.`,
        );
      }
      return new ConsolePushProvider();

    case 'noop':
      if (config.isProduction || config.isStaging) {
        throw new Error(
          `PUSH_PROVIDER=noop غير مسموح في ${config.appEnv} — لن يصل أي إشعار.`,
        );
      }
      return new NoopPushProvider();

    case 'fcm': {
      const missing = [
        !projectId && 'FCM_PROJECT_ID',
        !clientEmail && 'FCM_CLIENT_EMAIL',
        !privateKey && 'FCM_PRIVATE_KEY',
      ].filter(Boolean);
      if (missing.length > 0) {
        throw new Error(
          `PUSH_PROVIDER=fcm ينقصه: ${missing.join(', ')}. اضبطها في البيئة.`,
        );
      }
      return new FcmPushProvider({ projectId, clientEmail, privateKey, timeoutMs });
    }

    default:
      throw new Error(
        `PUSH_PROVIDER=${provider} غير معروف. القيم المدعومة: fcm, console, noop.`,
      );
  }
}

/** مزوّد كسول — يُبنى عند أول استعمال فقط. */
let cached: PushProvider | null = null;

export function pushProvider(): PushProvider {
  cached ??= createPushProvider();
  return cached;
}

/** لإعادة البناء بعد تغيير الإعدادات في الاختبارات. */
export function resetPushProvider(): void {
  cached = null;
}

/**
 * STEP 99 — هل يُدفع لهذا الزبون في وضع الجمهور الحالي؟ في `test_accounts`
 * (افتراضيّ الإنتاج) لحسابات `PUSH_TEST_USER_IDS` وحدها.
 */
export function customerPushAllowed(userId: string): boolean {
  return config.push.customerAudience === 'all' || config.push.testUserIds.has(userId.toLowerCase());
}

/** STEP 99 — قيد «المؤهَّلين» لمعاينات اللوحة: حسابات الاختبار في وضعه، وإلا `null`. */
export function customerPushRestriction(): string[] | null {
  return config.push.customerAudience === 'all' ? null : [...config.push.testUserIds];
}

/**
 * حالة الدفع لهذه البيئة — للمهمّة ولوحة التحكم.
 *
 * لا ترمي: اعتمادٌ ناقص يعني `configured: false` وسبباً مقروءاً، لا انهيار
 * المهمّة ولا طلب اللوحة. الإشعارات داخل التطبيق لا تتأثر.
 */
export function pushStatus(): { configured: boolean; provider: PushProvider | null; reason: string | null } {
  try {
    return { configured: true, provider: pushProvider(), reason: null };
  } catch (error) {
    return {
      configured: false,
      provider: null,
      reason: error instanceof Error ? error.message : 'push_not_configured',
    };
  }
}
