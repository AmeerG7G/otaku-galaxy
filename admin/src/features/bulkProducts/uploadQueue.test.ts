import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { BACKOFF_START_SECONDS, UploadQueue, type ImageUpdate } from './uploadQueue'

/**
 * طابور الرفع (STEP 100): ثلاثة على الأكثر، الفشل لصورته وحدها، و429 توقّفٌ
 * مؤقّت للطابور كله يُستأنف تلقائياً — لا فشلٌ ولا تجاوزٌ للحدّ.
 * الوقت والمؤقّتات مُحقنة: لا انتظار حقيقي ولا ساعة مزيّفة عامة.
 */

const file = (name: string) => new File([new Uint8Array([1])], name)

function harness() {
  let now = 1_000_000
  const timers: Array<{ at: number; run: () => void; cleared?: boolean }> = []
  const pending = new Map<string, { resolve: (ref: string) => void; reject: (error: unknown) => void; signal: AbortSignal }>()
  const updates = new Map<string, ImageUpdate>()
  let inFlight = 0
  let maxInFlight = 0
  let calls = 0

  const queue = new UploadQueue({
    upload: (f, { signal }) =>
      new Promise<string>((resolve, reject) => {
        calls += 1
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        const done = () => { inFlight -= 1 }
        pending.set(f.name, {
          resolve: (ref) => { done(); resolve(ref) },
          reject: (error) => { done(); reject(error) },
          signal,
        })
        signal.addEventListener('abort', () => { done(); reject(new Error('aborted')) })
      }),
    onUpdate: (key, update) => updates.set(key, update),
    now: () => now,
    setTimer: (run, ms) => {
      const timer = { at: now + ms, run }
      timers.push(timer)
      return timer
    },
    clearTimer: (handle) => { (handle as { cleared?: boolean }).cleared = true },
  })

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    queue,
    updates,
    pending,
    get maxInFlight() { return maxInFlight },
    get calls() { return calls },
    async succeed(name: string) {
      pending.get(name)!.resolve(`/uploads/product/${name}`)
      pending.delete(name)
      await flush()
    },
    async fail(name: string, error: unknown) {
      pending.get(name)!.reject(error)
      pending.delete(name)
      await flush()
    },
    async advance(ms: number) {
      now += ms
      for (const timer of timers.filter((t) => !t.cleared && t.at <= now)) {
        timer.cleared = true
        timer.run()
      }
      await flush()
    },
  }
}

const enqueue = (h: ReturnType<typeof harness>, names: string[]) =>
  h.queue.enqueue(names.map((name) => ({ key: name, file: file(name) })))

describe('UploadQueue', () => {
  it('never runs more than 3 uploads at once, and drains everything', async () => {
    const h = harness()
    const names = Array.from({ length: 80 }, (_, i) => `img${i}`)
    enqueue(h, names)
    expect(h.pending.size).toBe(3)
    for (const name of names) {
      await h.succeed(name)
      expect(h.pending.size).toBeLessThanOrEqual(3)
    }
    expect(h.maxInFlight).toBe(3)
    expect(names.every((name) => h.updates.get(name)?.state === 'done')).toBe(true)
  })

  it('a failure marks only that image; the rest continue; retry re-uploads it', async () => {
    const h = harness()
    enqueue(h, ['a', 'b', 'c', 'd'])
    await h.fail('b', new ApiError('خطأ في الخادم', 500))
    expect(h.updates.get('b')).toMatchObject({ state: 'failed', error: 'خطأ في الخادم' })
    expect(h.pending.has('d')).toBe(true)
    await h.succeed('a')
    await h.succeed('c')
    await h.succeed('d')
    h.queue.retry('b', file('b'))
    expect(h.updates.get('b')?.state).toBe('uploading')
    await h.succeed('b')
    expect(h.updates.get('b')).toMatchObject({ state: 'done', ref: '/uploads/product/b' })
  })

  it('429 pauses the whole queue without failing the image, then resumes after Retry-After', async () => {
    const h = harness()
    enqueue(h, ['a', 'b', 'c', 'd', 'e'])
    await h.fail('a', new ApiError('رفعٌ كثير', 429, 'UPLOAD_RATE_LIMITED', { retryAfterSeconds: 40 }))
    expect(h.updates.get('a')?.state).toBe('waiting')
    expect(h.queue.status().pausedUntil).not.toBeNull()
    // لا يُبدأ رفعٌ جديد أثناء التوقّف، حتى حين ينتهي ما كان جارياً.
    await h.succeed('b')
    await h.succeed('c')
    expect(h.pending.size).toBe(0)
    expect(h.updates.get('b')?.state).toBe('done')

    await h.advance(39_000)
    expect(h.pending.size).toBe(0)
    await h.advance(1_000)
    expect(h.queue.status().pausedUntil).toBeNull()
    // المحدود أولاً، ثم البقية بالترتيب.
    expect([...h.pending.keys()]).toEqual(['a', 'd', 'e'])
    await h.succeed('a')
    expect(h.updates.get('a')?.state).toBe('done')
  })

  it('without a readable Retry-After it backs off 15 s, then doubles', async () => {
    const h = harness()
    enqueue(h, ['a'])
    await h.fail('a', new ApiError('طلبات كثيرة', 429, 'RATE_LIMITED'))
    await h.advance(BACKOFF_START_SECONDS * 1000 - 1)
    expect(h.pending.size).toBe(0)
    await h.advance(1)
    expect(h.pending.has('a')).toBe(true)
    await h.fail('a', new ApiError('طلبات كثيرة', 429, 'RATE_LIMITED'))
    await h.advance(BACKOFF_START_SECONDS * 1000)
    expect(h.pending.size).toBe(0)
    await h.advance(BACKOFF_START_SECONDS * 1000)
    expect(h.pending.has('a')).toBe(true)
    await h.succeed('a')
    expect(h.updates.get('a')?.state).toBe('done')
  })

  it('cancel aborts an in-flight upload and drops its result', async () => {
    const h = harness()
    enqueue(h, ['a', 'b', 'c', 'd'])
    const signal = h.pending.get('a')!.signal
    h.queue.cancel('a')
    expect(signal.aborted).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.updates.get('a')?.state).toBe('uploading')
    // مكانه للتالي.
    expect(h.pending.has('d')).toBe(true)
    h.queue.cancel('d')
    expect(h.calls).toBe(4)
  })
})
