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
import { ApiError } from '../api/client'
import BannersPage from './BannersPage'
import type { AdminBanner, BannerLayout } from '../types/banners'
import {
  BANNER_CANVAS,
  defaultLayout,
  elementRect,
  layoutViolation,
  paintOrder,
} from '../components/bannerLayout/geometry'

/**
 * محرّر التصميم الحرّ (STEP 93، هجرة 105) من صفحة البنرات — للّوحة الكبيرة
 * والشريط الترويجي.
 *
 * - يفتح بلا اختيار جهاز، على الشكل القائم تقريباً.
 * - الحفظ يرسل `layout` وحده، صالحاً دائماً.
 * - قرار المالك (2026-12-03، المراجعة الثانية): تحكّمٌ إبداعيٌّ كامل — النصّ
 *   يُسحب فوق الشخصية أو خلفها بلا إيقاف، والطبقات تحدّد ما يظهر في المقدّمة.
 *   الحصر في حدود البطاقة وحده باقٍ.
 * - الطبقات والإخفاء والتراجع، وإعادة الفتح تعرض المحفوظ، والإزالة ترسل null.
 */

/** صورة الاختبار ٤٠٠×٤٨٠ — يقرؤها المحرّر في المتصفح. */
const ASPECT = 400 / 480

// jsdom لا يحمّل الصور: بديلٌ يحمّل كل صورةٍ بأبعاد ٤٠٠×٤٨٠.
class LoadedImage {
  naturalWidth = 400
  naturalHeight = 480
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(_value: string) {
    setTimeout(() => this.onload?.(), 0)
  }
}
window.Image = LoadedImage as unknown as typeof Image

const overlaps = (a: { left: number; top: number; width: number; height: number }, b: typeof a) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

