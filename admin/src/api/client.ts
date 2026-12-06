import axios, { AxiosError, type AxiosRequestConfig } from 'axios'
import type { ApiEnvelope } from '../types/api'
import { useAuthStore } from '../stores/authStore'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000/api'

export class ApiError extends Error {
  readonly status: number
  readonly code: string | null
  /** `error.details` من الخادم إن وُجد (مثل أخطاء البنود في الإنشاء بالجملة). */
  readonly details: unknown
  /**
   * ‏429 فقط: بعد كم ثانية تُقبل المحاولة التالية — من `Retry-After` أو
   * `RateLimit-Reset` إن أمكن قراءتهما، أو `error.retryAfterSeconds`، وإلا `null`.
   * [NOTE] اللوحة على أصلٍ غير أصل الـ API، والترويستان ليستا مكشوفتين في CORS،
   * فالمتصفح يخفيهما غالباً — `null` حينها، والمستدعي يتراجع بانتظارٍ متصاعد.
   */
  readonly retryAfterSeconds: number | null

  constructor(
    message: string,
    status: number,
    code: string | null = null,
    extra: { details?: unknown; retryAfterSeconds?: number | null } = {},
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = extra.details
    this.retryAfterSeconds = extra.retryAfterSeconds ?? null
  }
}

/** ثوانٍ موجبة من ترويسة أو حقل، أو `null`. `Retry-After` قد يكون تاريخاً. */
export function readRetryAfterSeconds(
  headers: Record<string, unknown> | undefined,
  body: { error?: { retryAfterSeconds?: unknown } | null } | undefined,
  now = Date.now(),
): number | null {
  const header = (name: string) => {
    const value = headers?.[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  }
  const seconds = (raw: string) => (/^\d+(\.\d+)?$/.test(raw) ? Math.ceil(Number(raw)) : null)
  const retryAfter = header('retry-after')
  if (retryAfter) {
    const direct = seconds(retryAfter)
    if (direct !== null) return Math.max(1, direct)
    const at = Date.parse(retryAfter)
    if (!Number.isNaN(at)) return Math.max(1, Math.ceil((at - now) / 1000))
  }
  const reset = seconds(header('ratelimit-reset'))
  if (reset !== null) return Math.max(1, reset)
  const fromBody = body?.error?.retryAfterSeconds
  if (typeof fromBody === 'number' && fromBody > 0) return Math.ceil(fromBody)
  return null
}

function fallbackMessage(status: number): string {
  if (status === 0) return 'تعذر الاتصال بالخادم — تحقق من الشبكة ثم أعد المحاولة'
  if (status === 401) return 'الجلسة منتهية — سجّل الدخول مجدداً'
  if (status === 403) return 'لا تملك صلاحية للقيام بهذا الإجراء'
  if (status === 404) return 'العنصر المطلوب غير موجود'
  // nginx يردّ ٤١٣ بصفحة HTML (`client_max_body_size`) قبل أن يصل الطلب للخادم.
  if (status === 413) return 'حجم الملف أكبر من الحدّ المسموح'
  if (status >= 500) return 'حدث خطأ غير متوقع في الخادم'
  return 'تعذر إكمال الطلب'
}

/**
 * [CRITICAL] `Accept-Language: ar` صريحة على كل طلب.
 *
 * مسارات `/admin` مثبَّتة على العربية في الخادم، لكن صفحة التعديل تقرأ خيارات
 * المنتج من المسار العام `/catalog/products/:id` الذي يحسم لغته من الترويسة —
 * والمتصفّح يرسل لغة نظامه (أو يسقط الخادم إلى تفضيل المسؤول المحفوظ، وقد
 * يكون كردياً). خيارٌ كرديٌّ محسوم كان سيُحفظ في العمود العربي. اللوحة عربيةٌ
 * كلّها، فتقول ذلك في كل طلب. محتوى المنتج نفسه يُقرأ من الحقول الصريحة
 * (`nameAr`…`descriptionCkb`) مهما كانت اللغة.
 */
const client = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: { 'Content-Type': 'application/json', 'Accept-Language': 'ar' },
})

export { client }

/**
 * طلبٌ **يُنهي الجلسة بنفسه** — الخروج (`/auth/logout`، STEP 94). ردّه أياً كان لا
 * يمرّ بمسح الجلسة والتحويل أدناه: الخروج يمسح ويحوّل بعده في كل الأحوال، و٤٠١
 * منه كان سيطلق تحويلاً ثانياً إلى `/login` أثناء الأول.
 */
// خاصيّةٌ في إعداد axios لا ترويسة: ترويسةٌ غير مألوفة تطلق طلب CORS تمهيدياً قد
// يرفضه الخادم فيسقط الخروج كله. axios يُبقي الخاصيّة في `error.config`.
export const ENDS_OWN_SESSION = { endsOwnSession: true } as AxiosRequestConfig

function endsOwnSession(config: AxiosRequestConfig | undefined): boolean {
  return (config as { endsOwnSession?: boolean } | undefined)?.endsOwnSession === true
}

client.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

client.interceptors.response.use(
  (response) => response,
  (error: AxiosError<ApiEnvelope<unknown>>) => {
    const status = error.response?.status ?? 0
    // نهاية الجلسة: 401 (توكن مرفوض/مُبطل) أو 403 لحساب أُوقف بعد إصداره.
    // بقية حالات 403 (نقص صلاحية) ليست نهاية جلسة ولا تُخرج المستخدم.
    const suspended =
      status === 403 && error.response?.data?.error?.code === 'ACCOUNT_SUSPENDED'
    if ((status === 401 || suspended) && !endsOwnSession(error.config)) {
      const state = useAuthStore.getState()
      if (state.token) state.clear()
      if (window.location.pathname !== '/login') {
        window.location.assign('/login')
      }
    }
    const body = error.response?.data
    const timedOut = error.code === 'ECONNABORTED'
    let message = body?.message ?? fallbackMessage(status)
    if (!body && !error.response && timedOut) {
      message = 'انتهت مهلة الاتصال بالخادم — أعد المحاولة'
    }
    const code = body?.error?.code ?? null
    const details = body?.error?.details
    const retryAfterSeconds =
      status === 429
        ? readRetryAfterSeconds(
            error.response?.headers as Record<string, unknown> | undefined,
            body as { error?: { retryAfterSeconds?: unknown } | null } | undefined,
          )
        : null
    return Promise.reject(new ApiError(message, status, code, { details, retryAfterSeconds }))
  },
)

export async function get<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const response = await client.get<ApiEnvelope<T>>(url, config)
  return response.data.data as T
}

export async function post<T>(
  url: string,
  data?: unknown,
  config?: AxiosRequestConfig,
): Promise<T> {
  const response = await client.post<ApiEnvelope<T>>(url, data, config)
  return response.data.data as T
}

export async function patch<T>(
  url: string,
  data?: unknown,
  config?: AxiosRequestConfig,
): Promise<T> {
  const response = await client.patch<ApiEnvelope<T>>(url, data, config)
  return response.data.data as T
}

export async function put<T>(
  url: string,
  data?: unknown,
  config?: AxiosRequestConfig,
): Promise<T> {
  const response = await client.put<ApiEnvelope<T>>(url, data, config)
  return response.data.data as T
}

export async function remove<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const response = await client.delete<ApiEnvelope<T>>(url, config)
  return response.data.data as T
}