import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.setConfig({ testTimeout: 60_000 })

vi.mock('../api/productsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/productsApi')>()),
  bulkCreateProducts: vi.fn(),
}))
vi.mock('../api/categoriesApi', () => ({ listAdminCategories: vi.fn() }))
vi.mock('../api/uploadsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/uploadsApi')>()),
  uploadImage: vi.fn(),
}))

import { bulkCreateProducts } from '../api/productsApi'
import { listAdminCategories } from '../api/categoriesApi'
import { uploadImage } from '../api/uploadsApi'
import { ApiError } from '../api/client'
import { scheduleFromFields } from '../utils/productSchedule'
import { setViewportWidth, DESKTOP, PHONE } from '../test/viewport'
import ProductBulkNewPage, { BULK_DRAFT_STORAGE_KEY } from './ProductBulkNewPage'

/**
 * [CRITICAL] إنشاء منتجات بالجملة في اللوحة (STEP 100).
 *
 * صورةٌ ← منتجٌ مستقلّ؛ القيم المشتركة تحفظ التعديل الفردي؛ الرفع ثلاثةٌ على
 * الأكثر ويتوقّف عند 429؛ والإرسال طلبٌ واحد بمفتاحٍ ثابت لا يتكرّر.
 * الاستعلامات بالمعرّفات والتسميات لا بالأدوار — عشرات البطاقات تُبطئ jsdom.
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const file = (name: string) => new File([PNG], name, { type: 'image/png' })

function renderPage(path = '/products/bulk-new?categoryId=c1') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider direction="rtl" theme={{ token: { motion: false } }}>
        <AntApp>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/products/bulk-new" element={<ProductBulkNewPage />} />
              <Route path="/products" element={<div>قائمة المنتجات</div>} />
            </Routes>
          </MemoryRouter>
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
}

const uploadInput = () =>
  screen.getByTestId('bulk-step-upload').querySelector('input[type="file"]') as HTMLInputElement
const tile = (n: number) => screen.getByTestId(`bulk-tile-${n}`)
const next = () => fireEvent.click(screen.getByTestId('bulk-next'))
const card = (n: number) => within(screen.getByTestId(`bulk-item-${n}`))
/** زرّ تأكيدٍ داخل نافذة Popconfirm المفتوحة — الزرّ المُطلِق يحمل الاسم نفسه أحياناً. */
const confirmButton = async (name: string) => {
  await waitFor(() => expect(document.querySelector('.ant-popconfirm')).not.toBeNull())
  return within(document.querySelector('.ant-popconfirm') as HTMLElement).getByRole('button', { name })
}

async function put(user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) {
  await user.click(input)
  await user.clear(input)
  await user.paste(text)
}

/** تحميلٌ يُحسم يدوياً — لعدّ الطلبات المتزامنة. */
function deferredUploads() {
  const pending = new Map<string, { resolve: (v: string) => void; reject: (e: unknown) => void }>()
  let inFlight = 0
  let max = 0
  vi.mocked(uploadImage).mockImplementation(
    (f: File) =>
      new Promise<string>((resolve, reject) => {
        inFlight += 1
        max = Math.max(max, inFlight)
        pending.set(f.name, {
          resolve: (v) => { inFlight -= 1; resolve(v) },
          reject: (e) => { inFlight -= 1; reject(e) },
        })
      }),
  )
  return {
    pending,
    get max() { return max },
    get inFlight() { return inFlight },
    async finish(name: string) {
      await act(async () => {
        pending.get(name)!.resolve(`/uploads/product/2026/12/${name}`)
        pending.delete(name)
      })
    },
  }
}

async function toUploadStep() {
  await waitFor(() => expect(screen.getByTestId('bulk-next')).toBeEnabled())
  next()
  await screen.findByTestId('bulk-step-upload')
}

async function uploadAll(user: ReturnType<typeof userEvent.setup>, names: string[]) {
  await user.upload(uploadInput(), names.map(file))
  await waitFor(() => expect(tile(names.length)).toHaveAttribute('data-state', 'done'))
  for (let i = 1; i <= names.length; i += 1) expect(tile(i)).toHaveAttribute('data-state', 'done')
}

