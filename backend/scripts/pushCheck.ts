import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config/index.js';
import { FcmPushProvider, pushStatus } from '../src/services/push/index.js';

/**
 * فحص اعتماد FCM على الخادم — بلا إرسال لأحد (STEP 99).
 *
 * يجيب عن «هل `FCM_*` في ملف البيئة صحيحة لهذا المشروع؟» قبل أي إشعارٍ حقيقي:
 *   1. يوقّع تأكيد JWT بالمفتاح ويبادله برمز وصول (المفتاح وحساب الخدمة صالحان).
 *   2. يطلب `messages:send` بـ`validate_only: true` إلى موضوعٍ لا مشترك فيه —
 *      FCM يتحقّق من الطلب كاملاً ولا يرسل شيئاً. نجاحه يثبت أن واجهة
 *      Firebase Cloud Messaging مفعّلة وأن لحساب الخدمة صلاحية الإرسال في
 *      **هذا** المشروع.
 *
 * [CRITICAL] لا يطبع المفتاح ولا رمز الوصول ولا البريد كاملاً ولا معرّفات
 * الحسابات — المشروع، والبيئة، ووضع الجمهور، وعدد حسابات الاختبار، والنتيجة.
 *
 * التشغيل على الخادم (مجلّد البيئة، بصلاحيّة من يقرأ ملف البيئة):
 *   ENV_FILE=./backend/.env.prod docker compose -p <project> --profile tools \
 *     run --rm -T migrate npx tsx scripts/pushCheck.ts --expect-project=otaku-galaxy-prod
 */

export const CHECK_TOPIC = 'og-credential-check';

export type CheckOutcome =
  | { ok: true }
  | { ok: false; httpStatus: number; status: string | null; reasons: string[]; hint: string };

/** يحوّل ردّ `messages:send` إلى نتيجةٍ مقروءة — رموز Google فقط، لا نصّ الخطأ. */
export function classifyValidateResponse(httpStatus: number, body: unknown): CheckOutcome {
  if (httpStatus >= 200 && httpStatus < 300) return { ok: true };
  const error = (body as { error?: { status?: string; details?: Array<Record<string, unknown>> } } | null)?.error;
  const reasons = (error?.details ?? [])
    .map((d) => (typeof d.reason === 'string' ? d.reason : typeof d.errorCode === 'string' ? d.errorCode : null))
    .filter((r): r is string => r !== null);
  const status = typeof error?.status === 'string' ? error.status : null;
  let hint = 'ردّ غير متوقّع من FCM.';
  if (reasons.includes('SERVICE_DISABLED') || reasons.includes('API_DISABLED')) {
    hint = 'واجهة Firebase Cloud Messaging API غير مفعّلة في هذا المشروع — فعّلها من Google Cloud Console.';
  } else if (httpStatus === 403 || status === 'PERMISSION_DENIED') {
    hint = 'لحساب الخدمة لا صلاحية إرسال — امنحه الدور «Firebase Cloud Messaging API Admin».';
  } else if (httpStatus === 404 || status === 'NOT_FOUND') {
    hint = 'المشروع في FCM_PROJECT_ID غير موجود أو لا يخصّ حساب الخدمة.';
  } else if (httpStatus === 401 || status === 'UNAUTHENTICATED') {
    hint = 'رمز الوصول مرفوض — راجع FCM_CLIENT_EMAIL وFCM_PRIVATE_KEY.';
  }
  return { ok: false, httpStatus, status, reasons, hint };
}

/** `abc…@project.iam.gserviceaccount.com` ⇒ `a…@project.iam.gserviceaccount.com`. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '(غير صالح)';
  return `${email[0]}…${email.slice(at)}`;
}

export function expectedProjectArg(argv: readonly string[]): string | null {
  const arg = argv.find((a) => a.startsWith('--expect-project='));
  return arg ? arg.slice('--expect-project='.length).trim() || null : null;
}

async function main(): Promise<number> {
  const { projectId, clientEmail, privateKey, timeoutMs, customerAudience, testUserIds } = config.push;
  console.log(`APP_ENV=${config.appEnv}`);
  console.log(`FCM_PROJECT_ID=${projectId || '(فارغ)'}`);
  console.log(`FCM_CLIENT_EMAIL=${clientEmail ? maskEmail(clientEmail) : '(فارغ)'}`);
  console.log(`PUSH_CUSTOMER_AUDIENCE=${customerAudience} (حسابات اختبار: ${testUserIds.size})`);

  const expected = expectedProjectArg(process.argv.slice(2));
  if (expected && expected !== projectId) {
    console.error(`FAIL: المشروع «${projectId || '(فارغ)'}» لا «${expected}» — بيئتان مختلطتان؟`);
    return 1;
  }

  const status = pushStatus();
  if (!status.configured || status.provider?.name !== 'fcm') {
    console.error(`FAIL: الدفع غير مُعدّ (${status.reason ?? status.provider?.name ?? 'unknown'}).`);
    return 1;
  }

  const provider = new FcmPushProvider({ projectId, clientEmail, privateKey, timeoutMs });
  let accessToken: string;
  try {
    accessToken = await provider.obtainAccessToken();
  } catch (error) {
    console.error(`FAIL: تعذّر الحصول على رمز وصول — ${error instanceof Error ? error.message : 'خطأ'}`);
    return 1;
  }
  console.log('OK: حساب الخدمة وُثّق ورمز الوصول صدر.');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        validate_only: true,
        message: { topic: CHECK_TOPIC, notification: { title: 'credential check', body: 'validate only' } },
      }),
      signal: controller.signal,
    });
  } catch (error) {
    console.error(`FAIL: تعذّر الوصول إلى FCM — ${error instanceof Error ? error.name : 'خطأ'}`);
    return 1;
  } finally {
    clearTimeout(timer);
  }
  const body = await response.json().catch(() => null);
  const outcome = classifyValidateResponse(response.status, body);
  if (outcome.ok) {
    console.log('OK: FCM HTTP v1 مفعّلة ولحساب الخدمة صلاحية الإرسال (validate_only — لم يُرسل شيء).');
    return 0;
  }
  console.error(
    `FAIL: HTTP ${outcome.httpStatus} ${outcome.status ?? ''} ${outcome.reasons.join(',')} — ${outcome.hint}`,
  );
  return 1;
}

function isInvokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(path.resolve(entry)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isInvokedDirectly()) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : 'خطأ');
      process.exit(1);
    });
}
