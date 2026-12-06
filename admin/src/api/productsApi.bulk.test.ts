import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { ApiError, client, readRetryAfterSeconds } from './client'
import { BULK_CREATE_TIMEOUT_MS, bulkCreateProducts, bulkServerIssues } from './productsApi'
import { uploadImage } from './uploadsApi'

/**
 * الإنشاء بالجملة عبر **العميل الحقيقي** (STEP 100) — لا يُستبدل إلا محوّل الشبكة:
 * المفتاح في الترويسة، مهلة الدفعة، تفاصيل البنود في الخطأ، ومهلة 429.
 */

let sent: InternalAxiosRequestConfig[] = []
let respond: (config: InternalAxiosRequestConfig) => ReturnType<AxiosAdapter>
const originalAdapter = client.defaults.adapter

function failWith(status: number, data: unknown, headers: Record<string, string> = {}) {
  respond = async (config) => {
    throw new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, null, {
      data,
      status,
      statusText: '',
      headers,
      config,
    })
  }
}

beforeEach(() => {
  sent = []
  respond = async (config) => ({
    data: {
      success: true,
      data: { count: 1, products: [{ index: 0, id: 'p1', nameAr: 'قلم' }], replayed: false },
      message: 'أُنشئ 1 منتجاً',
    },
    status: 201,
    statusText: 'Created',
    headers: {},
    config,
  })
  client.defaults.adapter = (config) => {
    sent.push(config)
    return respond(config)
  }
})

afterEach(() => {
  client.defaults.adapter = originalAdapter
})

describe('bulkCreateProducts', () => {
  it('sends the Idempotency-Key header with the batch timeout', async () => {
    const result = await bulkCreateProducts({ categoryId: 'c1', items: [] }, 'key-1')
    expect(result).toEqual({
      count: 1,
      products: [{ index: 0, id: 'p1', nameAr: 'قلم' }],
      replayed: false,
      message: 'أُنشئ 1 منتجاً',
    })
    expect(sent[0]!.url).toBe('/admin/products/bulk')
    expect(sent[0]!.headers['Idempotency-Key']).toBe('key-1')
    expect(sent[0]!.timeout).toBe(BULK_CREATE_TIMEOUT_MS)
  })

  it('exposes per-item validation details from the server', async () => {
    failWith(400, {
      success: false,
      data: null,
      message: 'المنتج 2: الاسم قصير جداً',
      error: { code: 'VALIDATION_ERROR', details: { items: [{ index: 1, field: 'nameAr', message: 'الاسم قصير جداً' }] } },
    })
    const error = await bulkCreateProducts({}, 'k').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).message).toBe('المنتج 2: الاسم قصير جداً')
    expect(bulkServerIssues(error)).toEqual([{ index: 1, field: 'nameAr', message: 'الاسم قصير جداً' }])
    expect(bulkServerIssues(new Error('x'))).toEqual([])
  })
})

describe('429 retry hint', () => {
  it('reads Retry-After when the browser exposes it', async () => {
    failWith(429, { success: false, data: null, message: 'رفعٌ كثير', error: { code: 'UPLOAD_RATE_LIMITED' } }, { 'retry-after': '42' })
    const error = (await uploadImage(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png'), 'product').catch((e: unknown) => e)) as ApiError
    expect(error.status).toBe(429)
    expect(error.code).toBe('UPLOAD_RATE_LIMITED')
    expect(error.retryAfterSeconds).toBe(42)
  })

  it('is null when the headers are hidden by CORS and the body has no hint', async () => {
    failWith(429, { success: false, data: null, message: 'رفعٌ كثير', error: { code: 'UPLOAD_RATE_LIMITED' } })
    const error = (await uploadImage(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'a.jpg'), 'product').catch((e: unknown) => e)) as ApiError
    expect(error.retryAfterSeconds).toBeNull()
  })

  it('accepts RateLimit-Reset, an HTTP date, or error.retryAfterSeconds', () => {
    const now = Date.parse('2026-12-06T10:00:00Z')
    expect(readRetryAfterSeconds({ 'ratelimit-reset': '17' }, undefined, now)).toBe(17)
    expect(readRetryAfterSeconds({ 'retry-after': 'Sun, 06 Dec 2026 10:01:00 GMT' }, undefined, now)).toBe(60)
    expect(readRetryAfterSeconds({}, { error: { retryAfterSeconds: 9 } }, now)).toBe(9)
    expect(readRetryAfterSeconds({ 'retry-after': 'soon' }, undefined, now)).toBeNull()
  })
})