async function fillShared(user: ReturnType<typeof userEvent.setup>, values: { name?: string; description?: string; price?: string; stock?: string }) {
  if (values.name !== undefined) await put(user, screen.getByLabelText('الاسم المشترك'), values.name)
  if (values.description !== undefined) await put(user, screen.getByLabelText('الوصف المشترك'), values.description)
  if (values.price !== undefined) await put(user, screen.getByLabelText('السعر المشترك'), values.price)
  if (values.stock !== undefined) await put(user, screen.getByLabelText('المخزون المشترك'), values.stock)
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  setViewportWidth(DESKTOP)
  vi.mocked(listAdminCategories).mockResolvedValue({
    items: [
      { id: 'c1', name: 'ألواح', imageUrl: null, sortOrder: 0, isActive: true, subcategories: [{ id: 's1', name: 'خشب', sortOrder: 0 }] },
      { id: 'c2', name: 'أقلام', imageUrl: null, sortOrder: 1, isActive: true, subcategories: [] },
    ],
  } as never)
  vi.mocked(uploadImage).mockImplementation(async (f: File) => `/uploads/product/2026/12/${f.name}`)
  vi.mocked(bulkCreateProducts).mockResolvedValue({
    count: 3,
    products: [],
    replayed: false,
    message: 'أُنشئ 3 منتجاً',
  })
})

afterEach(() => {
  setViewportWidth(PHONE)
})

describe('سير العمل الكامل', () => {
  it('[CRITICAL] 3 images → 3 independent products; shared values keep individual overrides; one request', async () => {
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    await uploadAll(user, ['a.png', 'b.png', 'c.png'])
    next()
    await fillShared(user, { name: 'Pen', description: 'قلم أنمي', price: '5000', stock: '7' })
    next()
    await screen.findByTestId('bulk-step-items')
    // الاسم كما كُتب: لا أرقام ولا أسماء ملفات.
    expect(card(1).getByLabelText('اسم المنتج 1')).toHaveValue('Pen')
    expect(card(3).getByLabelText('اسم المنتج 3')).toHaveValue('Pen')
    await put(user, card(2).getByLabelText('اسم المنتج 2'), 'Pen ناروتو')
    await put(user, card(3).getByLabelText('سعر المنتج 3'), '7000')

    // العودة إلى القيم المشتركة وتغيير السعر: المنتج ٣ يبقى ٧٠٠٠.
    fireEvent.click(screen.getByTestId('bulk-prev'))
    await fillShared(user, { price: '6000' })
    expect(screen.getByTestId('bulk-overridden-price')).toHaveTextContent('1 معدَّل يدوياً')
    next()
    await screen.findByTestId('bulk-step-items')
    expect(card(3).getByLabelText('سعر المنتج 3')).toHaveValue('7000')
    expect(card(1).getByLabelText('سعر المنتج 1')).toHaveValue('6000')

    next() // النشر
    next() // المراجعة
    await screen.findByTestId('bulk-step-review')
    expect(screen.getByTestId('bulk-review-publication')).toHaveTextContent('تظهر فوراً')
    const submit = screen.getByTestId('bulk-submit')
    await waitFor(() => expect(submit).toBeEnabled())
    // نقرتان سريعتان = طلبٌ واحد.
    fireEvent.click(submit)
    fireEvent.click(submit)

    await screen.findByText('قائمة المنتجات', {}, { timeout: 5000 })
    expect(bulkCreateProducts).toHaveBeenCalledTimes(1)
    const [payload, key] = vi.mocked(bulkCreateProducts).mock.calls[0]!
    expect(key).toMatch(/^[0-9a-f-]{36}$/)
    expect(payload).toEqual({
      categoryId: 'c1',
      subcategoryId: null,
      isActive: true,
      publishAt: null,
      availableForSaleAt: null,
      items: [
        { nameAr: 'Pen', descriptionAr: 'قلم أنمي', price: 6000, stock: 7, images: ['/uploads/product/2026/12/a.png'] },
        { nameAr: 'Pen ناروتو', descriptionAr: 'قلم أنمي', price: 6000, stock: 7, images: ['/uploads/product/2026/12/b.png'] },
        { nameAr: 'Pen', descriptionAr: 'قلم أنمي', price: 7000, stock: 7, images: ['/uploads/product/2026/12/c.png'] },
      ],
    })
    // نجاحٌ يمسح المسودّة المحفوظة.
    expect(sessionStorage.getItem(BULK_DRAFT_STORAGE_KEY)).toBeNull()
  })
})

