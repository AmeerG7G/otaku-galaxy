import { createHash } from 'node:crypto';
import { config, isTest } from '../config/index.js';
import { db } from '../database/pool.js';
import { notificationPrefsRepo, type NotificationPrefKey } from '../repositories/notificationPrefsRepo.js';
import {
  CLAIM_LEASE_SECONDS,
  pushOutboxRepo,
  type DeviceCounts,
  type OutboxRow,
} from '../repositories/pushOutboxRepo.js';
import type { NotificationType } from '../types/index.js';
import { analyticsAggregator } from '../services/analytics/aggregator.js';
import {
  ADMIN_ANDROID_CHANNEL_ID,
  customerPushAllowed,
  pushStatus,
  type PushMessage,
  type PushProvider,
  type PushResult,
} from '../services/push/index.js';
import { rollUpPushOutbox } from '../services/push/rollup.js';

/**
 * مهمّة الدفع — ترسل صفوف `push_outbox` المستحقّة خارج الطلبات.
 *
 * [CRITICAL] لكل صفٍّ مصيرٌ صريح، ولا صفّ يبقى معلَّقاً إلى الأبد:
 *   sent     — وصل جهازاً واحداً على الأقل (أو المزوّد لم يرفض شيئاً).
 *   skipped  — لا يُرسَل أصلاً: الدفع غير مضبوط (`push_not_configured`)،
 *              أو أطفأه الزبون (`pref_disabled`)، أو لا جهاز (`no_devices`)،
 *              أو الزبون خارج حسابات الاختبار في وضع الاختبار (`test_mode`، STEP 99).
 *   failed   — كل الرموز رفضها المزوّد، أو نفدت المحاولات.
 *   pending  — عطلٌ عابر (شبكة، مهلة، 5xx، تبادل رمز الوصول) ⇒ محاولةٌ لاحقة
 *              بتباعد: ٣٠ث ثم دقيقتان ثم عشر دقائق، ثم `failed`.
 *
 * «غير مضبوط» ليس خطأً يُعاد: بيئةٌ بلا اعتماد FCM تُسجّل السبب وتمضي، ويبقى
 * الإشعار داخل التطبيق كاملاً. ولا مزوّد وهمي يدّعي الإرسال.
 */

/**
 * نوع إشعار التطبيق → مفتاح التفضيل الذي يحكمه (هجرة ٠٣٦).
 *
 * [CRITICAL] قرار المالك (2026-12-04): إطفاء «العروض» (`offers`) يكتم
 * `promotion` وحده — لا تحديثات الطلب ولا التوفّر ولا غيرها. لكلّ نوعٍ
 * معاملاتيٍّ مفتاحُه، و`Record<NotificationType, …>` يجبر كل نوعٍ جديد على
 * مفتاحٍ صريح عند الترجمة. التفضيل يحكم الدفع وحده؛ الإشعار داخل التطبيق
 * يُكتب دائماً. `birthday` لا يحكم أي نوع (بثّ شريحة الميلاد `promotion`).
 * مثبَّت في `tests/push-pref-mapping.test.ts`.
 */
export const PREF_FOR_TYPE: Readonly<Record<NotificationType, NotificationPrefKey>> = {
  orderAccepted: 'orders',
  orderRejected: 'orders',
  deliveryUpdate: 'orders',
  receiptReminder: 'orders',
  reviewApproved: 'reviews',
  reviewRejected: 'reviews',
  backInStock: 'stock',
  restockScheduled: 'stock',
  promotion: 'offers',
  rewardClaimed: 'points',
  birthday: 'birthday',
};

export const MAX_PUSH_ATTEMPTS = 3;
const RETRY_DELAYS_SECONDS = [30, 120, 600];
const RETENTION_DAYS = 30;
/** رمز زبونٍ صامتٌ هذه المدّة يُعطَّل؛ «جهازٌ نشط» في التحليلات = رأيناه خلال ٣٠ يوماً. */
export const STALE_TOKEN_DAYS = 60;

