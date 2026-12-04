import { beforeEach, describe, expect, it, vi } from 'vitest'

// مهلة أوسع لجداول antd في jsdom — انظر `OffersPage.test.tsx`.
vi.setConfig({ testTimeout: 20_000 })
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '../queryClient'

vi.mock('../api/bannersApi', () => ({
  listAdminBanners: vi.fn(),
  createBanner: vi.fn(),
  updateBanner: vi.fn(),
  deleteBanner: vi.fn(),
}))
vi.mock('../api/categoriesApi', () => ({ listAdminCategories: vi.fn() }))
vi.mock('../api/productsApi', () => ({ listProducts: vi.fn() }))
vi.mock('../api/uploadsApi', () => ({ uploadImage: vi.fn() }))

import { listAdminBanners, updateBanner } from '../api/bannersApi'
import { listAdminCategories } from '../api/categoriesApi'
import { listProducts } from '../api/productsApi'
import BannersPage from './BannersPage'
import type { AdminBanner, BannerArtPlacement } from '../types/banners'
import { artBoxFor, cardWidthFor, PREVIEW_CARD_HEIGHT } from '../components/heroArtGeometry'

/**
 * محرّر موضع صورة اللوحة الكبيرة وحجمها (هجرة ١٠١) — من صفحة البنرات.
 *
 * الحفظ يرسل `artPlacement` وحده (لا يمسّ النصّ ولا الوجهة)، و«إعادة
 * الافتراضي» ترسل `null`، وإعادة الفتح تعرض ما حفظه الخادم.
 */
function banner(overrides: Partial<AdminBanner> = {}): AdminBanner {
  return {
    id: 'hero-1',
    imageUrl: '/uploads/banner/hero.png',
    title: 'بطل تجريبي',
    subtitle: '',
    titleAr: 'بطل تجريبي',
    subtitleAr: null,
    placement: 'hero',
    destinationType: 'none',
    destinationValue: null,
    sortOrder: 0,
    isActive: true,
    artPlacement: null,
    ...overrides,
  }
}

function renderPage() {
  return render(
    <QueryClientProvider client={createQueryClient({ retry: false })}>
      <ConfigProvider direction="rtl" theme={{ token: { motion: false } }}>
        <AntApp>
          <MemoryRouter>
            <BannersPage />
          </MemoryRouter>
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
}

type User = ReturnType<typeof userEvent.setup>

// jsdom بلا `PointerEvent`: بدونه يصل حدث السحب بلا إحداثيات. بديلٌ محلّي
// لهذا الملف وحده — يحمل `clientX/Y` من `MouseEvent` و`pointerId`.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 0
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent
}

async function openArtEditor(user: User) {
  await user.click(await screen.findByText('موضع الصورة', { selector: 'button span' }))
  return (await screen.findByText('موضع صورة اللوحة الكبيرة وحجمها')).closest(
    '.ant-modal',
  ) as HTMLElement
}

function lastPayload() {
  return vi.mocked(updateBanner).mock.calls.at(-1)!
}

let saved: BannerArtPlacement | null = null

beforeEach(() => {
  vi.clearAllMocks()
  saved = null
  // الخادم يعيد ما حُفظ آخر مرة — إعادة الفتح تقرأ منه.
  vi.mocked(listAdminBanners).mockImplementation(async () => ({
    items: [
      banner({ artPlacement: saved }),
      banner({ id: 'promo-1', placement: 'promo', titleAr: 'ترويج', title: 'ترويج' }),
    ],
  }))
  vi.mocked(listAdminCategories).mockResolvedValue({ items: [] } as never)
  vi.mocked(listProducts).mockResolvedValue({ items: [] } as never)
  vi.mocked(updateBanner).mockImplementation(async (_id, payload) => {
    if ('artPlacement' in payload) saved = payload.artPlacement ?? null
    return { row: banner({ artPlacement: saved }), message: 'حُدّث البنر' }
  })
})

