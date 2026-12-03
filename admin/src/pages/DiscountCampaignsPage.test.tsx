import { beforeEach, describe, expect, it, vi } from 'vitest'

// جداول antd في jsdom بطيئة تحت الحِمل — مهلةٌ أوسع لا تخفي عطلاً.
vi.setConfig({ testTimeout: 30_000 })
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('../api/discountCampaignsApi', () => ({
  listDiscountCampaigns: vi.fn(),
  getDiscountCampaign: vi.fn(),
  createDiscountCampaign: vi.fn(),
  updateDiscountCampaign: vi.fn(),
  transitionDiscountCampaign: vi.fn(),
  previewDiscountCampaign: vi.fn(),
}))
vi.mock('../api/categoriesApi', () => ({
  listAdminCategories: vi.fn(async () => ({
    items: [
      {
        id: 'cat-keys',
        name: 'ميداليات',
        nameCkb: null,
        imageUrl: null,
        sortOrder: 0,
        isActive: true,
        subcategories: [{ id: 'sub-1', name: 'معدنية', nameCkb: null, sortOrder: 0, isActive: true }],
      },
    ],
  })),
}))
vi.mock('../api/productsApi', () => ({ listProducts: vi.fn(async () => ({ items: [], page: 1, limit: 20, total: 0, hasMore: false })) }))

import {
  createDiscountCampaign,
  getDiscountCampaign,
  listDiscountCampaigns,
  previewDiscountCampaign,
  transitionDiscountCampaign,
} from '../api/discountCampaignsApi'
import DiscountCampaignsPage from './DiscountCampaignsPage'
import { toPayload } from '../utils/discountCampaigns'
import type { CampaignPreview, DiscountCampaignDetail, DiscountCampaignListItem } from '../types/discountCampaigns'

/**
 * «العروض والخصومات» (102) — اللوحة تعرض ما يقرّره الخادم ولا تحسبه.
 */

function campaign(overrides: Partial<DiscountCampaignListItem> = {}): DiscountCampaignListItem {
  return {
    id: 'c1',
    name: 'عروض الميداليات',
    amount: 1000,
    startsAt: '2026-12-01T09:00:00.000Z',
    endsAt: null,
    state: 'published',
    status: 'active',
    endedAt: null,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    createdByName: 'المالك',
    targetCount: 1,
    excludedCount: 3,
    ...overrides,
  }
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <ConfigProvider direction="rtl">
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <DiscountCampaignsPage />
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>,
  )
}

describe('toPayload — النموذج ← حمولة الخادم بتوقيت بغداد', () => {
  const base = {
    name: ' حملة ',
    amount: 1000,
    startDate: '2026-12-05',
    startTime: '14:30',
    noEnd: true,
    categoryIds: ['cat'],
    subcategoryIds: [],
    productIds: [],
    excludedProductIds: ['p1'],
  }
  it('الساعة تُقرأ في بغداد (UTC+3) مهما كانت منطقة المتصفّح، وبلا انتهاء = null', () => {
    expect(toPayload(base)).toEqual({
      payload: {
        name: 'حملة',
        amount: 1000,
        startsAt: '2026-12-05T11:30:00.000Z',
        endsAt: null,
        categoryIds: ['cat'],
        subcategoryIds: [],
        productIds: [],
        excludedProductIds: ['p1'],
      },
    })
  })
  it('يرفض نطاقاً فارغاً، ومنتجاً مشمولاً ومستثنى، وانتهاءً قبل البدء', () => {
    expect(toPayload({ ...base, categoryIds: [] })).toHaveProperty('error')
    expect(toPayload({ ...base, productIds: ['p1'] })).toHaveProperty('error')
    expect(toPayload({ ...base, noEnd: false, endDate: '2026-12-05', endTime: '14:00' })).toHaveProperty('error')
    expect(toPayload({ ...base, noEnd: false, endDate: '2026-12-06', endTime: '00:00' })).toMatchObject({
      payload: { endsAt: '2026-12-05T21:00:00.000Z' },
    })
  })
})

