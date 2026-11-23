import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.setConfig({ testTimeout: 60_000 })

vi.mock('../api/productsApi', () => ({
  createProduct: vi.fn(),
  getProductForEdit: vi.fn(),
  updateProduct: vi.fn(),  // الجدولة (100): تنبيهات وإجراءات نشر — لا شيء في هذه السويت.
  listProductScheduleAlerts: vi.fn(async () => []),
  productPublication: vi.fn(),
}))
vi.mock('../api/categoriesApi', () => ({ listAdminCategories: vi.fn() }))
vi.mock('../api/communityApi', () => ({ listFranchises: vi.fn() }))
vi.mock('../api/uploadsApi', () => ({ uploadImage: vi.fn() }))

import { createProduct, getProductForEdit, updateProduct } from '../api/productsApi'
import { listAdminCategories } from '../api/categoriesApi'
import { listFranchises } from '../api/communityApi'
import { uploadImage } from '../api/uploadsApi'
import ProductNewPage from './ProductNewPage'
import ProductEditPage from './ProductEditPage'
import type { ProductFormDraft } from '../types/products'

/**
 * إضافة التصاميم بالجملة وإدارتها (2026-11-23).
 *
 * صورٌ كثيرة ← تصميمٌ لكل صورة باسمٍ رقمي بترتيب الاختيار وبالكمية الموحّدة
 * **لكل** تصميم؛ سعرٌ موروث أو خاص لكلٍّ؛ تحديث المخزون بالجملة بتأكيد.
 * الاستعلامات بالمعرّفات والتسميات لا بالأدوار — عشرات البطاقات تُبطئ
 * استعلامات الدور في jsdom.
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const file = (name: string) => new File([PNG], name, { type: 'image/png' })

function shell(path: string, element: React.ReactNode, route: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider direction="rtl" theme={{ token: { motion: false } }}>
        <AntApp>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path={route} element={element} />
              <Route path="/products" element={<div>قائمة المنتجات</div>} />
            </Routes>
          </MemoryRouter>
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
}

const rows = () => screen.queryAllByTestId('variant-row')
const row = (index: number) => within(rows()[index]!)
const nameOf = (index: number) => row(index).getByLabelText(new RegExp(`^اسم \\S+ ${index + 1}$`))
const stockOf = (index: number) => row(index).getByLabelText(new RegExp(`^مخزون \\S+ ${index + 1}$`))
/** الصورة المعروضة في البطاقة — لا حقلَ رابطٍ يُقرأ (الرفع من الجهاز هو الطريقة الوحيدة). */
const imageOf = (index: number) => rows()[index]!.querySelector('img')?.getAttribute('src') ?? ''
const priceOf = (index: number) => row(index).getByLabelText(new RegExp(`^السعر الخاص لـ\\S+ ${index + 1}$`))
const bulkInput = () =>
  screen.getByTestId('variants-toolbar').querySelector('input[type="file"]') as HTMLInputElement

async function put(user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) {
  await user.click(input)
  await user.paste(text)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listAdminCategories).mockResolvedValue({
    items: [{ id: 'c1', name: 'قسم', imageUrl: null, sortOrder: 0, isActive: true, subcategories: [] }],
  } as never)
  vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
  vi.mocked(createProduct).mockResolvedValue({ product: {} as never, message: 'أُضيف المنتج' })
  vi.mocked(updateProduct).mockResolvedValue({ product: {} as never, message: 'تم' })
  vi.mocked(uploadImage).mockImplementation(async (f: File) => `/uploads/product/2026/11/${f.name}`)
})

