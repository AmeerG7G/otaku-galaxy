import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.setConfig({ testTimeout: 40_000 })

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
import { ApiError } from '../api/client'
import ProductNewPage from './ProductNewPage'
import ProductEditPage from './ProductEditPage'
import type { ProductFormDraft } from '../types/products'

/**
 * ألوان المنتج في اللوحة (STEP 74، العقد §5).
 *
 * [CRITICAL] لكل لونٍ صورته ومخزونه؛ المنتج الملوَّن لا يُرسَل مخزونه
 * (`STOCK_PER_VARIANT`)، والتعديل يرسل الألوان فقط إن تغيّرت — كاملةً مع
 * `id` و`expectedStock` لكل لونٍ قائم.
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pick = (name = 'c.png') => new File([PNG], name, { type: 'image/png' })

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

const rows = () => screen.getAllByTestId('variant-row')
const row = (index: number) => within(rows()[index]!)
const fileInputOf = (index: number) =>
  rows()[index]!.querySelector('input[type="file"]') as HTMLInputElement
/** حقول البطاقة بأسمائها: «اسم اللون 1»، «مخزون التصميم 2»… مهما كان النوع. */
const nameOf = (index: number) => row(index).getByLabelText(new RegExp(`^اسم \\S+ ${index + 1}$`))
const stockOf = (index: number) => row(index).getByLabelText(new RegExp(`^مخزون \\S+ ${index + 1}$`))
/** الصورة المعروضة في البطاقة — لا حقلَ رابطٍ يُقرأ (الرفع من الجهاز هو الطريقة الوحيدة). */
const imageOf = (index: number) => rows()[index]!.querySelector('img')?.getAttribute('src') ?? ''
const addManually = () => screen.getByTestId('variants-add-manual')
async function removeRow(user: ReturnType<typeof userEvent.setup>, index: number) {
  await user.click(row(index).getByRole('button', { name: /^حذف \S+ \d+$/ }))
  await user.click(await screen.findByRole('button', { name: 'حذف' }))
}
const moveForward = (index: number) => row(index).getByRole('button', { name: /^نقل \S+ \d+ للأمام$/ })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listAdminCategories).mockResolvedValue({
    items: [{ id: 'c1', name: 'قسم', imageUrl: null, sortOrder: 0, isActive: true, subcategories: [] }],
  } as never)
  vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
  vi.mocked(createProduct).mockResolvedValue({ product: {} as never, message: 'أُضيف المنتج' })
  vi.mocked(updateProduct).mockResolvedValue({ product: {} as never, message: 'تم' })
})

/** لصقٌ بدل الكتابة حرفاً حرفاً — الكتابة تحت حمل المجموعة كاملة تتجاوز المهلة. */
async function put(user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) {
  await user.click(input)
  await user.paste(text)
}

/** صورة البطاقة تأتي من الرفع فقط: يرفع ملفاً يعيد الخادمُ له المرجع المعطى. */
async function uploadInto(user: ReturnType<typeof userEvent.setup>, index: number, ref: string) {
  vi.mocked(uploadImage).mockResolvedValueOnce(ref)
  await user.upload(fileInputOf(index), pick())
  await waitFor(() => expect(imageOf(index)).toContain(ref))
}

async function fillColor(
  user: ReturnType<typeof userEvent.setup>,
  index: number,
  { name, hex, image, stock }: { name: string; hex?: string; image?: string; stock: string },
) {
  const nameInput = nameOf(index)
  await user.clear(nameInput)
  await put(user, nameInput, name)
  if (hex) await put(user, row(index).getByLabelText(`رمز اللون ${index + 1}`), hex)
  if (image) await uploadInto(user, index, image)
  const stockInput = stockOf(index)
  await user.clear(stockInput)
  await put(user, stockInput, stock)
}