describe('الرفع', () => {
  it('[CRITICAL] uploads 80 images with at most 3 requests in flight', async () => {
    const uploads = deferredUploads()
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    const names = Array.from({ length: 82 }, (_, i) => `img${i}.png`)
    await user.upload(uploadInput(), names.map(file))
    // ٨٠ منتجاً فقط — الصورتان الزائدتان لا تُضافان ولا تُرفعان.
    await screen.findByTestId('bulk-tile-80')
    expect(screen.queryByTestId('bulk-tile-81')).toBeNull()
    for (const name of names.slice(0, 80)) {
      await waitFor(() => expect(uploads.pending.has(name)).toBe(true))
      expect(uploads.inFlight).toBeLessThanOrEqual(3)
      await uploads.finish(name)
    }
    expect(uploads.max).toBe(3)
    expect(uploadImage).toHaveBeenCalledTimes(80)
    await waitFor(() => expect(screen.getByTestId('bulk-upload-progress')).toHaveTextContent('رُفعت 80 من 80'))
  }, 120_000)

  it('a failed image fails alone and Retry re-uploads it', async () => {
    let attempts = 0
    vi.mocked(uploadImage).mockImplementation(async (f: File) => {
      if (f.name === 'b.png' && attempts++ === 0) throw new ApiError('تعذر الاتصال بالخادم', 0)
      return `/uploads/product/2026/12/${f.name}`
    })
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    await user.upload(uploadInput(), [file('a.png'), file('b.png'), file('c.png')])
    await waitFor(() => expect(tile(2)).toHaveAttribute('data-state', 'failed'))
    expect(tile(1)).toHaveAttribute('data-state', 'done')
    expect(tile(3)).toHaveAttribute('data-state', 'done')
    expect(screen.getByTestId('bulk-tile-2-error')).toHaveTextContent('تعذر الاتصال بالخادم')
    fireEvent.click(within(tile(2)).getByLabelText('إعادة رفع صورة المنتج 2'))
    await waitFor(() => expect(tile(2)).toHaveAttribute('data-state', 'done'))
    expect(uploadImage).toHaveBeenCalledTimes(4)
  })

  it('replace uploads the new file for that product; remove drops the product', async () => {
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    await uploadAll(user, ['a.png', 'b.png', 'c.png'])
    const replaceInput = tile(2).querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(replaceInput, file('b2.png'))
    await waitFor(() => expect(uploadImage).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'b2.png' }), 'product', expect.anything()))
    await waitFor(() => expect(tile(2)).toHaveAttribute('data-state', 'done'))
    expect(tile(2).querySelector('img')?.getAttribute('src') ?? '').not.toContain('/b.png')

    fireEvent.click(within(tile(1)).getByLabelText('حذف المنتج: صورة المنتج 1'))
    await waitFor(() => expect(screen.queryByTestId('bulk-tile-3')).toBeNull())
    expect(screen.getByTestId('bulk-upload-progress')).toHaveTextContent('2 / 80')
  })

  it('[CRITICAL] 429 pauses the queue (not a failure) and resumes by itself', async () => {
    let limited = true
    vi.mocked(uploadImage).mockImplementation(async (f: File) => {
      if (limited) {
        limited = false
        throw new ApiError('رفعٌ كثير في وقت قصير', 429, 'UPLOAD_RATE_LIMITED', { retryAfterSeconds: 1 })
      }
      return `/uploads/product/2026/12/${f.name}`
    })
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    await user.upload(uploadInput(), [file('a.png'), file('b.png'), file('c.png'), file('d.png')])
    await screen.findByTestId('bulk-rate-limited')
    expect(tile(1)).not.toHaveAttribute('data-state', 'failed')
    await waitFor(() => expect(tile(4)).toHaveAttribute('data-state', 'done'), { timeout: 5000 })
    await waitFor(() => expect(tile(1)).toHaveAttribute('data-state', 'done'), { timeout: 5000 })
    expect(screen.queryByTestId('bulk-rate-limited')).toBeNull()
    expect(screen.getByTestId('bulk-upload-progress')).not.toHaveTextContent('تعذّر')
  })
})

describe('القيم المشتركة', () => {
  it('Overwrite All asks for confirmation, then replaces individual edits', async () => {
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    await uploadAll(user, ['a.png', 'b.png'])
    next()
    await fillShared(user, { stock: '5' })
    next()
    await put(user, await screen.findByLabelText('مخزون المنتج 1'), '2')
    fireEvent.click(screen.getByTestId('bulk-prev'))

    fireEvent.click(screen.getByTestId('bulk-overwrite-stock'))
    const confirm = await screen.findByText('استبدال المخزون في كل المنتجات؟')
    expect(screen.getByText('سيُكتب فوق 1 منتجاً عدّلت المخزون فيه يدوياً.')).toBeInTheDocument()
    // الإلغاء لا يغيّر شيئاً.
    fireEvent.click(await confirmButton('إلغاء'))
    next()
    expect(await screen.findByLabelText('مخزون المنتج 1')).toHaveValue('2')
    fireEvent.click(screen.getByTestId('bulk-prev'))

    fireEvent.click(screen.getByTestId('bulk-overwrite-stock'))
    expect(confirm).toBeTruthy()
    fireEvent.click(await confirmButton('استبدال الكل'))
    next()
    expect(await screen.findByLabelText('مخزون المنتج 1')).toHaveValue('5')
    expect(screen.getByLabelText('مخزون المنتج 2')).toHaveValue('5')
  })
})

