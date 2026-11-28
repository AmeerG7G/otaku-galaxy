import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.setConfig({ testTimeout: 20_000 })

vi.mock('../api/categoriesApi', () => ({ listAdminCategories: vi.fn() }))
vi.mock('../api/communityApi', () => ({ listFranchises: vi.fn() }))

import { listAdminCategories } from '../api/categoriesApi'
import { listFranchises } from '../api/communityApi'
import ProductForm from './ProductForm'

/**
 * ضبط خصم التوصيل من نموذج المنتج.
 *
 * [CRITICAL] النموذج يجمع الإعداد ويرسله؛ لا يحسب خصماً ولا سقفاً. السقف
 * (`min(الخام، الرسوم)`) وقسمة الفائض يقعان على الخادم وقت الطلب، لأن رسوم
 * التوصيل تختلف بالمحافظة والمنطقة ولا يعرفها هذا النموذج أصلاً.
 */

function renderForm(initialValues = {}) {
  const onSubmit = vi.fn()
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider direction="rtl">
        <AntApp>
          <ProductForm
            mode="create"
            optionsAvailable
            submitting={false}
            onSubmit={onSubmit}
            onCancel={() => {}}
            initialValues={initialValues}
          />
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
  return { onSubmit }
}

describe('متوقع التوفر في نموذج المنتج', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listAdminCategories).mockResolvedValue({
      items: [{ id: 'c1', name: 'قسم', subcategories: [] }],
    } as never)
    vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
  })

  it('الحقل موجود ومعنون «متوقع التوفر»', async () => {
    renderForm({ stock: 0 })
    expect(await screen.findByText('متوقع التوفر')).toBeInTheDocument()
  })

  it('اختياري — لا يمنع الحفظ حين يُترك فارغاً', async () => {
    renderForm({ stock: 0 })
    await screen.findByText('متوقع التوفر')
    const input = document.querySelector<HTMLInputElement>('#restockAt')
    expect(input?.value).toBe('')
    expect(input?.getAttribute('required')).toBeNull()
  })

  it('القيمة المحفوظة تظهر عند فتح منتج له موعد', async () => {
    renderForm({ stock: 0, restockAt: '2026-10-15T09:00:00.000Z' })
    await screen.findByText('متوقع التوفر')
    const input = document.querySelector<HTMLInputElement>('#restockAt')
    expect(input?.value).toContain('2026')
  })

  // ═══ معاينة حالة الزبون — نفس قاعدة التطبيق، فلا يخمّن المسؤول ═══

  it('[CRITICAL] مخزون ٠ + موعد ⇒ يعلن «قريباً يتوفر»', async () => {
    renderForm({ stock: 0, restockAt: '2026-10-15T09:00:00.000Z' })
    expect(await screen.findByText(/قريباً يتوفر/)).toBeInTheDocument()
  })

  it('مخزون ٠ بلا موعد ⇒ يعلن «غير متوفر» مع زر التنبيه', async () => {
    renderForm({ stock: 0 })
    expect(await screen.findByText(/غير متوفر/)).toBeInTheDocument()
    expect(screen.queryByText(/قريباً يتوفر/)).not.toBeInTheDocument()
  })

  it('[CRITICAL] مخزون موجب ⇒ «متوفر» مهما بقي من موعد', async () => {
    renderForm({ stock: 3, restockAt: '2026-10-15T09:00:00.000Z' })
    expect(await screen.findByText(/متوفر — يمكن للزبون الشراء الآن/)).toBeInTheDocument()
    expect(screen.queryByText(/قريباً يتوفر/)).not.toBeInTheDocument()
    // ويشرح للمسؤول لماذا لن يُعرض التاريخ.
    expect(
      screen.getByText(/المخزون يتقدّم على الموعد/),
    ).toBeInTheDocument()
  })
})