export function retryDelaySeconds(attempts: number): number {
  return RETRY_DELAYS_SECONDS[Math.min(attempts, RETRY_DELAYS_SECONDS.length) - 1] ?? 600;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  skipped: number;
  retried: number;
  failed: number;
  /** حسمٌ رُفض لأن عاملاً آخر التقط الصفّ بعد انتهاء الحجز — لا يُعدّ مرتين. */
  stale: number;
  /** صفوفٌ أُعيدت بلا معالجة لانقضاء ميزانية الدور (بلا استهلاك محاولة). */
  released: number;
}

/** ميزانية الدور: نصف مهلة الحجز — لا يطول دورٌ حتى يلتقط غيرُه صفوفه. */
export const DISPATCH_BUDGET_MS = (CLAIM_LEASE_SECONDS * 1000) / 2;

/** القيم نصّية في FCM `data` — والأرقام/القيم الفارغة تُهمَل. */
function stringData(data: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string' && value) out[key] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = String(value);
  }
  return out;
}

/**
 * نصّ الخطأ كما يُحفظ في `last_error`: مقتطعٌ، وأي سلسلةٍ بطول رمز جهاز أو مفتاح
 * تُحجب — لا رمز ولا سرّ في القاعدة أو السجلّ أبداً.
 */
export function scrubPushError(message: string): string {
  return message.replace(/[A-Za-z0-9_:\-]{60,}/g, '[redacted]').slice(0, 300);
}

async function allowedByCustomerPrefs(row: OutboxRow): Promise<boolean> {
  const type = typeof row.data.type === 'string' ? row.data.type : '';
  // نوعٌ لا مفتاح له لا يُكتم (القاعدة تحصر الأنواع أصلاً)؛ `hasOwn` لا سلسلة النماذج.
  if (!Object.hasOwn(PREF_FOR_TYPE, type)) return true;
  const key = PREF_FOR_TYPE[type as NotificationType];
  const prefs = await notificationPrefsRepo.getAll(db, row.user_id);
  return prefs[key];
}

type Outcome = 'sent' | 'skipped' | 'retried' | 'failed';

/** شكل الرسالة الذي يأخذه الجهاز — يحدّده الجمهور ومنصّة جهاز المسؤول. */
type TargetKind = 'customer' | 'admin_web' | 'admin_app';
interface SendTarget {
  token: string;
  kind: TargetKind;
}
const TARGET_KINDS: readonly TargetKind[] = ['customer', 'admin_web', 'admin_app'];

const MESSAGE_SHAPE: Readonly<Record<TargetKind, (row: OutboxRow) => Partial<PushMessage>>> = {
  customer: () => ({ dataOnly: false }),
  admin_web: () => ({ dataOnly: true }),
  // أحداث المسؤول بلا `notificationId`: الوسم معرّف الصفّ، فإعادة المحاولة تستبدل.
  admin_app: (row) => ({ dataOnly: false, androidChannelId: ADMIN_ANDROID_CHANNEL_ID, tag: `admin:${row.id}` }),
};

/**
 * دمج نتائج إرسال المجموعات في نتيجة واحدة. تتبّع كل جهاز (`acceptedTokens`)
 * يبقى ما دامت كل مجموعة ذكرته — وإلا فلا تتبّع (سلوك ما قبل STEP 97).
 */
export function mergePushResults(parts: readonly PushResult[]): PushResult {
  const tracked = parts.every((part) => part.acceptedTokens !== undefined);
  const retryAfter = parts.map((part) => part.retryAfterSeconds).filter((value): value is number => value !== undefined);
  return {
    sent: parts.reduce((sum, part) => sum + part.sent, 0),
    invalidTokens: parts.flatMap((part) => part.invalidTokens),
    transientFailures: parts.reduce((sum, part) => sum + (part.transientFailures ?? 0), 0),
    ...(tracked
      ? {
          acceptedTokens: parts.flatMap((part) => part.acceptedTokens ?? []),
          transientTokens: parts.flatMap((part) => part.transientTokens ?? []),
        }
      : {}),
    rejected: parts.reduce((sum, part) => sum + (part.rejected ?? 0), 0),
    rejectionCode: parts.find((part) => part.rejectionCode)?.rejectionCode,
    retryAfterSeconds: retryAfter.length > 0 ? Math.max(...retryAfter) : undefined,
  };
}