describe('محرّر موضع صورة اللوحة الكبيرة', () => {
  it('الزرّ للوحة الكبيرة وحدها — الشريط الترويجي لا يطبّق الموضع', async () => {
    renderPage()
    await screen.findByText('ترويج')
    expect(screen.getAllByText('موضع الصورة', { selector: 'button span' })).toHaveLength(1)
  })

  it('يفتح على الموضع الافتراضي: الحفظ معطّل بلا تغيير', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openArtEditor(user)
    expect(within(dialog).getByText(/الموضع الافتراضي/)).toBeInTheDocument()
    expect(within(dialog).getByText('حفظ', { selector: 'button span' }).closest('button')).toBeDisabled()
    expect(within(dialog).getByTestId('hero-art-image')).toHaveAttribute('src', expect.stringContaining('/uploads/banner/hero.png'))
  })

  it('[CRITICAL] الحجم بالأرقام ثم الحفظ يرسل `artPlacement` وحده', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openArtEditor(user)
    const scale = within(dialog).getByLabelText('الحجم بالأرقام')
    await user.clear(scale)
    await user.type(scale, '1.4')
    fireEvent.blur(scale)
    expect(within(dialog).getByTestId('hero-art-scale')).toHaveTextContent('×1.40')
    await user.click(within(dialog).getByText('حفظ', { selector: 'button span' }))

    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    const [id, payload] = lastPayload()
    expect(id).toBe('hero-1')
    expect(Object.keys(payload)).toEqual(['artPlacement'])
    expect(payload.artPlacement!.scale).toBe(1.4)
    expect(payload.artPlacement!.x).toBe(0)
  })

  it('السحب يحرّك الصورة داخل الحدود، والأسهم تضبطها بدقّة', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openArtEditor(user)
    const image = within(dialog).getByTestId('hero-art-image')
    // بحجم ×١ تملأ الصورة المربّعة عرض الإطار عند ٤١٢ فلا مجال أفقي؛ تصغيرها
    // يفتح المساحة الحرّة التي يتحرّك فيها `x`.
    const scale = within(dialog).getByLabelText('الحجم بالأرقام')
    await user.clear(scale)
    await user.type(scale, '0.6')
    fireEvent.blur(scale)

    // سحبٌ بعيدٌ جداً نحو اليمين والأعلى: يُقصر على حدّ النصّ والأعلى.
    fireEvent.pointerDown(image, { clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(image, { clientX: 5000, clientY: -5000, pointerId: 1 })
    fireEvent.pointerUp(image, { clientX: 5000, clientY: -5000, pointerId: 1 })
    expect(within(dialog).getByTestId('hero-art-x')).toHaveTextContent('100٪')
    expect(within(dialog).getByTestId('hero-art-y')).toHaveTextContent('0٪')

    // الصورة باقيةٌ داخل الإطار أفقياً — لا تدخل تحت النصّ.
    const box = artBoxFor(cardWidthFor(412), PREVIEW_CARD_HEIGHT)
    const left = parseFloat(image.style.left)
    const width = parseFloat(image.style.width)
    expect(left + width).toBeLessThanOrEqual(box.left + box.width + 1e-6)

    image.focus()
    fireEvent.keyDown(image, { key: 'ArrowLeft' })
    fireEvent.keyDown(image, { key: 'ArrowDown', shiftKey: true })
    expect(within(dialog).getByTestId('hero-art-x')).toHaveTextContent('99٪')
    expect(within(dialog).getByTestId('hero-art-y')).toHaveTextContent('10٪')

    await user.click(within(dialog).getByText('حفظ', { selector: 'button span' }))
    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    expect(lastPayload()[1]).toEqual({ artPlacement: { x: 0.99, y: 0.1, scale: 0.6 } })
  })

  it('[CRITICAL] إعادة الفتح تحمّل المحفوظ، و«إعادة الافتراضي» ترسل null', async () => {
    saved = { x: 0.25, y: 0.6, scale: 1.35 }
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openArtEditor(user)
    expect(within(dialog).getByTestId('hero-art-x')).toHaveTextContent('25٪')
    expect(within(dialog).getByTestId('hero-art-y')).toHaveTextContent('60٪')
    expect(within(dialog).getByTestId('hero-art-scale')).toHaveTextContent('×1.35')
    expect(within(dialog).getByLabelText('الحجم بالأرقام')).toHaveValue('1.35')

    await user.click(within(dialog).getByText('إعادة الافتراضي', { selector: 'button span' }))
    expect(within(dialog).getByText(/الموضع الافتراضي/)).toBeInTheDocument()
    await user.click(within(dialog).getByText('حفظ', { selector: 'button span' }))
    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    expect(lastPayload()[1]).toEqual({ artPlacement: null })
  })

  it('شريط الحجم: كل خطوة ٠٫٠١، ويُحفظ ما ضُبط به', async () => {
    saved = { x: 0.5, y: 0.5, scale: 1 }
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openArtEditor(user)
    const handle = within(dialog).getByRole('slider', { name: 'حجم الصورة' })
    handle.focus()
    // RTL: السهم الأيسر يزيد قيمة شريط antd.
    fireEvent.keyDown(handle, { key: 'ArrowLeft', keyCode: 37 })
    fireEvent.keyDown(handle, { key: 'ArrowLeft', keyCode: 37 })
    expect(within(dialog).getByTestId('hero-art-scale')).toHaveTextContent('×1.02')
    expect(within(dialog).getByLabelText('الحجم بالأرقام')).toHaveValue('1.02')
    // الموضع لا يتحرّك مع الحجم.
    expect(within(dialog).getByTestId('hero-art-x')).toHaveTextContent('50٪')

    await user.click(within(dialog).getByText('حفظ', { selector: 'button span' }))
    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    expect(lastPayload()[1]).toEqual({ artPlacement: { x: 0.5, y: 0.5, scale: 1.02 } })
  })

  it('لا اختيار جهاز (STEP 93): المعاينة بعرض الهاتف المرجعي، وتضيق مع مساحتها', async () => {
    saved = { x: 0.5, y: 0.5, scale: 1 }
    const user = userEvent.setup({ delay: null })
    renderPage()
    let dialog = await openArtEditor(user)
    expect(within(dialog).queryByText(/هاتف|عرضي/)).toBeNull()
    // jsdom لا يقيس (عرض ٠) ← العرض المرجعي (هاتف ٤١٢).
    expect(within(dialog).getByTestId('hero-art-card').style.width).toBe(`${cardWidthFor(412)}px`)
    await user.click(within(dialog).getByText('إلغاء', { selector: 'button span' }))
    await waitFor(() => expect(screen.queryByTestId('hero-art-card')).toBeNull())

    // حاويةٌ بعرض ٢٨٠ (هاتفٌ ضيّق): البطاقة تأخذ عرضها فلا تمرير أفقي.
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 280, height: 0, top: 0, left: 0, right: 280, bottom: 0, x: 0, y: 0, toJSON: () => ({}) })
    try {
      dialog = await openArtEditor(user)
      await waitFor(() => expect(within(dialog).getByTestId('hero-art-card').style.width).toBe('280px'))
      expect(within(dialog).getByTestId('hero-art-x')).toHaveTextContent('50٪')
      expect(within(dialog).getByTestId('hero-art-scale')).toHaveTextContent('×1.00')
    } finally {
      spy.mockRestore()
    }
  })
})