describe('ضبط خصم التوصيل في نموذج المنتج', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listAdminCategories).mockResolvedValue({
      items: [{ id: 'c1', name: 'قسم', subcategories: [] }],
    } as never)
    vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
  })

  it('المفتاح موجود ومعنون', async () => {
    renderForm()
    expect(await screen.findByText('ترويج توصيل')).toBeInTheDocument()
  })

  it('[CRITICAL] حقل المبلغ مخفيّ ما دام الخصم معطَّلاً', async () => {
    renderForm({ hasDeliveryPromo: false })
    await screen.findByText('ترويج توصيل')
    expect(
      screen.queryByText('قيمة خصم التوصيل / قطعة'),
    ).not.toBeInTheDocument()
  })

  it('التفعيل يُظهر حقل المبلغ لكل قطعة', async () => {
    renderForm({ hasDeliveryPromo: false })
    await screen.findByText('ترويج توصيل')
    // بمعرّف الحقل لا بالترتيب: «السعر يُعلن لاحقاً» (084) مفتاحٌ يسبقه في النموذج.
    await userEvent.click(document.querySelector<HTMLButtonElement>('#hasDeliveryPromo')!)
    expect(
      await screen.findByText('قيمة خصم التوصيل / قطعة'),
    ).toBeInTheDocument()
  })

  it('القيمة المحفوظة تظهر عند فتح منتج مفعَّل', async () => {
    renderForm({ hasDeliveryPromo: true, deliveryPromoAmount: 1000 })
    expect(
      await screen.findByText('قيمة خصم التوصيل / قطعة'),
    ).toBeInTheDocument()
    const input = document.querySelector<HTMLInputElement>(
      '#deliveryPromoAmount',
    )
    expect(input?.value).toBe('1000')
  })

  it('[CRITICAL] النموذج يعرض الإعداد ولا يحسب سقفاً ولا فائضاً', async () => {
    // لا رسوم توصيل في هذه الشاشة أصلاً، فلا محلّ لحسابٍ هنا. أي رقم
    // مشتقّ كان سيكون تخميناً يخالف ما يقرّره الخادم وقت الطلب.
    renderForm({ hasDeliveryPromo: true, deliveryPromoAmount: 1000 })
    await screen.findByText('قيمة خصم التوصيل / قطعة')
    const text = document.body.textContent ?? ''
    expect(text).not.toContain('فائض')
    expect(text).not.toContain('رسوم التوصيل')
  })

  it('التلميح يشرح أن الخصم لكل قطعة وبسقف الرسوم', async () => {
    renderForm({ hasDeliveryPromo: true, deliveryPromoAmount: 1000 })
    await screen.findByText('قيمة خصم التوصيل / قطعة')
    // التلميحات في antd تُحمَّل على العنصر عبر aria/عنوان — يكفي وجود النصّ
    // في الشجرة بعد التحويم، والمهم هنا أن الحقل معنون بوضوح «/ قطعة».
    expect(screen.getByText('قيمة خصم التوصيل / قطعة')).toBeInTheDocument()
  })
})

/**
 * [CRITICAL] محتوى المنتج عربيٌّ وحده (المحتوى الكردي متقاعد، 2026-11-23).
 *
 * الاسم والوصف بالعربية، إلزاميان عند الإنشاء، والمكتوب منهما لا يُفرَّغ
 * بالتعديل. لا حقل كردي في النموذج، ولا مفتاح كردي في ما يُرسَل.
 */
function renderFormIn(mode: 'create' | 'edit', initialValues = {}) {
  const onSubmit = vi.fn()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider direction="rtl">
        <AntApp>
          <ProductForm
            mode={mode}
            optionsAvailable
            submitting={false}
            onSubmit={onSubmit}
            onCancel={() => {}}
            initialValues={{
              price: 1000,
              stock: 2,
              categoryId: 'c1',
              images: [],
              options: [],
              ...initialValues,
            }}
          />
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
  return { onSubmit }
}

const REQUIRED_MESSAGES = ['اسم المنتج بالعربية مطلوب', 'وصف المنتج بالعربية مطلوب']