describe('ProductNewPage — إنشاء منتجٍ بألوان', () => {
  const renderNew = () => shell('/products/new?categoryId=c1', <ProductNewPage />, '/products/new')

  async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
    await put(user, await screen.findByLabelText('اسم المنتج بالعربي'), 'تيشيرت ناروتو')
    await put(user, screen.getByLabelText('وصف المنتج بالعربي'), 'قطن')
    await put(user, screen.getByLabelText('السعر'), '15000')
  }

  /** الإنشاء يبدأ «تصميماً» (2026-11-23) — اختبارات الألوان تختار «لون». */
  async function chooseKind(user: ReturnType<typeof userEvent.setup>, title: 'لون' | 'تصميم' | 'مقاس') {
    await user.click(screen.getByLabelText('ماذا تمثّل هذه الخيارات للزبون؟'))
    await user.click(await screen.findByTitle(title))
  }

  it('[CRITICAL] يرسل الألوان بترتيبها ولا يرسل `stock` — والمخزون الكلّي مجموع الألوان', async () => {
    vi.mocked(uploadImage).mockResolvedValue('/uploads/product/2026/10/blue.png')
    const user = userEvent.setup()
    renderNew()
    await fillBasics(user)
    await chooseKind(user, 'لون')
    await user.click(addManually())
    await user.click(addManually())
    expect(rows()).toHaveLength(2)
    // حقل مخزون المنتج يختفي ويظهر المجموع للقراءة.
    expect(screen.queryByLabelText('المخزون')).not.toBeVisible()

    await fillColor(user, 0, { name: 'أحمر', hex: '#ff0000', image: '/uploads/product/2026/10/red.png', stock: '3' })
    await fillColor(user, 1, { name: 'أزرق', stock: '4' })
    await user.upload(fileInputOf(1), pick())
    await waitFor(() => expect(imageOf(1)).toContain('/uploads/product/2026/10/blue.png'))
    expect(uploadImage).toHaveBeenCalledWith(expect.any(File), 'product')
    expect(screen.getByLabelText('المخزون الكلّي')).toHaveValue('7')

    await user.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(createProduct).mock.calls[0]![0]
    expect(payload).not.toHaveProperty('stock')
    expect(payload.variants).toEqual([
      { colorName: 'أحمر', colorHex: '#FF0000', imageUrl: '/uploads/product/2026/10/red.png', stock: 3, isActive: true },
      { colorName: 'أزرق', colorHex: null, imageUrl: '/uploads/product/2026/10/blue.png', stock: 4, isActive: true },
    ])
  })

  it('نوع الخيارات (090): الإنشاء يبدأ «تصميماً» ويسمّي البطاقة، و«لون» يغيّرها', async () => {
    const user = userEvent.setup()
    renderNew()
    await fillBasics(user)
    expect(within(screen.getByTestId('variants-card')).getByText('التصميمات')).toBeTruthy()
    await chooseKind(user, 'لون')
    await waitFor(() => expect(within(screen.getByTestId('variants-card')).getByText('الألوان')).toBeTruthy())
    await chooseKind(user, 'تصميم')
    await waitFor(() =>
      expect(within(screen.getByTestId('variants-card')).getByText('التصميمات')).toBeTruthy(),
    )

    await user.click(addManually())
    await fillColor(user, 0, { name: 'سوكونا', image: '/uploads/product/2026/10/sukuna.png', stock: '2' })
    await user.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
    expect(vi.mocked(createProduct).mock.calls[0]![0]).toMatchObject({ variantKind: 'design' })
  })

  it('منتجٌ بلا ألوان يرسل `stock` كما كان ولا يرسل `variants`', async () => {
    const user = userEvent.setup()
    renderNew()
    await fillBasics(user)
    await user.type(screen.getByLabelText('المخزون'), '5')
    await user.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(createProduct).mock.calls[0]![0]
    expect(payload).toMatchObject({ stock: 5, variantKind: 'design' })
    expect(payload).not.toHaveProperty('variants')
  })

  it('التحقّق في النموذج: اسمٌ مكرّر، رمزٌ غير صالح، صورةٌ ناقصة — لا يُرسَل شيء', async () => {
    const user = userEvent.setup()
    renderNew()
    await fillBasics(user)
    await chooseKind(user, 'لون')
    await user.click(addManually())
    await user.click(addManually())
    await fillColor(user, 0, { name: 'أحمر', hex: 'red', image: '/uploads/product/a.png', stock: '1' })
    await fillColor(user, 1, { name: ' أحمر ', stock: '1' })
    await user.click(screen.getByRole('button', { name: 'إضافة المنتج' }))

    const visible = (text: string) =>
      screen.queryAllByText(text).filter((el) => !el.closest('.ant-form-show-help-item-leave'))
    await waitFor(() => expect(visible('اسمٌ مكرّر في هذا المنتج').length).toBeGreaterThan(0))
    expect(visible('رمز اللون بالصيغة ‎#RRGGBB‎ (مثال: ‎#FF0000‎)').length).toBeGreaterThan(0)
    expect(visible('صورة اللون مطلوبة').length).toBeGreaterThan(0)
    expect(createProduct).not.toHaveBeenCalled()
  })

  it('اسم التصميم مطلوب', async () => {
    const user = userEvent.setup()
    renderNew()
    await fillBasics(user)
    await user.click(addManually())
    // الرفع من الجهاز هو الطريقة الوحيدة لصورة البطاقة: لا حقلَ رابطٍ يدوي.
    expect(row(0).queryByLabelText(/^رابط صورة/)).toBeNull()
    expect(row(0).queryByPlaceholderText(/رابط/)).toBeNull()
    await uploadInto(user, 0, '/uploads/product/a.png')
    await user.type(stockOf(0), '1')
    await user.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    expect((await screen.findAllByText('اسم التصميم مطلوب')).length).toBeGreaterThan(0)
    expect(createProduct).not.toHaveBeenCalled()
  })

  it('PRODUCT_HAS_OPEN_ORDERS / رموز الألوان تظهر شرحاً ثابتاً فوق زرّ الحفظ', async () => {
    vi.mocked(createProduct).mockRejectedValue(
      new ApiError('اسم اللون مكرّر', 400, 'DUPLICATE_VARIANT_COLOR'),
    )
    const user = userEvent.setup()
    renderNew()
    await fillBasics(user)
    await user.click(addManually())
    await fillColor(user, 0, { name: 'أحمر', image: '/uploads/product/a.png', stock: '1' })
    await user.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    const alert = await screen.findByTestId('product-submit-error')
    expect(alert).toHaveTextContent('اسمٌ مكرّر')
  })
})