async function settle(summary: DispatchSummary, outcome: Outcome, applied: Promise<boolean>) {
  if (await applied) summary[outcome] += 1;
  else summary.stale += 1;
}

async function deliver(row: OutboxRow, provider: PushProvider, summary: DispatchSummary) {
  const isAdmin = row.audience === 'admin';
  if (!isAdmin && !(await allowedByCustomerPrefs(row))) {
    await settle(summary, 'skipped', pushOutboxRepo.markSkipped(db, row, 'pref_disabled'));
    return;
  }
  // [STEP 99] وضع الاختبار (افتراضيّ الإنتاج): الدفع لحسابات الاختبار وحدها حتى
  // يقرّر المالك `PUSH_CUSTOMER_AUDIENCE=all`. حكمٌ نهائي لهذا الصفّ — تفعيل
  // الدفع لاحقاً لا يُطلق ما تراكم قبله دفعةً واحدة على الزبائن.
  if (!isAdmin && !customerPushAllowed(row.user_id)) {
    await settle(summary, 'skipped', pushOutboxRepo.markSkipped(db, row, 'test_mode'));
    return;
  }

  const liveTargets: SendTarget[] = isAdmin
    ? (await pushOutboxRepo.adminDevices(db, row.user_id)).map(({ token, platform }) => ({
        token,
        // متصفّح اللوحة: رسالة بيانات لعامل الخدمة. تطبيق «إشعارات الإدارة»: إشعار نظام.
        kind: platform === 'web' ? ('admin_web' as const) : ('admin_app' as const),
      }))
    : (await pushOutboxRepo.customerTokens(db, row.user_id)).map((token) => ({ token, kind: 'customer' as const }));
  // [STEP 97] أجهزةٌ قبلت FCM الرسالةَ لها في محاولةٍ سابقة لهذا الصفّ لا تُرسل إليها ثانيةً.
  const alreadyAccepted = new Set(row.accepted_token_hashes ?? []);
  const priorAccepted = alreadyAccepted.size;
  const targets = liveTargets.filter((target) => !alreadyAccepted.has(tokenHash(target.token)));
  const tokens = targets.map((target) => target.token);
  if (tokens.length === 0) {
    if (priorAccepted > 0) {
      // ما بقي من الأجهزة الفاشلة اختفى (خرج، عُطّل): ما قُبل سابقاً هو الحصيلة.
      await settle(summary, 'sent', pushOutboxRepo.markSent(db, row, { accepted: priorAccepted, invalid: 0, transient: 0 }));
    } else {
      await settle(summary, 'skipped', pushOutboxRepo.markSkipped(db, row, 'no_devices'));
    }
    return;
  }

  const retryOrFail = async (reason: string, devices?: DeviceCounts, retryAfterSeconds?: number) => {
    if (row.attempts >= MAX_PUSH_ATTEMPTS) {
      await settle(summary, 'failed', pushOutboxRepo.markFailed(db, row, reason, devices));
    } else {
      const delay = Math.max(retryDelaySeconds(row.attempts), retryAfterSeconds ?? 0);
      await settle(summary, 'retried', pushOutboxRepo.scheduleRetry(db, row, delay, reason));
    }
  };

  // رسالةٌ لكل شكل: المسؤول على المتصفّح يأخذ رسالة بيانات يعرضها عامل الخدمة
  // بنفسه (فيضبط رابط النقر)؛ الزبون، وتطبيق «إشعارات الإدارة» على أندرويد، يأخذان
  // إشعاراً يعرضه النظام ولو كان التطبيق مغلقاً تماماً.
  const data = stringData(row.data);
  const groups = TARGET_KINDS.map((kind) => ({
    kind,
    tokens: targets.filter((target) => target.kind === kind).map((target) => target.token),
  })).filter((group) => group.tokens.length > 0);
  const parts: PushResult[] = [];
  const errors: unknown[] = [];
  for (const group of groups) {
    try {
      parts.push(await provider.send({ tokens: group.tokens, title: row.title, body: row.body, data, ...MESSAGE_SHAPE[group.kind](row) }));
    } catch (error) {
      // مجموعةٌ رمى إرسالها كلُّه: أجهزتها فشلت عطلاً عابراً، وما قبلته مجموعةٌ
      // أخرى يبقى مقبولاً (بصماته تُحفظ) فلا يتكرّر عليها في إعادة المحاولة.
      errors.push(error);
      parts.push({ sent: 0, invalidTokens: [], transientFailures: group.tokens.length, acceptedTokens: [], transientTokens: group.tokens });
    }
  }
  if (errors.length === groups.length) {
    const error = errors[0];
    await retryOrFail(scrubPushError(error instanceof Error ? error.message : 'push_error'));
    return;
  }
  const result = mergePushResults(parts);

  if (result.invalidTokens.length > 0) {
    if (isAdmin) await pushOutboxRepo.deactivateAdminTokens(db, result.invalidTokens);
    else await pushOutboxRepo.deactivateCustomerTokens(db, result.invalidTokens);
  }

  const transient = result.transientFailures ?? 0;
  const rejected = result.rejected ?? 0;
  const devices: DeviceCounts = {
    accepted: priorAccepted + result.sent,
    invalid: result.invalidTokens.length,
    transient,
  };
  // [STEP 97] بعض الأجهزة قبلت وبعضها فشل عطلاً عابراً: يُعاد للفاشلة وحدها ما بقيت
  // محاولات — والمقبولة تُحفظ بصماتُها فلا يتكرّر عليها الإشعار.
  if (priorAccepted + result.sent > 0 && transient > 0 && result.acceptedTokens && row.attempts < MAX_PUSH_ATTEMPTS) {
    const delay = Math.max(retryDelaySeconds(row.attempts), result.retryAfterSeconds ?? 0);
    await settle(
      summary,
      'retried',
      pushOutboxRepo.scheduleRetry(db, row, delay, `partial_transient:${transient}`, result.acceptedTokens.map(tokenHash)),
    );
    return;
  }
  if (priorAccepted + result.sent === 0 && transient > 0) {
    await retryOrFail(`transient_failures:${transient}`, devices, result.retryAfterSeconds);
    return;
  }
  // رفضٌ دائم لعلّة إعداد (مشروع Firebase خاطئ…): فشلٌ بسببه الصريح، بلا إعادة
  // ولا تعطيل رموز — اللوحة تعرض السبب بدل «أُرسل».
  if (priorAccepted + result.sent === 0 && rejected > 0) {
    await settle(
      summary,
      'failed',
      pushOutboxRepo.markFailed(db, row, `provider_rejected:${result.rejectionCode ?? 'UNKNOWN'}`, devices),
    );
    return;
  }
  if (priorAccepted + result.sent === 0 && result.invalidTokens.length === tokens.length) {
    await settle(summary, 'failed', pushOutboxRepo.markFailed(db, row, 'all_tokens_invalid', devices));
    return;
  }
  // إرسالٌ جزئي لا يُعاد: إعادتُه تكرّر الإشعار على الأجهزة التي قبلتها FCM.
  // «sent» = قبلتها FCM لجهازٍ واحدٍ على الأقل — لا «وصلت» ولا «عُرضت».
  await settle(summary, 'sent', pushOutboxRepo.markSent(db, row, devices, partialNote(transient, rejected, result.rejectionCode)));
}

