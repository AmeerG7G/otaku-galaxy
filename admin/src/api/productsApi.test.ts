import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('./client', async () => {
  class ApiError extends Error {
    readonly status: number
    readonly code: string | null

    constructor(message: string, status: number, code: string | null = null) {
      super(message)
      this.status = status
      this.code = code
    }
  }
  return {
    ApiError,
    get: vi.fn(),
    client: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  }
})

import { client, get } from './client'
import { getProductForEdit } from './productsApi'

/**
 * [CRITICAL] مسودّة التعديل من الحقول الصريحة لا من `name` المحسوم.
 *
 * المسار العام يحسم `name`/`description` بلغة الطلب. حتى مع ترويسة `ar`
 * الثابتة في العميل، لا يجوز أن تعتمد صحّة الحقل العربي على ترويسة: المسودّة
 * تُبنى من `nameAr`/`descriptionAr` وحدهما (الكردي متقاعد، 2026-11-23).
 */
describe('getProductForEdit — المحتوى العربي', () => {
  beforeEach(() => vi.clearAllMocks())

  const publicProduct = {
    id: 'p1',
    // حقلٌ قديم بقيمةٍ غير العربية — يجب ألّا يُقرأ.
    name: 'جانتای ناروتۆ',
    description: 'وەسفی کوردی',
    nameAr: 'حقيبة ناروتو',
    descriptionAr: 'وصف عربي',
    price: 1000,
    stock: 1,
    images: [],
    options: [],
    categoryId: 'c1',
    subcategoryId: null,
    rating: null,
    reviewCount: 0,
    isOffer: false,
    isSelected: false,
    previousPrice: null,
    pairPrice: null,
    discountPercent: null,
    hasDeliveryPromo: false,
    deliveryPromoAmount: 0,
    franchiseIds: [],
  }

  it('العربية من `nameAr` — مهما حمل `name`، ولا حقل كردي في المسودّة', async () => {
    vi.mocked(client.get).mockResolvedValue({ data: { success: true, data: publicProduct } })
    const { draft } = await getProductForEdit('p1')
    expect(draft).toMatchObject({ nameAr: 'حقيبة ناروتو', descriptionAr: 'وصف عربي' })
    expect(Object.keys(draft).filter((key) => /ckb/i.test(key))).toEqual([])
  })
})

/**
 * [CRITICAL] صفحة التعديل تقرأ مسار الإدارة: خيارات المنتج كما حُفظت، والموقوف
 * أيضاً (المسار العام يعيد الموقوف 404).
 */
describe('getProductForEdit — الخيارات من مسار الإدارة', () => {
  beforeEach(() => vi.clearAllMocks())

  const adminProduct = {
    id: 'p1',
    nameAr: 'تيشيرت',
    descriptionAr: 'وصف',
    price: 1000,
    stock: 4,
    images: [],
    categoryId: 'c1',
    subcategoryId: null,
    rating: null,
    reviewCount: 0,
    isActive: false,
    isOffer: false,
    isSelected: false,
    previousPrice: null,
    pairPrice: null,
    discountPercent: null,
    hasDeliveryPromo: false,
    deliveryPromoAmount: 0,
    franchiseIds: [],
    restockAt: null,
    options: [
      { id: 'o1', name: 'اللون', values: ['أسود', 'أبيض'] },
      { id: 'o2', name: 'المقاس', values: ['S'] },
    ],
  }

  it('reads /admin/products/:id and keeps each option\'s name and values — inactive products included', async () => {
    vi.mocked(client.get).mockResolvedValue({ data: { success: true, data: adminProduct } })
    const { draft, optionsLoaded } = await getProductForEdit('p1')
    expect(client.get).toHaveBeenCalledWith('/admin/products/p1')
    expect(optionsLoaded).toBe(true)
    expect(draft.isActive).toBe(false)
    expect(draft.options).toEqual([
      { name: 'اللون', values: ['أسود', 'أبيض'] },
      { name: 'المقاس', values: ['S'] },
    ])
  })

  it('an older server without the route (404): the admin list, with optionsLoaded false so the save leaves options alone', async () => {
    const { ApiError } = await import('./client')
    vi.mocked(client.get).mockRejectedValue(new ApiError('غير موجود', 404, 'NOT_FOUND'))
    vi.mocked(get).mockResolvedValue({ items: [{ ...adminProduct, options: [] }], hasMore: false } as never)
    const { draft, optionsLoaded } = await getProductForEdit('p1')
    expect(optionsLoaded).toBe(false)
    expect(draft.options).toEqual([])
    expect(draft.restockAt).toBeNull()
  })
})