describe('المراجعة والإرسال', () => {
  async function readyBatch(user: ReturnType<typeof userEvent.setup>, shared: Parameters<typeof fillShared>[1]) {
    renderPage()
    await toUploadStep()
    await uploadAll(user, ['a.png', 'b.png'])
    next()
    await fillShared(user, shared)
    next()
    next()
    next()
    await screen.findByTestId('bulk-step-review')
  }

  it('invalid products block submission and are listed', async () => {
    const user = userEvent.setup()
    await readyBatch(user, { name: 'قلم', price: '5000', stock: '1' })
    expect(screen.getByTestId('bulk-submit')).toBeDisabled()
    expect(within(screen.getByTestId('bulk-review-table')).getAllByText('الوصف مطلوب')).toHaveLength(2)
  })

  it('[CRITICAL] a retry after a lost response reuses the same Idempotency-Key', async () => {
    vi.mocked(bulkCreateProducts)
      .mockRejectedValueOnce(new ApiError('انتهت مهلة الاتصال بالخادم — أعد المحاولة', 0))
      .mockResolvedValueOnce({ count: 2, products: [], replayed: true, message: '' })
    const user = userEvent.setup()
    await readyBatch(user, { name: 'قلم', description: 'وصف', price: '5000', stock: '1' })
    fireEvent.click(screen.getByTestId('bulk-submit'))
    await waitFor(() => expect(bulkCreateProducts).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('bulk-submit')).toBeEnabled())
    fireEvent.click(screen.getByTestId('bulk-submit'))
    await screen.findByText('قائمة المنتجات', {}, { timeout: 5000 })
    const [first, second] = vi.mocked(bulkCreateProducts).mock.calls
    expect(second![1]).toBe(first![1])
    expect(second![0]).toEqual(first![0])
  })

  it('maps server item errors back to the product that caused them', async () => {
    vi.mocked(bulkCreateProducts).mockRejectedValueOnce(
      new ApiError('المنتج 2: الصورة غير موجودة على الخادم — أعد رفعها', 400, 'VALIDATION_ERROR', {
        details: { items: [{ index: 1, field: 'images.0', message: 'الصورة غير موجودة على الخادم — أعد رفعها' }] },
      }),
    )
    const user = userEvent.setup()
    await readyBatch(user, { name: 'قلم', description: 'وصف', price: '5000', stock: '1' })
    fireEvent.click(screen.getByTestId('bulk-submit'))
    await waitFor(() =>
      expect(within(screen.getByTestId('bulk-review-table')).getByText('الصورة غير موجودة على الخادم — أعد رفعها')).toBeInTheDocument(),
    )
    expect(screen.getByTestId('bulk-submit')).toBeDisabled()
  })

  it('a reused key with different values (409) warns instead of creating a second batch', async () => {
    vi.mocked(bulkCreateProducts).mockRejectedValueOnce(
      new ApiError('مفتاح عدم التكرار مستخدم لدفعةٍ أخرى', 409, 'IDEMPOTENCY_KEY_REUSED'),
    )
    const user = userEvent.setup()
    await readyBatch(user, { name: 'قلم', description: 'وصف', price: '5000', stock: '1' })
    fireEvent.click(screen.getByTestId('bulk-submit'))
    await screen.findByTestId('bulk-key-conflict')
    const firstKey = vi.mocked(bulkCreateProducts).mock.calls[0]![1]
    fireEvent.click(screen.getByTestId('bulk-new-key'))
    fireEvent.click(await confirmButton('دفعة جديدة'))
    await waitFor(() => expect(screen.queryByTestId('bulk-key-conflict')).toBeNull())
    fireEvent.click(screen.getByTestId('bulk-submit'))
    await waitFor(() => expect(bulkCreateProducts).toHaveBeenCalledTimes(2))
    expect(vi.mocked(bulkCreateProducts).mock.calls[1]![1]).not.toBe(firstKey)
  })

  it('[CRITICAL] the batch publication payload is exactly what the existing scheduling produces', async () => {
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    await uploadAll(user, ['a.png'])
    next()
    await fillShared(user, { name: 'قلم', description: 'وصف', price: '5000', stock: '1' })
    next()
    next()
    await screen.findByText('الظهور والبيع')
    fireEvent.click(screen.getByText('ظهور مجدول'))
    await put(user, await screen.findByLabelText('تاريخ الظهور'), '2099-01-23')
    await put(user, screen.getByLabelText('وقت الظهور'), '10:00')
    next()
    await screen.findByTestId('bulk-step-review')
    expect(screen.getByTestId('bulk-review-publication')).toHaveTextContent('2099-01-23 10:00')
    fireEvent.click(screen.getByTestId('bulk-submit'))
    await waitFor(() => expect(bulkCreateProducts).toHaveBeenCalledTimes(1))
    const expected = scheduleFromFields({ visibility: 'scheduled', publishDate: '2099-01-23', publishTime: '10:00', saleMode: 'with_publish' })
    expect(expected.ok).toBe(true)
    if (!expected.ok) return
    expect(vi.mocked(bulkCreateProducts).mock.calls[0]![0]).toMatchObject({
      isActive: true,
      publishAt: expected.publishAt,
      availableForSaleAt: null,
    })
  })
})