function banner(overrides: Partial<AdminBanner> = {}): AdminBanner {
  return {
    id: 'hero-1',
    imageUrl: '/uploads/banner/hero.png',
    title: 'بطل تجريبي',
    subtitle: 'عرض',
    titleAr: 'بطل تجريبي',
    subtitleAr: 'عرض',
    placement: 'hero',
    destinationType: 'none',
    destinationValue: null,
    sortOrder: 0,
    isActive: true,
    artPlacement: null,
    layout: null,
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

// jsdom بلا `PointerEvent`: بديلٌ محلّي لهذا الملف.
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

let saved: Record<string, BannerLayout | null> = {}

function rowFor(id: string) {
  return id === 'promo-1'
    ? banner({ id, placement: 'promo', titleAr: 'ترويج', title: 'ترويج', subtitleAr: null, subtitle: '', layout: saved[id] ?? null })
    : banner({ id, layout: saved[id] ?? null })
}

beforeEach(() => {
  vi.clearAllMocks()
  saved = {}
  vi.mocked(listAdminBanners).mockImplementation(async () => ({ items: [rowFor('hero-1'), rowFor('promo-1')] }))
  vi.mocked(listAdminCategories).mockResolvedValue({ items: [] } as never)
  vi.mocked(listProducts).mockResolvedValue({ items: [] } as never)
  vi.mocked(updateBanner).mockImplementation(async (id, payload) => {
    if ('layout' in payload) saved[id] = payload.layout ?? null
    return { row: rowFor(id), message: 'حُدّث البنر' }
  })
})

async function openEditor(user: User, rowText: string) {
  const row = (await screen.findByText(rowText, { selector: 'span' })).closest('tr') as HTMLElement
  await user.click(within(row).getByText('التصميم الحرّ', { selector: 'button span' }))
  const dialog = (await screen.findByTestId('banner-layout-editor')).closest('.ant-modal') as HTMLElement
  // تُحمَّل الصورة فتُعرف نسبتها، ثم تُرسم اللوحة.
  await within(dialog).findByTestId('banner-canvas')
  return dialog
}

function lastLayout(): BannerLayout {
  const call = vi.mocked(updateBanner).mock.calls.at(-1)!
  expect(Object.keys(call[1])).toEqual(['layout'])
  return call[1].layout as BannerLayout
}

async function save(user: User, dialog: HTMLElement) {
  await user.click(within(dialog).getByText('حفظ التصميم', { selector: 'button span' }))
  await waitFor(() => expect(updateBanner).toHaveBeenCalled())
  return lastLayout()
}

function scaleOf(dialog: HTMLElement) {
  const card = within(dialog).getByTestId('banner-canvas')
  return parseFloat(card.style.width) / BANNER_CANVAS.hero.width
}

function drag(target: Element, stage: Element, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(target, { pointerId: 1, clientX: from[0], clientY: from[1], button: 0 })
  fireEvent.pointerMove(stage, { pointerId: 1, clientX: to[0], clientY: to[1] })
  fireEvent.pointerUp(stage, { pointerId: 1, clientX: to[0], clientY: to[1] })
}

describe('محرّر التصميم الحرّ', () => {
  it('لكل بنرٍ زرّه — الكبيرة والترويجي', async () => {
    renderPage()
    await screen.findByText('ترويج', { selector: 'span' })
    expect(screen.getAllByText('التصميم الحرّ', { selector: 'button span' })).toHaveLength(2)
  })

  it('يفتح بلا اختيار جهاز، على الشكل القائم، ويحفظ layout وحده صالحاً', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    expect(within(dialog).queryByText(/هاتف|عرضي/)).toBeNull()
    expect(within(dialog).queryByRole('radiogroup', { name: 'عرض الشاشة' })).toBeNull()
    for (const kind of ['image', 'title', 'subtitle', 'cta']) {
      expect(within(dialog).getByTestId(`layout-hit-${kind}`)).toBeTruthy()
    }
    const layout = await save(user, dialog)
    expect(layoutViolation(layout, 'hero')).toBeNull()
    expect(layout).toEqual(defaultLayout(banner(), ASPECT))
  })

  it('الشريط الترويجي على لوحته ١٩٦×١١٢', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'ترويج')
    expect(within(dialog).getByText(/الشريط الترويجي/)).toBeTruthy()
    const layout = await save(user, dialog)
    expect(layoutViolation(layout, 'promo')).toBeNull()
    expect(updateBanner).toHaveBeenCalledWith('promo-1', { layout })
  })

  it('[CRITICAL] السحب يضع العنوان فوق الشخصية بلا إيقاف ولا تنبيه', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    const s = scaleOf(dialog)
    const stage = within(dialog).getByTestId('layout-stage')
    const start = defaultLayout(banner(), ASPECT)
    const title0 = start.elements.find((e) => e.kind === 'title')!
    const image0 = start.elements.find((e) => e.kind === 'image')!
    // إلى داخل صندوق الصورة: ١٠ وحدات من حافّتها.
    const dx = image0.x + 10 - title0.x
    const dy = image0.y + 20 - title0.y
    drag(within(dialog).getByTestId('layout-hit-title'), stage, [0, 0], [dx * s, dy * s])
    expect(within(dialog).queryByTestId('layout-notice')).toBeNull()

    const layout = await save(user, dialog)
    const moved = layout.elements.find((e) => e.kind === 'title')!
    const image = layout.elements.find((e) => e.kind === 'image')!
    expect(moved.x).toBeCloseTo(image0.x + 10, 0)
    expect(moved.y).toBeCloseTo(image0.y + 20, 0)
    expect(overlaps(elementRect(moved), elementRect(image))).toBe(true)
    expect(layoutViolation(layout, 'hero')).toBeNull()
  })

  it('[CRITICAL] النصّ المتداخل أمام الصورة ثم خلفها — كلاهما يُحفظ', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    const s = scaleOf(dialog)
    const stage = within(dialog).getByTestId('layout-stage')
    const start = defaultLayout(banner(), ASPECT)
    const title0 = start.elements.find((e) => e.kind === 'title')!
    const image0 = start.elements.find((e) => e.kind === 'image')!
    drag(
      within(dialog).getByTestId('layout-hit-title'),
      stage,
      [0, 0],
      [(image0.x + 10 - title0.x) * s, (image0.y + 20 - title0.y) * s],
    )
    const order = (layout: BannerLayout) => paintOrder(layout.elements).map((e) => e.kind)

    // في المقدّمة: يُرسم بعد الصورة.
    await user.click(within(dialog).getByRole('button', { name: 'تحديد العنوان' }))
    await user.click(within(dialog).getByRole('button', { name: 'في المقدّمة' }))
    const front = await save(user, dialog)
    const zOf = (layout: BannerLayout, kind: string) => layout.elements.find((e) => e.kind === kind)!.z
    expect(zOf(front, 'title')).toBeGreaterThan(zOf(front, 'image'))
    expect(order(front).indexOf('title')).toBeGreaterThan(order(front).indexOf('image'))
    expect(layoutViolation(front, 'hero')).toBeNull()

    // في الخلفية: يُرسم قبل الصورة — والتداخل نفسه باقٍ.
    await waitFor(() => expect(screen.queryByTestId('banner-layout-editor')).toBeNull())
    const again = await openEditor(user, 'بطل تجريبي')
    await user.click(within(again).getByRole('button', { name: 'تحديد العنوان' }))
    await user.click(within(again).getByRole('button', { name: 'في الخلفية' }))
    const behind = await save(user, again)
    expect(zOf(behind, 'title')).toBeLessThan(zOf(behind, 'image'))
    expect(order(behind)[0]).toBe('title')
    const title = behind.elements.find((e) => e.kind === 'title')!
    const image = behind.elements.find((e) => e.kind === 'image')!
    expect(overlaps(elementRect(title), elementRect(image))).toBe(true)
    expect(layoutViolation(behind, 'hero')).toBeNull()
  })

  it('السحب خارج البطاقة يُحصر داخلها', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    const s = scaleOf(dialog)
    const stage = within(dialog).getByTestId('layout-stage')
    drag(within(dialog).getByTestId('layout-hit-title'), stage, [0, 0], [-2000 * s, 2000 * s])
    const layout = await save(user, dialog)
    const title = layout.elements.find((e) => e.kind === 'title')!
    expect(title.x).toBeGreaterThanOrEqual(0)
    expect(title.y + title.h).toBeLessThanOrEqual(BANNER_CANVAS.hero.height)
    expect(layoutViolation(layout, 'hero')).toBeNull()
  })

  it('المقبض يكبّر الصورة متناسبةً حتى تتجاوز البطاقة', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    const s = scaleOf(dialog)
    const stage = within(dialog).getByTestId('layout-stage')
    // الإخفاء محفوظٌ كما هو.
    for (const label of ['العنوان', 'السطر الثاني', 'زرّ «تسوّق الآن»']) {
      await user.click(within(dialog).getByRole('button', { name: `إخفاء ${label}` }))
    }
    await user.click(within(dialog).getByRole('button', { name: 'تحديد الصورة' }))
    // الصورة المحفوظة الحاجبة لا مقابض أطراف لها (النسبة مقفلة).
    expect(within(dialog).queryByTestId('layout-handle-e')).toBeNull()
    const before = defaultLayout(banner(), ASPECT).elements.find((e) => e.kind === 'image')!
    drag(within(dialog).getByTestId('layout-handle-se'), stage, [0, 0], [300 * s, 300 * s])
    const layout = await save(user, dialog)
    const image = layout.elements.find((e) => e.kind === 'image')!
    expect(image.w).toBeGreaterThan(before.w + 200)
    expect(image.w / image.h).toBeCloseTo(before.w / before.h, 2)
    expect(image.y + image.h).toBeGreaterThan(BANNER_CANVAS.hero.height)
    expect(layout.elements.filter((e) => e.hidden).map((e) => e.kind).sort()).toEqual(['cta', 'subtitle', 'title'])
  })

  it('الأرقام الدقيقة والأسهم تحرّك وتحجّم بحرّية', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    await user.click(within(dialog).getByRole('button', { name: 'تحديد زرّ «تسوّق الآن»' }))
    const props = within(dialog).getByTestId('layout-properties')
    const width = within(props).getByRole('spinbutton', { name: 'العرض' })
    await user.clear(width)
    await user.type(width, '150')
    fireEvent.blur(width)
    const stage = within(dialog).getByTestId('layout-stage')
    fireEvent.keyDown(stage, { key: 'ArrowUp' })
    fireEvent.keyDown(stage, { key: 'ArrowUp', shiftKey: true })
    const layout = await save(user, dialog)
    const cta = layout.elements.find((e) => e.kind === 'cta')!
    const start = defaultLayout(banner(), ASPECT).elements.find((e) => e.kind === 'cta')!
    expect(cta.y).toBeCloseTo(start.y - 11, 1)
    // ١٥٠ عرضاً قد يمتدّ فوق الصورة — مقبول، والحصر في البطاقة وحده.
    expect(layoutViolation(layout, 'hero')).toBeNull()
    expect(cta.x + cta.w).toBeLessThanOrEqual(BANNER_CANVAS.hero.width)
    expect(cta.w).toBeGreaterThan(start.w)
  })

  it('الطبقات: «في المقدّمة» يرفع العنصر فوق الجميع؛ التراجع يعيده', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    await user.click(within(dialog).getByRole('button', { name: 'تحديد الصورة' }))
    await user.click(within(dialog).getByRole('button', { name: 'في المقدّمة' }))
    const order = () =>
      within(within(dialog).getByTestId('layout-layers'))
        .getAllByRole('button', { name: /^تحديد / })
        .map((b) => b.getAttribute('aria-label'))
    expect(order()[0]).toBe('تحديد الصورة')
    await user.click(within(dialog).getByRole('button', { name: 'تراجع' }))
    expect(order().at(-1)).toBe('تحديد الصورة')
    await user.click(within(dialog).getByRole('button', { name: 'إعادة' }))
    const layout = await save(user, dialog)
    const z = Object.fromEntries(layout.elements.map((e) => [e.kind, e.z]))
    expect(z.image).toBe(Math.max(...Object.values(z)))
  })

  it('إعادة الفتح تعرض المحفوظ، والإزالة ترسل null', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    let dialog = await openEditor(user, 'بطل تجريبي')
    const first = await save(user, dialog)
    await waitFor(() => expect(screen.queryByTestId('banner-layout-editor')).toBeNull())
    await screen.findByTestId('banner-layout-tag-hero-1')

    dialog = await openEditor(user, 'بطل تجريبي')
    // لا تغيير ← الحفظ معطّل.
    expect(within(dialog).getByText('حفظ التصميم', { selector: 'button span' }).closest('button')!.disabled).toBe(true)
    expect(saved['hero-1']).toEqual(first)
    await user.click(within(dialog).getByText('إزالة التصميم الحرّ', { selector: 'button span' }))
    await user.click(await screen.findByText('إزالة', { selector: '.ant-popconfirm button span' }))
    await waitFor(() => expect(updateBanner).toHaveBeenLastCalledWith('hero-1', { layout: null }))
  })

  it('رفض الخادم يُعرض ويبقى المحرّر مفتوحاً', async () => {
    vi.mocked(updateBanner).mockRejectedValueOnce(new ApiError('العنوان يخرج عن حدود البطاقة', 400))
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    await user.click(within(dialog).getByText('حفظ التصميم', { selector: 'button span' }))
    expect(await screen.findByText('العنوان يخرج عن حدود البطاقة')).toBeTruthy()
    expect(screen.getByTestId('banner-layout-editor')).toBeTruthy()
  })

  it('النسبة من الصورة نفسها، ولا يُرسل حقلٌ متقاعد', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user, 'بطل تجريبي')
    const layout = await save(user, dialog)
    const image = layout.elements.find((e) => e.kind === 'image')!
    expect(image.aspect).toBeCloseTo(ASPECT, 4)
    expect(image).not.toHaveProperty('content')
  })

  it('صورةٌ تتعذّر قراءتها: تنبيه، ونسبةٌ مربّعة، والتصميم ما زال ممكناً', async () => {
    class BrokenImage extends LoadedImage {
      override set src(_value: string) {
        setTimeout(() => this.onerror?.(), 0)
      }
    }
    window.Image = BrokenImage as unknown as typeof Image
    try {
      const user = userEvent.setup({ delay: null })
      renderPage()
      const dialog = await openEditor(user, 'بطل تجريبي')
      expect(within(dialog).getByText('تعذّر تحميل صورة البنر — نسبتها مفترضةٌ مربّعة.')).toBeTruthy()
      const layout = await save(user, dialog)
      expect(layoutViolation(layout, 'hero')).toBeNull()
    } finally {
      window.Image = LoadedImage as unknown as typeof Image
    }
  })

  it('نموذج التعديل ينبّه: تغيير الموضع يزيل التصميم، والصورة لا', async () => {
    saved['hero-1'] = defaultLayout(banner(), ASPECT)
    const user = userEvent.setup({ delay: null })
    renderPage()
    const row = (await screen.findByText('بطل تجريبي', { selector: 'span' })).closest('tr') as HTMLElement
    await user.click(within(row).getByText('تعديل', { selector: 'button span' }))
    expect(await screen.findByText(/تغيير الموضع يزيله/)).toBeTruthy()
  })
})