/**
 * دورة واحدة: التقاط دفعة، ثم إرسالها خارج أي معاملة.
 *
 * `provider` يُمرَّر في الاختبارات؛ في التشغيل يُبنى من الإعداد، وغيابه
 * يعني `skipped: push_not_configured` لكل صفّ. ما لم يُعالَج قبل انقضاء
 * `budgetMs` يُعاد إلى الصندوق بلا استهلاك محاولة.
 */
/** ملاحظة الإرسال الجزئي: عطلٌ عابر و/أو رفضٌ دائم لبعض الأجهزة. */
/** بصمة رمز الجهاز في `accepted_token_hashes` — لا يُخزَّن الرمز نفسه مرةً ثانية. */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function partialNote(transient: number, rejected: number, code?: string): string | null {
  const parts = [
    ...(transient > 0 ? [`partial:${transient}`] : []),
    ...(rejected > 0 ? [`rejected:${rejected}:${code ?? 'UNKNOWN'}`] : []),
  ];
  return parts.length > 0 ? parts.join(' ') : null;
}

export async function dispatchPushOutbox(
  options: { provider?: PushProvider | null; batchSize?: number; budgetMs?: number; now?: () => number } = {},
): Promise<DispatchSummary> {
  const summary: DispatchSummary = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, stale: 0, released: 0 };
  const rows = await pushOutboxRepo.claimDue(db, options.batchSize ?? config.push.outboxBatchSize);
  summary.claimed = rows.length;
  if (rows.length === 0) return summary;

  const now = options.now ?? Date.now;
  const started = now();
  const budget = options.budgetMs ?? DISPATCH_BUDGET_MS;
  const provider = options.provider !== undefined ? options.provider : pushStatus().provider;
  for (let index = 0; index < rows.length; index += 1) {
    if (now() - started > budget) {
      summary.released += await pushOutboxRepo.releaseClaim(db, rows.slice(index));
      break;
    }
    const row = rows[index]!;
    if (!provider) {
      await settle(summary, 'skipped', pushOutboxRepo.markSkipped(db, row, 'push_not_configured'));
      continue;
    }
    try {
      await deliver(row, provider, summary);
    } catch (error) {
      // عطلٌ في القاعدة لصفٍّ واحد لا يوقف البقية؛ الصفّ يعود مستحقاً بعد الحجز.
      console.error('[push-outbox] row failed', { id: row.id, audience: row.audience, error: scrubPushError(String(error)) });
    }
  }
  if (!isTest) {
    // سجلٌّ منظَّم بلا رموز ولا محتوى: أعدادٌ فقط.
    console.info('[push-outbox] dispatch', summary);
  }
  return summary;
}