const variantDraft: ProductFormDraft = {
  nameAr: 'تيشيرت',
  descriptionAr: 'قطن',
  price: 15000,
  pairPrice: null,
  stock: 7,
  categoryId: 'c1',
  subcategoryId: null,
  images: [],
  options: [],
  variants: [
    { id: 'v-red', colorName: 'أحمر', colorHex: '#FF0000', imageUrl: '/uploads/product/red.png', stock: 3, isActive: true, priceOverride: null },
    { id: 'v-blue', colorName: 'أزرق', colorHex: null, imageUrl: '/uploads/product/blue.png', stock: 4, isActive: true, priceOverride: null },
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

describe('ProductEditPage — تعديل الألوان', () => {
  const renderEdit = () => shell('/products/p1/edit', <ProductEditPage />, '/products/:id/edit')
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
  const lastPayload = () => vi.mocked(updateProduct).mock.calls.at(-1)![1]

  beforeEach(() => {
    vi.mocked(getProductForEdit).mockResolvedValue({ draft: structuredClone(variantDraft), optionsLoaded: true })
  })

  it('يعرض الألوان بمخزونها الحالي، ومخزون المنتج مجموعها للقراءة فقط', async () => {
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    expect(rows()).toHaveLength(2)
    expect(row(0).getByText('الكمية (الحالي 3)')).toBeInTheDocument()
    expect(row(1).getByText('الكمية (الحالي 4)')).toBeInTheDocument()
    expect(nameOf(0)).toHaveValue('أحمر')
    expect(screen.getByLabelText('المخزون الكلّي')).toHaveValue('7')
  })

  it('معاينة المعرض: الصور العامة ثم صور الألوان، والمكرّرة تُذكر ولا تُحذف', async () => {
    vi.mocked(getProductForEdit).mockResolvedValue({
      draft: { ...structuredClone(variantDraft), images: ['/uploads/product/front.png', '/uploads/product/blue.png'] },
      optionsLoaded: true,
    })
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    const preview = within(screen.getByTestId('gallery-preview'))
    const items = preview.getAllByTestId('gallery-preview-item')
    expect(items.map((item) => item.textContent)).toEqual(['1صورة عامة', '2صورة عامة', '3اللون: أحمر'])
    expect(preview.getByTestId('gallery-preview-duplicate')).toHaveTextContent('الصورة العامة 2 هي نفسها صورة اللون «أزرق»')
    // الشرح يطابق الترتيب الحالي في المتجر والتطبيق معاً (STEP 80) — لا «ما زال».
    expect(preview.getByText(/ترتيب المعرض في المتجر الإلكتروني وتطبيق الجوّال: الصور العامة بترتيبها/)).toBeInTheDocument()
    expect(preview.queryByText(/صور الألوان أولاً/)).not.toBeInTheDocument()
  })

  it('[CRITICAL] الحفظ يحفظ الصور العامة كما هي — المكرّرة لا تُحذف تلقائياً، والألوان لا تُرسَل', async () => {
    vi.mocked(getProductForEdit).mockResolvedValue({
      draft: { ...structuredClone(variantDraft), images: ['/uploads/product/front.png', '/uploads/product/blue.png'] },
      optionsLoaded: true,
    })
    const user = userEvent.setup()
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    await save(user)
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload().images).toEqual(['/uploads/product/front.png', '/uploads/product/blue.png'])
    expect(lastPayload()).not.toHaveProperty('variants')
  })

  it('معاينة المعرض تتبع الألوان: إيقاف لونٍ يخرج صورته، وإعادة الترتيب ترتّبها', async () => {
    const user = userEvent.setup()
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    const preview = () => within(screen.getByTestId('gallery-preview'))
    await user.click(moveForward(1))
    expect(preview().getAllByTestId('gallery-preview-item').map((item) => item.textContent)).toEqual(['1اللون: أزرق', '2اللون: أحمر'])
    await user.click(row(1).getByRole('switch'))
    expect(preview().getAllByTestId('gallery-preview-item').map((item) => item.textContent)).toEqual(['1اللون: أزرق'])
    expect(preview().getByTestId('gallery-preview-inactive')).toHaveTextContent('(1)')
  })

  it('[CRITICAL] حفظٌ لا يمسّ الألوان لا يرسل `variants` ولا `stock`', async () => {
    const user = userEvent.setup()
    renderEdit()
    const name = await screen.findByLabelText('اسم المنتج بالعربي')
    await user.clear(name)
    await put(user, name, 'تيشيرت جديد')
    await save(user)
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload()).not.toHaveProperty('variants')
    expect(lastPayload()).not.toHaveProperty('stock')
    expect(lastPayload()).toMatchObject({ nameAr: 'تيشيرت جديد' })
  })

  it('[CRITICAL] تعديل لونٍ واحد يرسل القائمة كاملة — الآخر كما هو، ولكلٍّ `id` و`expectedStock`', async () => {
    const user = userEvent.setup()
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    const blueStock = stockOf(1)
    await user.clear(blueStock)
    await user.type(blueStock, '9')
    expect(screen.getByLabelText('المخزون الكلّي')).toHaveValue('12')
    await save(user)

    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload()).not.toHaveProperty('stock')
    expect(lastPayload().variants).toEqual([
      { id: 'v-red', colorName: 'أحمر', colorHex: '#FF0000', imageUrl: '/uploads/product/red.png', stock: 3, expectedStock: 3, isActive: true, price: null },
      { id: 'v-blue', colorName: 'أزرق', colorHex: null, imageUrl: '/uploads/product/blue.png', stock: 9, expectedStock: 4, isActive: true, price: null },
    ])
  })

  it('إعادة الترتيب وحذف لونٍ وإضافة لون: الترتيب الظاهر هو المرسَل، والجديد بلا `id`', async () => {
    const user = userEvent.setup()
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    await user.click(moveForward(1))
    expect(nameOf(0)).toHaveValue('أزرق')
    await removeRow(user, 1)
    await user.click(addManually())
    await fillColor(user, 1, { name: 'أخضر', image: '/uploads/product/green.png', stock: '2' })
    await save(user)

    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload().variants).toEqual([
      expect.objectContaining({ id: 'v-blue', colorName: 'أزرق', expectedStock: 4 }),
      { colorName: 'أخضر', colorHex: null, imageUrl: '/uploads/product/green.png', stock: 2, isActive: true, price: null },
    ])
  })

  it('[CRITICAL] رفع صورة لونٍ يصل ذلك اللون وحده — حتى لو نُقل أثناء الرفع', async () => {
    const pending: Array<(url: string) => void> = []
    vi.mocked(uploadImage).mockImplementation(
      () => new Promise<string>((resolve) => pending.push(resolve)),
    )
    const user = userEvent.setup()
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })

    // رفعان متزامنان: الأزرق أولاً ثم الأحمر، والأزرق يُنقل للأعلى أثناءهما.
    await user.upload(fileInputOf(1), pick('blue.png'))
    await user.upload(fileInputOf(0), pick('red.png'))
    expect(pending).toHaveLength(2)
    await user.click(moveForward(1))
    // ينتهي الأحمر قبل الأزرق.
    await act(async () => pending[1]!('/uploads/product/red-new.png'))
    await act(async () => pending[0]!('/uploads/product/blue-new.png'))

    await waitFor(() => expect(imageOf(0)).toContain('/uploads/product/blue-new.png'))
    expect(nameOf(0)).toHaveValue('أزرق')
    expect(nameOf(1)).toHaveValue('أحمر')
    expect(imageOf(1)).toContain('/uploads/product/red-new.png')

    await save(user)
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload().variants!.map((v) => [v.id, v.imageUrl])).toEqual([
      ['v-blue', '/uploads/product/blue-new.png'],
      ['v-red', '/uploads/product/red-new.png'],
    ])
  })

  it('رفعٌ ينتهي بعد حذف لونه لا يكتب صورته على لونٍ آخر', async () => {
    let finish: (url: string) => void = () => {}
    vi.mocked(uploadImage).mockImplementation(() => new Promise<string>((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    await user.upload(fileInputOf(0), pick())
    await removeRow(user, 0)
    await act(async () => finish('/uploads/product/orphan.png'))
    expect(rows()).toHaveLength(1)
    expect(imageOf(0)).toContain('/uploads/product/blue.png')
  })

  it('[CRITICAL] STOCK_CHANGED: شرحٌ ثابت، والمخزون الحالي للّون في الحقل والأساس', async () => {
    const user = userEvent.setup()
    vi.mocked(updateProduct).mockRejectedValueOnce(
      new ApiError('المخزون تغيّر منذ فتح الصفحة', 409, 'STOCK_CHANGED'),
    )
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    // قُبل طلبٌ على الأحمر في تبويبٍ آخر: ٣ ← ١.
    vi.mocked(getProductForEdit).mockResolvedValue({
      draft: {
        ...structuredClone(variantDraft),
        stock: 5,
        variants: variantDraft.variants.map((v) => (v.id === 'v-red' ? { ...v, stock: 1 } : { ...v })),
      },
      optionsLoaded: true,
    })
    const redName = nameOf(0)
    await user.clear(redName)
    await put(user, redName, 'أحمر غامق')
    await save(user)

    expect(await screen.findByTestId('product-submit-error')).toHaveTextContent('تغيّر مخزون خيارٍ أو أكثر')
    await waitFor(() => expect(stockOf(0)).toHaveValue('1'))
    expect(row(0).getByText('الكمية (الحالي 1)')).toBeInTheDocument()

    await save(user)
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(2))
    expect(lastPayload().variants![0]).toMatchObject({ id: 'v-red', colorName: 'أحمر غامق', stock: 1, expectedStock: 1 })
  })

  it('السقف ٢٠ لوناً: زرّا الإضافة يتعطّلان والعدّ ظاهر', async () => {
    vi.mocked(getProductForEdit).mockResolvedValue({
      draft: {
        ...structuredClone(variantDraft),
        variants: Array.from({ length: 20 }, (_, i) => ({
          ...variantDraft.variants[0]!,
          id: `v${i}`,
          colorName: `لون ${i}`,
        })),
      },
      optionsLoaded: true,
    })
    renderEdit()
    // استعلامات الدور على عشرين بطاقة بطيئةٌ في jsdom — المعرّفات تكفي هنا.
    expect(await screen.findByTestId('variants-count')).toHaveTextContent('الألوان: 20/20')
    expect(screen.getByTestId('variants-add-manual')).toBeDisabled()
    expect(screen.getByTestId('variants-upload')).toBeDisabled()
  })

  it('إزالة كل الألوان: لا يُرسَل `stock`، ويُرسَل `variants: []`', async () => {
    const user = userEvent.setup()
    renderEdit()
    await screen.findByRole('button', { name: 'حفظ التعديلات' })
    await removeRow(user, 1)
    await removeRow(user, 0)
    expect(screen.getByLabelText('المخزون')).toBeDisabled()
    await save(user)
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload().variants).toEqual([])
    expect(lastPayload()).not.toHaveProperty('stock')
  })

  it('منتجٌ بلا ألوان تُضاف له ألوان: لا `stock`، والألوان بلا `id`', async () => {
    vi.mocked(getProductForEdit).mockResolvedValue({
      draft: { ...structuredClone(variantDraft), variants: [], stock: 5 },
      optionsLoaded: true,
    })
    const user = userEvent.setup()
    renderEdit()
    const stock = await screen.findByLabelText('المخزون')
    await user.clear(stock)
    await user.type(stock, '8')
    await user.click(addManually())
    await fillColor(user, 0, { name: 'أسود', image: '/uploads/product/black.png', stock: '2' })
    await save(user)
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(lastPayload()).not.toHaveProperty('stock')
    expect(lastPayload()).not.toHaveProperty('expectedStock')
    expect(lastPayload().variants).toEqual([
      { colorName: 'أسود', colorHex: null, imageUrl: '/uploads/product/black.png', stock: 2, isActive: true, price: null },
    ])
  })
})