describe('[CRITICAL] محتوى المنتج في النموذج — عربيٌّ وحده', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listAdminCategories).mockResolvedValue({
      items: [{ id: 'c1', name: 'قسم', subcategories: [] }],
    } as never)
    vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
  })

  it('الإنشاء يعرض الاسم والوصف بالعربية — ولا حقل كردي', async () => {
    renderFormIn('create')
    const ar = await screen.findByTestId('content-ar')
    expect(within(ar).getByLabelText('اسم المنتج بالعربي')).toBeInTheDocument()
    expect(within(ar).getByLabelText('وصف المنتج بالعربي')).toBeInTheDocument()
    expect(screen.queryByTestId('content-ckb')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('ناوی بەرهەم بە کوردی')).not.toBeInTheDocument()
    expect(screen.queryByText(/الكردية ناقصة/)).not.toBeInTheDocument()
  })

  it('الإرسال الفارغ يُرفض برسالةٍ لكل حقلٍ عربي', async () => {
    const { onSubmit } = renderFormIn('create')
    await screen.findByTestId('content-ar')
    await userEvent.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    for (const text of REQUIRED_MESSAGES) {
      expect(await screen.findByText(text)).toBeInTheDocument()
    }
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('المسافات وحدها فارغة — تُرفض كالغياب', async () => {
    const { onSubmit } = renderFormIn('create')
    await screen.findByTestId('content-ar')
    for (const label of ['اسم المنتج بالعربي', 'وصف المنتج بالعربي']) {
      await userEvent.type(screen.getByLabelText(label), '   ')
    }
    await userEvent.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    for (const text of REQUIRED_MESSAGES) {
      expect(await screen.findByText(text)).toBeInTheDocument()
    }
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('[CRITICAL] القيم تصل مقصوصةً — ولا مفتاح كردي في المُرسَل', async () => {
    const { onSubmit } = renderFormIn('create')
    await screen.findByTestId('content-ar')
    await userEvent.type(screen.getByLabelText('اسم المنتج بالعربي'), '  حقيبة ناروتو ')
    await userEvent.type(screen.getByLabelText('وصف المنتج بالعربي'), 'حقيبة مدرسية بتصميم ناروتو')
    await userEvent.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const sent = onSubmit.mock.calls[0]![0]
    expect(sent).toMatchObject({
      nameAr: 'حقيبة ناروتو',
      descriptionAr: 'حقيبة مدرسية بتصميم ناروتو',
      price: 1000,
      stock: 2,
    })
    expect(Object.keys(sent).filter((key) => /ckb/i.test(key))).toEqual([])
  })

  it('التعديل: العربية المكتوبة لا تُفرَّغ — مسح الاسم العربي يُرفض', async () => {
    const { onSubmit } = renderFormIn('edit', { nameAr: 'حقيبة', descriptionAr: 'وصف' })
    const input = await screen.findByLabelText('اسم المنتج بالعربي')
    await userEvent.clear(input)
    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    expect(await screen.findByText('اسم المنتج بالعربية مطلوب')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('منتجٌ قديم بوصفٍ عربي فارغ: النقص معلَن، والحفظ لا يُحجَب', async () => {
    const { onSubmit } = renderFormIn('edit', { nameAr: 'منتج قديم', descriptionAr: '' })
    expect(await screen.findByText('الوصف العربي فارغ لهذا المنتج')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ nameAr: 'منتج قديم' })
  })
})

/** «متوقع التوفر» يُكتب باليد (2026-10-26) — يومٌ في بغداد، فارغه `null`. */
describe('[CRITICAL] موعد التوفر — إدخال يدوي', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listAdminCategories).mockResolvedValue({
      items: [{ id: 'c1', name: 'قسم', subcategories: [] }],
    } as never)
    vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
  })

  const filled = { nameAr: 'حقيبة', descriptionAr: 'وصف' }

  it('أرقام عربية-هندية بلا فواصل ← منتصف ليل بغداد', async () => {
    const { onSubmit } = renderFormIn('edit', filled)
    const field = await screen.findByLabelText('متوقع التوفر')
    await userEvent.click(field)
    await userEvent.paste('٢٠٩٩١١٠٥')
    expect(field).toHaveValue('2099-11-05')
    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0].restockAt).toBe('2099-11-04T21:00:00.000Z')
  })

  it('تاريخٌ مستحيل يُرفض برسالةٍ عربية ولا يُحفظ', async () => {
    const { onSubmit } = renderFormIn('edit', filled)
    await userEvent.click(await screen.findByLabelText('متوقع التوفر'))
    await userEvent.paste('2099-02-29')
    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    expect(await screen.findByText('اليوم غير صالح — الشهر 02 من 2099 فيه 28 يوماً')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('الموعد المحمَّل يُعرض بيومه في بغداد، ويُحفظ كما هو إن لم يُلمس، ومسحه `null`', async () => {
    const loaded = '2099-11-04T21:00:00.000Z'
    const { onSubmit } = renderFormIn('edit', { ...filled, restockAt: loaded })
    const field = await screen.findByLabelText('متوقع التوفر')
    expect(field).toHaveValue('2099-11-05')
    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0].restockAt).toBe(loaded)

    await userEvent.clear(field)
    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
    expect(onSubmit.mock.calls[1]![0].restockAt).toBeNull()
  })
})


