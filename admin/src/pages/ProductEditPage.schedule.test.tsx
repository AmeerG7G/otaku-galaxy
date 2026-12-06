import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.setConfig({ testTimeout: 30_000 })

vi.mock('../api/productsApi', () => ({
  getProductForEdit: vi.fn(),
  updateProduct: vi.fn(),
  listProductScheduleAlerts: vi.fn(),
  productPublication: vi.fn(),
}))
vi.mock('../api/categoriesApi', () => ({ listAdminCategories: vi.fn() }))
vi.mock('../api/communityApi', () => ({ listFranchises: vi.fn() }))

import { getProductForEdit, listProductScheduleAlerts, productPublication, updateProduct } from '../api/productsApi'
import { listAdminCategories } from '../api/categoriesApi'
import { listFranchises } from '../api/communityApi'
import ProductEditPage from './ProductEditPage'

/**
 * صفحة التعديل والجدولة (100): المرحلة الحالية، التنبيهات، والإجراءات الفورية
 * (نشر الآن / إخفاء / فتح البيع) — كلٌّ عبر مساره الضيّق، والنموذج يُبنى بعدها
 * من جديد بقيم الخادم.
 */
const base = {
  nameAr: 'مجسم قادم',
  descriptionAr: 'وصف',
  price: null,
  stock: 4,
  categoryId: 'c1',
  subcategoryId: null,
  images: [],
  options: [],
  variants: [],
  isActive: true,
  isOffer: false,
  isSelected: false,
  rating: null,
  reviewCount: 0,
  previousPrice: null,
  pairPrice: null,
  hasDeliveryPromo: false,
  deliveryPromoAmount: 0,
  franchiseIds: [],
  publishAt: '2099-01-23T07:00:00.000Z',
  availableForSaleAt: '2099-02-23T06:00:00.000Z',
  lifecycle: 'scheduled' as const,
  saleBlockers: ['NO_PRICE' as const],
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider direction="rtl">
        <AntApp>
          <MemoryRouter initialEntries={['/products/p1/edit']}>
            <Routes>
              <Route path="/products/:id/edit" element={<ProductEditPage />} />
              <Route path="/products" element={<div>قائمة المنتجات</div>} />
            </Routes>
          </MemoryRouter>
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
}

describe('ProductEditPage — الظهور والبيع (100)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listAdminCategories).mockResolvedValue({
      items: [{ id: 'c1', name: 'قسم', imageUrl: null, sortOrder: 0, isActive: true, subcategories: [] }],
    } as never)
    vi.mocked(listFranchises).mockResolvedValue({ items: [] } as never)
    vi.mocked(listProductScheduleAlerts).mockResolvedValue([])
  })

  it('يعرض المرحلة والموعدين بتوقيت بغداد، ويحفظ الموعدين كما هما إن لم يُلمسا', async () => {
    vi.mocked(getProductForEdit).mockResolvedValue({ draft: base, optionsLoaded: true } as never)
    vi.mocked(updateProduct).mockResolvedValue({ product: {} as never, message: 'حُدّث المنتج' })
    renderPage()
    expect(await screen.findByTestId('product-lifecycle')).toHaveTextContent('مجدول للظهور')
    expect(screen.getByLabelText('تاريخ الظهور')).toHaveValue('2099-01-23')
    expect(screen.getByLabelText('وقت الظهور')).toHaveValue('10:00')
    expect(screen.getByLabelText('تاريخ البيع')).toHaveValue('2099-02-23')
    expect(screen.getByLabelText('وقت البيع')).toHaveValue('09:00')
    // سعرٌ ناقص قبل موعد البيع: تنبيهٌ مسبق.
    expect(screen.getByTestId('schedule-blockers')).toHaveTextContent('لا سعر للمنتج')

    await userEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }))
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1))
    expect(vi.mocked(updateProduct).mock.calls[0]![1]).toMatchObject({
      isActive: true,
      price: null,
      publishAt: base.publishAt,
      availableForSaleAt: base.availableForSaleAt,
    })
  })

  it('«انشر الآن» يمرّ بمساره الضيّق، ثم يُبنى النموذج بقيم الخادم', async () => {
    vi.mocked(getProductForEdit)
      .mockResolvedValueOnce({ draft: base, optionsLoaded: true } as never)
      .mockResolvedValue({
        draft: { ...base, publishAt: '2026-11-23T12:00:00.000Z', lifecycle: 'coming_soon' },
        optionsLoaded: true,
      } as never)
    vi.mocked(productPublication).mockResolvedValue({ product: {} as never, message: 'نُشر المنتج' })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'انشر الآن' }))
    await waitFor(() => expect(productPublication).toHaveBeenCalledWith('p1', 'publish_now'))
    await waitFor(() => expect(screen.getByTestId('product-lifecycle')).toHaveTextContent('قريباً'))
    expect(updateProduct).not.toHaveBeenCalled()
  })

  it('تنبيه «تعذّر فتح البيع» يظهر بأسبابه في صفحة المنتج', async () => {
    vi.mocked(getProductForEdit).mockResolvedValue({
      draft: { ...base, publishAt: null, availableForSaleAt: '2026-01-01T06:00:00.000Z', lifecycle: 'sale_blocked' },
      optionsLoaded: true,
    } as never)
    vi.mocked(listProductScheduleAlerts).mockResolvedValue([
      {
        id: '1', productId: 'p1', productName: 'مجسم قادم', kind: 'sale', scheduledFor: '2026-01-01T06:00:00.000Z',
        status: 'blocked', reasons: ['NO_PRICE'], reasonTexts: ['لا سعر للمنتج'], error: null, attempts: 1,
        processedAt: '2026-01-01T06:00:30.000Z',
      },
    ])
    renderPage()
    expect(await screen.findByText('حلّ موعد البيع (2026-01-01 09:00) ولم يُفتح البيع')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'افتح البيع الآن' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'انشر الآن' })).not.toBeInTheDocument()
  })
})