describe('المسودّة والتخطيط', () => {
  it('restores uploaded products after a reload and keeps the same Idempotency-Key', async () => {
    sessionStorage.setItem(
      BULK_DRAFT_STORAGE_KEY,
      JSON.stringify({
        idempotencyKey: '11111111-2222-4333-8444-555555555555',
        draft: {
          version: 1,
          categoryId: 'c2',
          subcategoryId: null,
          shared: { nameAr: 'قلم', descriptionAr: 'وصف', price: 5000, stock: 2 },
          items: [
            {
              key: 'item-1',
              values: { nameAr: 'قلم ناروتو', descriptionAr: 'وصف', price: 5000, stock: 2 },
              overridden: { nameAr: true, descriptionAr: false, price: false, stock: false },
              primary: '/uploads/product/2026/12/a.png',
              gallery: ['/uploads/product/2026/12/a2.png'],
            },
          ],
        },
      }),
    )
    renderPage('/products/bulk-new')
    await screen.findByTestId('bulk-restored')
    expect(await screen.findByLabelText('اسم المنتج 1')).toHaveValue('قلم ناروتو')
    next()
    next()
    await screen.findByTestId('bulk-step-review')
    await waitFor(() => expect(screen.getByTestId('bulk-submit')).toBeEnabled())
    fireEvent.click(screen.getByTestId('bulk-submit'))
    await waitFor(() => expect(bulkCreateProducts).toHaveBeenCalledTimes(1))
    const [payload, key] = vi.mocked(bulkCreateProducts).mock.calls[0]!
    expect(key).toBe('11111111-2222-4333-8444-555555555555')
    expect(payload).toMatchObject({
      categoryId: 'c2',
      items: [{ nameAr: 'قلم ناروتو', images: ['/uploads/product/2026/12/a.png', '/uploads/product/2026/12/a2.png'] }],
    })
  })

  it('warns before leaving while products are unsaved', async () => {
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    const quiet = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(quiet)
    expect(quiet.defaultPrevented).toBe(false)
    await uploadAll(user, ['a.png'])
    const leave = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leave)
    expect(leave.defaultPrevented).toBe(true)
  })

  it('stacks the steps vertically on a phone and horizontally on desktop', async () => {
    setViewportWidth(PHONE)
    const { container, unmount } = renderPage()
    await screen.findByTestId('bulk-step-category')
    expect(container.querySelector('.ant-steps-vertical')).not.toBeNull()
    unmount()
    setViewportWidth(DESKTOP)
    const desktop = renderPage()
    await screen.findByTestId('bulk-step-category')
    expect(desktop.container.querySelector('.ant-steps-horizontal')).not.toBeNull()
  })

  it('gallery images belong to one product only (drawer)', async () => {
    const user = userEvent.setup()
    renderPage()
    await toUploadStep()
    await uploadAll(user, ['a.png', 'b.png'])
    next()
    next()
    fireEvent.click(await screen.findByTestId('bulk-item-2-edit'))
    const drawer = await screen.findByTestId('bulk-drawer-gallery')
    const galleryInput = drawer.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(galleryInput, [file('b-extra1.png'), file('b-extra2.png')])
    await waitFor(() => expect(screen.getByTestId('bulk-drawer-gallery-2')).toHaveAttribute('data-state', 'done'))
    fireEvent.click(within(screen.getByTestId('bulk-drawer-gallery-1')).getByLabelText('حذف الصورة: الصورة الإضافية 1'))
    await waitFor(() => expect(screen.queryByTestId('bulk-drawer-gallery-2')).toBeNull())
    expect(card(2).getByText('+1 صور إضافية')).toBeInTheDocument()
    expect(card(1).queryByText(/صور إضافية/)).toBeNull()
  })
})