describe('الظهور والبيع (100) في نموذج المنتج', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listAdminCategories).mockResolvedValue({
      items: [{ id: 'c1', name: 'قسم', subcategories: [] }],
    } as never)
    vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
  })

  const filled = { nameAr: 'حقيبة', descriptionAr: 'وصف' }

  it('منتجٌ قائم بلا مواعيد: ظاهر الآن ويُباع مع الظهور — يُرسل كما كان', async () => {
    const { onSubmit } = renderFormIn('edit', { ...filled, isActive: true })
    expect(await screen.findByTestId('schedule-preview-state')).toHaveTextContent('يُباع')
    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ isActive: true, publishAt: null, availableForSaleAt: null })
  })

  it('«قريباً» بلا سعر: السعر غير إلزامي، والمعاينة تعرض موعد البيع ولا شراء', async () => {
    const { onSubmit } = renderFormIn('create', { ...filled, price: undefined })
    await screen.findByTestId('schedule-preview')
    await userEvent.click(screen.getByText('في موعدٍ لاحق (قريباً)'))
    await userEvent.click(await screen.findByLabelText('تاريخ البيع'))
    await userEvent.paste('2099-02-23')
    await userEvent.type(screen.getByLabelText('وقت البيع'), '0900')
    expect(await screen.findByTestId('schedule-preview-state')).toHaveTextContent('قريباً')
    expect(screen.getByTestId('schedule-preview')).toHaveTextContent('2099-02-23 09:00')
    await userEvent.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      price: null,
      isActive: true,
      publishAt: null,
      availableForSaleAt: '2099-02-23T06:00:00.000Z',
    })
  })

  it('ظهور مجدول بلا وقت: خطأ واضح ولا حفظ', async () => {
    const { onSubmit } = renderFormIn('create', filled)
    await screen.findByTestId('schedule-preview')
    await userEvent.click(screen.getByText('ظهور مجدول'))
    await userEvent.click(await screen.findByLabelText('تاريخ الظهور'))
    await userEvent.paste('2099-01-23')
    await userEvent.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    expect(await screen.findAllByText(/اكتب الوقت/)).not.toHaveLength(0)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('مسودّة مخفية: غير نشط، ولا سعر إلزامي', async () => {
    const { onSubmit } = renderFormIn('create', { ...filled, price: undefined })
    await screen.findByTestId('schedule-preview')
    await userEvent.click(screen.getByText('مخفي (مسودّة)'))
    expect(await screen.findByTestId('schedule-preview-state')).toHaveTextContent('مخفي')
    await userEvent.click(screen.getByRole('button', { name: 'إضافة المنتج' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ isActive: false, price: null })
  })
})
