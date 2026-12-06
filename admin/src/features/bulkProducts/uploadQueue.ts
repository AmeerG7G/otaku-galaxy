import { ApiError } from '../../api/client'

/**
 * طابور رفع الصور للإنشاء بالجملة (STEP 100).
 *
 *   • ثلاثة طلبات رفعٍ متزامنة على الأكثر (نفس `UPLOAD_CONCURRENCY` في محرّر التصاميم).
 *   • فشلٌ عادي يعلّم الصورة «فشل» وحدها؛ البقية تكمل، والإعادة يدوية لكل صورة.
 *   • ‏429 (حدّ الرفع أو الحدّ العام) **ليس فشلاً**: يتوقّف الطابور كله، وتعود
 *     الصورة إلى أوّله «بانتظار»، ثم يستأنف تلقائياً بعد المهلة. المهلة من
 *     `ApiError.retryAfterSeconds` إن عُرفت، وإلا تصاعدٌ (١٥، ٣٠، ٦٠… حتى ٥ دقائق).
 *     لا تخفيف للحدود ولا تجاوز: الطابور ينتظر ما يطلبه الخادم.
 *   • الإلغاء (حذف/استبدال) يقطع الطلب الجاري ويُسقط نتيجته.
 *
 * الطابور لا يعرف شكل المسودّة: يُبلغ تغيّرات كل صورة بمفتاحها عبر `onUpdate`.
 */

export const UPLOAD_CONCURRENCY = 3
export const BACKOFF_START_SECONDS = 15
export const BACKOFF_MAX_SECONDS = 300

export type UploadFn = (file: File, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => Promise<string>

export type ImageUpdate =
  | { state: 'queued' | 'waiting'; progress: number; error?: undefined }
  | { state: 'uploading'; progress: number; error?: undefined }
  | { state: 'done'; ref: string; progress: 1; error?: undefined }
  | { state: 'failed'; error: string; progress: number }

export interface QueueStatus {
  /** متى يُستأنف الرفع (ميلي ثانية منذ الحقبة)، أو `null` إن لم يكن متوقّفاً. */
  pausedUntil: number | null
  active: number
  pending: number
}

export interface UploadQueueOptions {
  upload: UploadFn
  onUpdate: (imageKey: string, update: ImageUpdate) => void
  onStatus?: (status: QueueStatus) => void
  concurrency?: number
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

interface Job {
  key: string
  file: File
}

export function isRateLimited(error: unknown): boolean {
  return error instanceof ApiError && error.status === 429
}

export class UploadQueue {
  private readonly pending: Job[] = []
  private readonly running = new Map<string, AbortController>()
  private pausedUntil: number | null = null
  private resumeTimer: unknown = null
  private backoffSeconds = 0
  private disposed = false
  private readonly concurrency: number
  private readonly now: () => number
  private readonly setTimer: (callback: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  private readonly options: UploadQueueOptions

  constructor(options: UploadQueueOptions) {
    this.options = options
    this.concurrency = options.concurrency ?? UPLOAD_CONCURRENCY
    this.now = options.now ?? Date.now
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms))
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  /** يضيف صوراً إلى آخر الطابور بترتيبها. */
  enqueue(jobs: ReadonlyArray<{ key: string; file: File }>) {
    for (const job of jobs) {
      this.options.onUpdate(job.key, { state: 'queued', progress: 0 })
      this.pending.push({ key: job.key, file: job.file })
    }
    this.pump()
  }

  /** إعادة صورةٍ فشلت — إلى أوّل الطابور (طلبها المسؤول الآن). */
  retry(key: string, file: File) {
    this.cancel(key)
    this.options.onUpdate(key, { state: 'queued', progress: 0 })
    this.pending.unshift({ key, file })
    this.pump()
  }

  /** يُخرج الصورة من الطابور ويقطع رفعها الجاري — نتيجتها لا تُكتب. */
  cancel(key: string) {
    const index = this.pending.findIndex((job) => job.key === key)
    if (index >= 0) this.pending.splice(index, 1)
    const controller = this.running.get(key)
    if (controller) {
      this.running.delete(key)
      controller.abort()
    }
    this.report()
  }

  /** يعيد الطابور للعمل بعد `dispose` — React في الوضع الصارم يركّب الأثر مرّتين. */
  reopen() {
    this.disposed = false
  }

  dispose() {
    this.disposed = true
    this.pending.length = 0
    for (const controller of this.running.values()) controller.abort()
    this.running.clear()
    if (this.resumeTimer !== null) this.clearTimer(this.resumeTimer)
    this.resumeTimer = null
  }

  status(): QueueStatus {
    return { pausedUntil: this.pausedUntil, active: this.running.size, pending: this.pending.length }
  }

  private report() {
    this.options.onStatus?.(this.status())
  }

  private pump() {
    if (this.disposed) return
    while (this.pausedUntil === null && this.running.size < this.concurrency && this.pending.length > 0) {
      void this.run(this.pending.shift()!)
    }
    this.report()
  }

  private pause(seconds: number | null) {
    // طلبان رُدّا 429 معاً: التوقّف واحد، والتصاعد لا يتضاعف مرّتين.
    if (this.pausedUntil !== null) {
      if (seconds === null || this.now() + seconds * 1000 <= this.pausedUntil) return
    } else {
      this.backoffSeconds = this.backoffSeconds === 0
        ? BACKOFF_START_SECONDS
        : Math.min(BACKOFF_MAX_SECONDS, this.backoffSeconds * 2)
    }
    const waitSeconds = seconds ?? this.backoffSeconds
    this.pausedUntil = this.now() + waitSeconds * 1000
    if (this.resumeTimer !== null) this.clearTimer(this.resumeTimer)
    this.resumeTimer = this.setTimer(() => {
      this.resumeTimer = null
      this.pausedUntil = null
      this.pump()
    }, waitSeconds * 1000)
  }

  private async run(job: Job) {
    const controller = new AbortController()
    this.running.set(job.key, controller)
    this.options.onUpdate(job.key, { state: 'uploading', progress: 0 })
    this.report()
    try {
      const ref = await this.options.upload(job.file, {
        signal: controller.signal,
        onProgress: (fraction) => {
          if (this.running.get(job.key) === controller) {
            this.options.onUpdate(job.key, { state: 'uploading', progress: fraction })
          }
        },
      })
      if (this.running.get(job.key) !== controller) return // أُلغيت أثناء الرفع
      this.running.delete(job.key)
      this.backoffSeconds = 0
      this.options.onUpdate(job.key, { state: 'done', ref, progress: 1 })
    } catch (error) {
      if (this.running.get(job.key) !== controller) return
      this.running.delete(job.key)
      if (isRateLimited(error)) {
        // ليس فشلاً: يعود إلى أوّل الطابور، والطابور كله ينتظر.
        this.pending.unshift(job)
        this.options.onUpdate(job.key, { state: 'waiting', progress: 0 })
        this.pause((error as ApiError).retryAfterSeconds)
      } else {
        const message = error instanceof Error && error.message ? error.message : 'تعذر رفع الصورة'
        this.options.onUpdate(job.key, { state: 'failed', error: message, progress: 0 })
      }
    } finally {
      this.pump()
    }
  }
}