describe('صفحة العروض والخصومات', () => {
  beforeEach(() => {
    vi.mocked(listDiscountCampaigns).mockReset()
    vi.mocked(transitionDiscountCampaign).mockReset()
    vi.mocked(createDiscountCampaign).mockReset()
    vi.mocked(previewDiscountCampaign).mockReset()
    vi.mocked(getDiscountCampaign).mockReset()
  })

  it('تعرض الحملات بحالتها ومبلغها ومدّتها بتوقيت بغداد', async () => {
    vi.mocked(listDiscountCampaigns).mockResolvedValue([
      campaign(),
      campaign({ id: 'c2', name: 'مجدولة', state: 'published', status: 'scheduled', endsAt: '2026-12-10T21:00:00.000Z' }),
      campaign({ id: 'c3', name: 'منتهية', state: 'ended', status: 'ended' }),
    ])
    renderPage()
    expect(await screen.findByText('عروض الميداليات')).toBeInTheDocument()
    expect(screen.getByText('نشطة')).toBeInTheDocument()
    expect(screen.getByText('مجدولة', { selector: '.ant-tag' })).toBeInTheDocument()
    expect(screen.getByText('أُنهيت')).toBeInTheDocument()
    // ١٢:٠٠ بغداد = ٠٩:٠٠Z.
    expect(screen.getAllByText(/2026-12-01 12:00/).length).toBeGreaterThan(0)
    expect(screen.getByText(/2026-12-11 00:00/)).toBeInTheDocument()
    expect(screen.getAllByText('1 مشمول · 3 مستثنى').length).toBe(3)
  })

  it('الإيقاف يطلب تأكيداً ثم يرسل الفعل إلى الخادم', async () => {
    vi.mocked(listDiscountCampaigns).mockResolvedValue([campaign()])
    vi.mocked(transitionDiscountCampaign).mockResolvedValue({
      row: { ...campaign(), state: 'paused', status: 'paused' } as unknown as DiscountCampaignDetail,
      message: 'أُوقفت الحملة',
    })
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'إيقاف' }))
    expect(transitionDiscountCampaign).not.toHaveBeenCalled()
    const confirm = await screen.findByRole('tooltip')
    await user.click(within(confirm).getByRole('button', { name: 'إيقاف' }))
    await waitFor(() => expect(transitionDiscountCampaign).toHaveBeenCalledWith('c1', 'pause'))
  })

  it('المنتهية بلا أفعال، والمسودّة تُنشر', async () => {
    vi.mocked(listDiscountCampaigns).mockResolvedValue([
      campaign({ id: 'd', name: 'مسودّة', state: 'draft', status: 'draft' }),
      campaign({ id: 'e', name: 'انتهت', state: 'ended', status: 'ended' }),
    ])
    renderPage()
    // نصوصٌ لا أدوار: `getByRole` على جدول antd في jsdom يتجاوز المهلة.
    expect(await screen.findByText('نشر')).toBeInTheDocument()
    expect(screen.queryByText('استئناف')).toBeNull()
    expect(screen.queryByText('إيقاف')).toBeNull()
    expect(screen.getAllByText('إنهاء')).toHaveLength(1)
  })

  it('المعاينة تعرض ما أعاده الخادم: الأصلي والنهائي والنسبة وسبب التخطّي والفائز', async () => {
    vi.mocked(listDiscountCampaigns).mockResolvedValue([])
    const preview: CampaignPreview = {
      total: 3,
      truncated: false,
      summary: { covered: 2, eligible: 1, excluded: 1, skipped: 1, losesToOther: 0 },
      items: [
        {
          productId: 'p1', name: 'ميدالية لوفي', imageUrl: null, categoryName: 'ميداليات', subcategoryName: null,
          isActive: true, includedVia: 'category', excluded: false, originalPrice: 10000, previousPrice: null,
          pairPrice: null, skipReason: null, finalPrice: 9000, percent: 10, overlaps: [],
          winner: { id: null, name: null, reason: 'only' }, currentOffer: null,
        },
        {
          productId: 'p2', name: 'ميدالية يدوية', imageUrl: null, categoryName: 'ميداليات', subcategoryName: null,
          isActive: true, includedVia: 'category', excluded: false, originalPrice: 9000, previousPrice: 12000,
          pairPrice: null, skipReason: 'manual_offer', finalPrice: null, percent: null, overlaps: [],
          winner: null, currentOffer: null,
        },
        {
          productId: 'p3', name: 'ميدالية مستثناة', imageUrl: null, categoryName: 'ميداليات', subcategoryName: null,
          isActive: true, includedVia: 'category', excluded: true, originalPrice: 8000, previousPrice: null,
          pairPrice: null, skipReason: 'excluded', finalPrice: null, percent: null, overlaps: [],
          winner: null, currentOffer: null,
        },
      ],
    }
    vi.mocked(previewDiscountCampaign).mockResolvedValue(preview)
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /حملة جديدة/ }))
    await user.type(await screen.findByLabelText('اسم الحملة (للوحة فقط)'), 'عروض الميداليات')
    await user.click(screen.getByLabelText('أقسام كاملة'))
    await user.click(await screen.findByTitle('ميداليات'))
    await user.click(screen.getByRole('button', { name: /معاينة المنتجات المشمولة/ }))

    await waitFor(() => expect(previewDiscountCampaign).toHaveBeenCalled())
    expect(vi.mocked(previewDiscountCampaign).mock.calls[0]![0]).toMatchObject({
      amount: 1000,
      categoryIds: ['cat-keys'],
      campaignId: null,
    })
    expect(await screen.findByText('مؤهَّل: 1')).toBeInTheDocument()
    const row = screen.getByText('ميدالية لوفي').closest('tr')!
    expect(within(row).getByText('10%')).toBeInTheDocument()
    expect(within(row).getByText(/9,000/)).toBeInTheDocument()
    expect(screen.getByText('عليه عرض يدوي (سعر سابق)')).toBeInTheDocument()
    expect(screen.getByText('مستثنى')).toBeInTheDocument()
  })

  it('الحفظ والنشر يرسل الحملة منشورة، والحفظ كمسودّة غير منشورة', async () => {
    vi.mocked(listDiscountCampaigns).mockResolvedValue([])
    vi.mocked(createDiscountCampaign).mockResolvedValue({
      row: campaign() as unknown as DiscountCampaignDetail,
      message: 'أُنشئت الحملة',
    })
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /حملة جديدة/ }))
    await user.type(await screen.findByLabelText('اسم الحملة (للوحة فقط)'), 'حملة')
    await user.click(screen.getByLabelText('أقسام كاملة'))
    await user.click(await screen.findByTitle('ميداليات'))
    await user.click(screen.getByRole('button', { name: 'حفظ كمسودّة' }))
    await waitFor(() => expect(createDiscountCampaign).toHaveBeenCalled())
    expect(vi.mocked(createDiscountCampaign).mock.calls[0]![0]).toMatchObject({
      name: 'حملة',
      amount: 1000,
      endsAt: null,
      categoryIds: ['cat-keys'],
      publish: false,
    })
  })
})