/**
 * صيانة الصندوق (كل ساعة تقريباً): التلخيص الدائم **أولاً**، ثم تطهير الملخَّص
 * القديم، ثم تعطيل الرموز الصامتة. ترتيبٌ مقصود: لا يُحذف ما لم يُلخَّص.
 */
export async function runPushMaintenance(): Promise<void> {
  const client = await db.connect();
  try {
    const today = await analyticsAggregator.today(client, config.storeTimezone);
    await rollUpPushOutbox(client, { tz: config.storeTimezone, today });
  } finally {
    client.release();
  }
  await pushOutboxRepo.purgeFinished(db, RETENTION_DAYS);
  await pushOutboxRepo.deactivateStaleCustomerTokens(db, STALE_TOKEN_DAYS);
}

/** جدولة المهمّة مع الخادم — تعيد دالة إيقافٍ لإغلاقٍ منظَّم. */
export function startPushOutboxScheduler(): () => void {
  const status = pushStatus();
  if (!status.configured) {
    console.warn(`[push] الدفع غير مضبوط (${status.reason}) — الإشعارات داخل التطبيق تعمل، والدفع يُسجَّل skipped.`);
  }
  let running = false;
  let ticks = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await dispatchPushOutbox();
      ticks += 1;
      if (ticks % 720 === 0) await runPushMaintenance();
    } catch (error) {
      console.error('[push-outbox] dispatch failed', error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), config.push.outboxIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