describe('إنشاء منتجٍ بتصاميم بالجملة', () => {
  const renderNew = () => shell('/products/new?categoryId=c1', <ProductNewPage />, '/products/new')

  async function basics(user: ReturnType<typeof userEvent.setup>) {
    await put(user, await screen.findByLabelText('اسم المنتج بالعربي'), 'حقيبة أنمي')
    await put(user, screen.getByLabelText('وصف المنتج بالعربي'), 'حقائب بتصاميم')
    await put(user, screen.getByLabelText('السعر'), '20000')
  }

  async function setBulkQuantity(user: ReturnType<typeof userEvent.setup>, value: string) {
    const input = screen.getByLabelText('الكمية لكل التصميم عند الإضافة')
    await user.clear(input)
    await put(user, input, value)
  }

  it('[CRITICAL] صورةٌ واحدة = تصميمٌ واحد «1» بالكمية الموحّدة', async () => {
    const user = userEvent.setup()
    renderNew()
    await basics(user)
    await setBulkQuantity(user, '3')
    await user.upload(bulkInput(), [file('a.png')])
    await waitFor(() => expect(rows()).toHaveLength(1))
    await waitFor(() => expect(imageOf(0)).toContain('/uploads/product/2026/11/a.png'))
    expect(nameOf(0)).toHaveValue('1')
    expect(stockOf(0)).toHaveValue('3')

    fireEvent.click(screen.getByText('إضافة المنتج'))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(createProduct).mock.calls[0]![0]
    expect(payload).toMatchObject({ variantKind: 'design', price: 20000 })
    expect(payload).not.toHaveProperty('stock')
    expect(payload.variants).toEqual([
      { colorName: '1', colorHex: null, imageUrl: '/uploads/product/2026/11/a.png', stock: 3, isActive: true },
    ])
  })

  it('[CRITICAL] خمس عشرة صورة = خمسة عشر تصميماً مرقّماً بترتيب الاختيار، الكمية لكلٍّ، والمجموع ظاهر', async () => {
    const user = userEvent.setup()
    renderNew()
    await basics(user)
    await setBulkQuantity(user, '2')
    const files = Array.from({ length: 15 }, (_, i) => file(`d${i + 1}.png`))
    await user.upload(bulkInput(), files)
    await waitFor(() => expect(rows()).toHaveLength(15))
    await waitFor(() => expect(screen.queryByText(/قيد الرفع/)).not.toBeInTheDocument())
    expect(screen.getByTestId('variants-count')).toHaveTextContent('التصاميم: 15/20')
    expect(screen.getByTestId('variants-total-stock')).toHaveTextContent('إجمالي المخزون: 30')

    fireEvent.click(screen.getByText('إضافة المنتج'))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
    const variants = vi.mocked(createProduct).mock.calls[0]![0].variants!
    expect(variants.map((v) => v.colorName)).toEqual(Array.from({ length: 15 }, (_, i) => String(i + 1)))
    expect(variants.map((v) => v.imageUrl)).toEqual(files.map((f) => `/uploads/product/2026/11/${f.name}`))
    expect(variants.every((v) => v.stock === 2 && !('price' in v))).toBe(true)
  })

  it('الترتيب والاسم والاستبدال والحذف قبل الحفظ تُحفظ كما هي', async () => {
    const user = userEvent.setup()
    renderNew()
    await basics(user)
    await user.upload(bulkInput(), [file('a.png'), file('b.png'), file('c.png')])
    await waitFor(() => expect(imageOf(2)).toContain('/uploads/product/2026/11/c.png'))

    // نقل «3» إلى الأمام مرّتين، وإعادة تسمية «1»، واستبدال صورة «2»، وحذف «2».
    fireEvent.click(row(2).getByLabelText('نقل التصميم 3 للأمام'))
    fireEvent.click(row(1).getByLabelText('نقل التصميم 2 للأمام'))
    expect(rows().map((_, i) => (nameOf(i) as HTMLInputElement).value)).toEqual(['3', '1', '2'])
    const renamed = nameOf(1)
    await user.clear(renamed)
    await put(user, renamed, 'سوكونا')
    await user.upload(rows()[2]!.querySelector('input[type="file"]') as HTMLInputElement, file('b2.png'))
    await waitFor(() => expect(imageOf(2)).toContain('/uploads/product/2026/11/b2.png'))
    fireEvent.click(row(2).getByLabelText('حذف التصميم 3'))
    fireEvent.click(await screen.findByText('حذف', { selector: 'button span' }))
    await waitFor(() => expect(rows()).toHaveLength(2))

    fireEvent.click(screen.getByText('إضافة المنتج'))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
    expect(vi.mocked(createProduct).mock.calls[0]![0].variants!.map((v) => [v.colorName, v.imageUrl])).toEqual([
      ['3', '/uploads/product/2026/11/c.png'],
      ['سوكونا', '/uploads/product/2026/11/a.png'],
    ])
  })

  it('[CRITICAL] السعر الخاص لتصميمٍ واحد يُرسَل له وحده، و«استعادة» تعيده موروثاً', async () => {
    const user = userEvent.setup()
    renderNew()
    await basics(user)
    await user.upload(bulkInput(), [file('a.png'), file('b.png'), file('c.png')])
    await waitFor(() => expect(imageOf(2)).toContain('/uploads/product/2026/11/c.png'))
    expect(row(0).getByTestId('price-inherited')).toHaveTextContent('موروث')

    await put(user, priceOf(2), '25000')
    await waitFor(() => expect(row(2).getByTestId('price-custom')).toHaveTextContent('سعر خاص'))
    await put(user, priceOf(0), '30000')
    fireEvent.click(row(0).getByLabelText('استعادة سعر المنتج لـالتصميم 1'))
    await waitFor(() => expect(row(0).getByTestId('price-inherited')).toBeInTheDocument())

    fireEvent.click(screen.getByText('إضافة المنتج'))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
    const variants = vi.mocked(createProduct).mock.calls[0]![0].variants!
    expect(variants.map((v) => v.price)).toEqual([undefined, undefined, 25000])
  })

  it('رفعٌ فاشل يُبقي التصميم ويمنع الحفظ؛ «إعادة المحاولة» ترفعه', async () => {
    let fail = true
    vi.mocked(uploadImage).mockImplementation(async (f: File) => {
      if (f.name === 'bad.png' && fail) throw new Error('انقطع الاتصال')
      return `/uploads/product/2026/11/${f.name}`
    })
    const user = userEvent.setup()
    renderNew()
    await basics(user)
    await user.upload(bulkInput(), [file('ok.png'), file('bad.png')])
    expect(await row(1).findByText('انقطع الاتصال')).toBeInTheDocument()
    fireEvent.click(screen.getByText('إضافة المنتج'))
    expect((await screen.findAllByText('صورة التصميم مطلوبة')).length).toBeGreaterThan(0)
    expect(createProduct).not.toHaveBeenCalled()

    fail = false
    fireEvent.click(row(1).getByText('إعادة المحاولة'))
    await waitFor(() => expect(imageOf(1)).toContain('/uploads/product/2026/11/bad.png'))
    fireEvent.click(screen.getByText('إضافة المنتج'))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
  })

  it('رفعٌ لم ينتهِ يمنع الحفظ برسالة «انتظر»', async () => {
    let finish: (url: string) => void = () => {}
    vi.mocked(uploadImage).mockImplementation(() => new Promise<string>((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    renderNew()
    await basics(user)
    await user.upload(bulkInput(), [file('slow.png')])
    await waitFor(() => expect(rows()).toHaveLength(1))
    fireEvent.click(screen.getByText('إضافة المنتج'))
    expect((await screen.findAllByText('انتظر اكتمال رفع الصورة')).length).toBeGreaterThan(0)
    expect(createProduct).not.toHaveBeenCalled()
    await act(async () => finish('/uploads/product/2026/11/slow.png'))
    await waitFor(() => expect(imageOf(0)).toContain('/uploads/product/2026/11/slow.png'))
  })
})

const designDraft: ProductFormDraft = {
  nameAr: 'حقيبة',
  descriptionAr: 'وصف',
  price: 20000,
  pairPrice: null,
  variantKind: 'design',
  stock: 6,
  categoryId: 'c1',
  subcategoryId: null,
  images: [],
  options: [],
  variants: [
    { id: 'd1', colorName: '1', colorHex: null, imageUrl: '/uploads/product/1.png', stock: 2, isActive: true, priceOverride: null },
    { id: 'd2', colorName: '2', colorHex: null, imageUrl: '/uploads/product/2.png', stock: 1, isActive: true, priceOverride: 25000 },
    { id: 'd3', colorName: '3', colorHex: null, imageUrl: '/uploads/product/3.png', stock: 3, isActive: true, priceOverride: null },
  ],
  isActive: true,
  isOffer: false,
  isSelected: false,
  rating: null,
  reviewCount: 0,
  previousPrice: null,
  hasDeliveryPromo: false,
  deliveryPromoAmount: 0,
  franchiseIds: [],
  restockAt: null,
}

describe('إدارة تصاميم منتجٍ قائم', () => {
  const renderEdit = () => shell('/products/p1/edit', <ProductEditPage />, '/products/:id/edit')
  const lastPayload = () => vi.mocked(updateProduct).mock.calls.at(-1)![1]
  const save = () => fireEvent.click(screen.getByText('حفظ التعديلات'))

  beforeEach(() => {
    vi.mocked(getProductForEdit).mockResolvedValue({ draft: structuredClone(designDraft), optionsLoaded: true })
  })

  it('يعرض العدد والمجموع والسعر الموروث والخاص', async () => {
    renderEdit()
    await screen.findByText('حفظ التعديلات')
    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(screen.getByTestId('variants-count')).toHaveTextContent('التصاميم: 3/20')
    expect(screen.getByTestId('variants-total-stock')).toHaveTextContent('إجمالي المخزون: 6')
    expect(row(0).getByTestId('price-inherited')).toHaveTextContent('موروث')
    expect(row(1).getByTestId('price-custom')).toBeInTheDocument()
    expect(priceOf(1)).toHaveValue('25000')
  })

  it('[CRITICAL] تحديث المخزون بالجملة بتأكيد: كل التصاميم تأخذ الكمية، ولكلٍّ `expectedStock`', async () => {
    const user = userEvent.setup()
    renderEdit()
    await screen.findByText('حفظ التعديلات')
    await waitFor(() => expect(rows()).toHaveLength(3))
    await put(user, screen.getByLabelText('كمية جديدة للتطبيق بالجملة'), '5')
    fireEvent.click(screen.getByText('تطبيق على الكل'))
    // لا شيء يتغيّر قبل التأكيد.
    expect(stockOf(0)).toHaveValue('2')
    expect(await screen.findByText(/سيُستبدل مخزون 3 من التصاميم بالقيمة 5/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('تطبيق', { selector: 'button span' }))
    await waitFor(() => expect(stockOf(2)).toHaveValue('5'))
    expect(screen.getByTestId('variants-total-stock')).toHaveTextContent('إجمالي المخزون: 15')

    save()
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload().variants!.map((v) => [v.id, v.stock, v.expectedStock, v.price])).toEqual([
      ['d1', 5, 2, null],
      ['d2', 5, 1, 25000],
      ['d3', 5, 3, null],
    ])
  })

  it('التحديث بالجملة على المحدد وحده — والتعديل الفردي لا يُمسّ بغيره', async () => {
    const user = userEvent.setup()
    renderEdit()
    await screen.findByText('حفظ التعديلات')
    await waitFor(() => expect(rows()).toHaveLength(3))
    fireEvent.click(row(2).getByLabelText('تحديد التصميم 3'))
    await put(user, screen.getByLabelText('كمية جديدة للتطبيق بالجملة'), '9')
    fireEvent.click(screen.getByText('تطبيق على المحدد (1)'))
    fireEvent.click(await screen.findByText('تطبيق', { selector: 'button span' }))
    await waitFor(() => expect(stockOf(2)).toHaveValue('9'))
    expect(stockOf(0)).toHaveValue('2')
    expect(stockOf(1)).toHaveValue('1')
  })

  it('[CRITICAL] إعادة التسمية تحفظ الهويّة، وإضافة صورٍ لمنتجٍ قائم تكمل الترقيم', async () => {
    const user = userEvent.setup()
    renderEdit()
    await screen.findByText('حفظ التعديلات')
    await waitFor(() => expect(rows()).toHaveLength(3))
    const first = nameOf(0)
    await user.clear(first)
    await put(user, first, 'غوكو')
    await user.upload(bulkInput(), [file('n1.png'), file('n2.png')])
    await waitFor(() => expect(rows()).toHaveLength(5))
    await waitFor(() => expect(imageOf(4)).toContain('/uploads/product/2026/11/n2.png'))
    expect(rows().map((_, i) => (nameOf(i) as HTMLInputElement).value)).toEqual(['غوكو', '2', '3', '4', '5'])

    save()
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    const sent = lastPayload().variants!
    expect(sent[0]).toMatchObject({ id: 'd1', colorName: 'غوكو' })
    expect(sent.slice(3).map((v) => [v.id, v.colorName])).toEqual([[undefined, '4'], [undefined, '5']])
  })

  it('مسح السعر الخاص يُرسل `price: null` — يعود موروثاً', async () => {
    renderEdit()
    await screen.findByText('حفظ التعديلات')
    await waitFor(() => expect(rows()).toHaveLength(3))
    fireEvent.click(row(1).getByLabelText('استعادة سعر المنتج لـالتصميم 2'))
    await waitFor(() => expect(row(1).getByTestId('price-inherited')).toBeInTheDocument())
    save()
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload().variants![1]).toMatchObject({ id: 'd2', price: null })
  })
})
