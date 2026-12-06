import { beforeEach, describe, expect, it, vi } from 'vitest'

// مهلة أوسع لجداول antd في jsdom — انظر `OffersPage.test.tsx`.
vi.setConfig({ testTimeout: 20_000 })
import { render, screen, waitFor, within } from '@testing-library/react'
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

import {
  createBanner,
  listAdminBanners,
  updateBanner,
} from '../api/bannersApi'
import { listAdminCategories } from '../api/categoriesApi'
import { listProducts } from '../api/productsApi'
import { uploadImage } from '../api/uploadsApi'
import BannersPage from './BannersPage'
import type { AdminBanner } from '../types/banners'

/**
 * [CRITICAL] نصّ البنر عربيٌّ وحده (067، والكردي متقاعد منذ 2026-11-23) — عنوانٌ
 * وسطرٌ ثانٍ؛ التعديل يرسل ما تغيّر وحده، ولا حقل كردي في النموذج ولا المُرسَل.
 */
function banner(overrides: Partial<AdminBanner> = {}): AdminBanner {
  return {
    id: 'b1',
    imageUrl: '/uploads/banner/a.png',
    title: 'عنوان عربي تجريبي',
    subtitle: 'نص عربي تجريبي',
    titleAr: 'عنوان عربي تجريبي',
    subtitleAr: 'نص عربي تجريبي',
    placement: 'promo',
    destinationType: 'none',
    destinationValue: null,
    sortOrder: 0,
    isActive: true,
    ...overrides,
  }
}

/**
 * بلا حركة: jsdom لا يُطلق نهاية حركة الإغلاق، فلا يُهدم نموذج النافذة
 * (`destroyOnHidden`) كما يُهدم في المتصفّح — ويُعاد فتحه بحالته القديمة.
 */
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

const LABELS = {
  titleAr: 'العنوان',
  subtitleAr: 'السطر الثاني',
} as const

/** المفاتيح النصّية الممكنة — الكرديان لكشف أي تسرّبٍ إلى المُرسَل. */
const CONTENT_KEYS = ['titleAr', 'subtitleAr', 'titleCkb', 'subtitleCkb'] as const

type User = ReturnType<typeof userEvent.setup>

async function openEditor(user: User) {
  await user.click(await screen.findByText('تعديل', { selector: 'button span' }))
  return (await screen.findByText('تعديل البنر')).closest('.ant-modal') as HTMLElement
}

/** «إضافة بنر» في رأس الصفحة — بعد تحميل القائمة، فلا زرّ الحالة الفارغة. */
async function openCreator(user: User) {
  await screen.findByText('عنوان عربي تجريبي')
  await user.click(screen.getByText('إضافة بنر', { selector: 'button span' }))
  return (await screen.findByText('إضافة بنر', { selector: '.ant-modal-title' }))
    .closest('.ant-modal') as HTMLElement
}

/** لصقٌ لا كتابة حرفاً حرفاً — أسرع بكثير في شجرة antd، والنصّ نفسه يصل. */
async function fill(user: User, input: HTMLElement, text: string) {
  await user.click(input)
  await user.paste(text)
}

/** الحقول الإلزامية غير النصّية: صورة، وموضع، ونوع وجهة. */
async function fillRequired(user: User, dialog: HTMLElement) {
  // الصورة تأتي من الرفع من الجهاز وحده — لا حقلَ رابطٍ يدوي.
  vi.mocked(uploadImage).mockResolvedValueOnce('/uploads/banner/new.png')
  await user.upload(
    dialog.querySelector('input[type="file"]') as HTMLInputElement,
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'b.png', { type: 'image/png' }),
  )
  await waitFor(() =>
    expect(dialog.querySelector('img')?.getAttribute('src')).toContain('/uploads/banner/new.png'),
  )
  await user.click(within(dialog).getByText('الشريط الترويجي'))
  await user.click(within(dialog).getByRole('combobox'))
  await user.click(await screen.findByTitle('بدون وجهة'))
}

async function save(user: User, dialog: HTMLElement) {
  await user.click(within(dialog).getByText('حفظ', { selector: 'button span' }))
}

/** مفاتيح النصّ التي حملها طلب التعديل — ما عداها لم يُرسَل فلا يُمسّ. */
function sentContentKeys(payload: object) {
  return CONTENT_KEYS.filter((key) => key in payload)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listAdminBanners).mockResolvedValue({ items: [banner()] })
  vi.mocked(listAdminCategories).mockResolvedValue({ items: [] } as never)
  vi.mocked(listProducts).mockResolvedValue({ items: [] } as never)
  vi.mocked(createBanner).mockResolvedValue({ row: banner(), message: 'أُنشئ البنر' })
  vi.mocked(updateBanner).mockResolvedValue({ row: banner(), message: 'حُدّث البنر' })
})

describe('إضافة بنر — النصّ عربيٌّ وحده', () => {
  it('النموذج يعرض العنوان والسطر الثاني بالعربية — ولا حقل كردي', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openCreator(user)
    const ar = within(dialog).getByTestId('banner-content-ar')
    expect(within(dialog).getByText('محتوى البنر')).toBeInTheDocument()
    for (const key of ['titleAr', 'subtitleAr'] as const) {
      const input = within(ar).getByLabelText(LABELS[key])
      expect(input).toHaveAttribute('lang', 'ar')
      expect(input).toHaveAttribute('dir', 'rtl')
    }
    expect(within(dialog).queryByTestId('banner-content-ckb')).not.toBeInTheDocument()
    expect(within(dialog).queryByLabelText('العنوان بالكردية')).not.toBeInTheDocument()
  })

  it('[CRITICAL] النصّ يصل مقصوصاً، بلا المفتاحين القديمين ولا أي مفتاحٍ كردي', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openCreator(user)
    await fillRequired(user, dialog)
    await fill(user, within(dialog).getByLabelText(LABELS.titleAr), '  عنوان عربي تجريبي ')
    await fill(user, within(dialog).getByLabelText(LABELS.subtitleAr), 'نص عربي تجريبي')
    await save(user, dialog)

    await waitFor(() => expect(createBanner).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(createBanner).mock.calls[0]![0]
    expect(payload).toMatchObject({
      imageUrl: '/uploads/banner/new.png',
      placement: 'promo',
      destinationType: 'none',
      titleAr: 'عنوان عربي تجريبي',
      subtitleAr: 'نص عربي تجريبي',
    })
    expect(sentContentKeys(payload)).toEqual(['titleAr', 'subtitleAr'])
    expect(payload).not.toHaveProperty('title')
    expect(payload).not.toHaveProperty('subtitle')
  })

  it('النصّ اختياري: الفارغ يُرسَل null صريحة', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openCreator(user)
    await fillRequired(user, dialog)
    await fill(user, within(dialog).getByLabelText(LABELS.titleAr), 'عنوان وحده')
    await save(user, dialog)
    await waitFor(() => expect(createBanner).toHaveBeenCalledTimes(1))
    expect(vi.mocked(createBanner).mock.calls[0]![0]).toMatchObject({ titleAr: 'عنوان وحده', subtitleAr: null })
  })

  it('الحدّ: عنوانٌ فوق ١٠٠ حرف يُرفض ولا يصل الخادم', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openCreator(user)
    await fillRequired(user, dialog)
    await fill(user, within(dialog).getByLabelText(LABELS.titleAr), 'ع'.repeat(101))
    expect(await within(dialog).findByText('العنوان يجب ألا يتجاوز 100 حرف')).toBeInTheDocument()
    await save(user, dialog)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(createBanner).not.toHaveBeenCalled()
  })
})

describe('[CRITICAL] تعديل بنر — ما تغيّر وحده', () => {
  it('الحقلان يُملآن كما حفظهما الخادم', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user)
    expect(within(dialog).getByLabelText(LABELS.titleAr)).toHaveValue('عنوان عربي تجريبي')
    expect(within(dialog).getByLabelText(LABELS.subtitleAr)).toHaveValue('نص عربي تجريبي')
  })

  it('تعديل العنوان وحده يُرسله وحده', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user)
    const input = within(dialog).getByLabelText(LABELS.titleAr)
    await user.clear(input)
    await fill(user, input, 'عنوان عربي معدَّل')
    await save(user, dialog)

    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    const [id, payload] = vi.mocked(updateBanner).mock.calls[0]!
    expect(id).toBe('b1')
    expect(sentContentKeys(payload)).toEqual(['titleAr'])
    expect(payload.titleAr).toBe('عنوان عربي معدَّل')
  })

  it('مسح حقلٍ يُرسل null لذلك الحقل وحده؛ والحفظ بلا تغيير لا يكتب نصاً', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user)
    await user.clear(within(dialog).getByLabelText(LABELS.subtitleAr))
    await save(user, dialog)
    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(updateBanner).mock.calls[0]![1]
    expect(sentContentKeys(payload)).toEqual(['subtitleAr'])
    expect(payload.subtitleAr).toBeNull()
  })

  it('القيم تبقى بعد إعادة التحميل: الحفظ يعيد جلب القائمة، والنموذج يُفتح بما أعاده الخادم', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user)
    const input = within(dialog).getByLabelText(LABELS.subtitleAr)
    await user.clear(input)
    await fill(user, input, 'سطر جديد')
    vi.mocked(listAdminBanners).mockResolvedValue({
      items: [banner({ titleAr: 'عنوان من الخادم', subtitleAr: 'سطر جديد' })],
    })
    await save(user, dialog)
    await waitFor(() => expect(listAdminBanners).toHaveBeenCalledTimes(2))
    await screen.findByText('عنوان من الخادم')

    const reopened = await openEditor(user)
    await waitFor(() =>
      expect(within(reopened).getByLabelText(LABELS.titleAr)).toHaveValue('عنوان من الخادم'),
    )
    expect(within(reopened).getByLabelText(LABELS.subtitleAr)).toHaveValue('سطر جديد')
  })
})

describe('قائمة البنرات', () => {
  it('العنوان العربي وحده — لا شارة «الكردية ناقصة»', async () => {
    vi.mocked(listAdminBanners).mockResolvedValue({
      items: [banner(), banner({ id: 'b2', titleAr: 'بنر قديم', title: 'بنر قديم' })],
    })
    renderPage()
    expect(await screen.findByText('بنر قديم')).toBeInTheDocument()
    expect(screen.getByText('عنوان عربي تجريبي')).toBeInTheDocument()
    expect(screen.queryByText(/ناقصة/)).not.toBeInTheDocument()
  })
})

describe('بنرٌ وجهته منتجٌ غير ظاهر (100)', () => {
  const product = '6a1f0e76-7d4c-4a54-9f86-0d6a2f1e9b10'

  it('يقول للمسؤول لماذا لا يراه الزبون — ولا تنبيه لمنتجٍ ظاهر ولا لوجهةٍ غير منتج', async () => {
    vi.mocked(listAdminBanners).mockResolvedValue({
      items: [
        banner({ id: 'b1', titleAr: 'مخفي', destinationType: 'product', destinationValue: product, destinationProductStatus: 'not_public' }),
        banner({ id: 'b2', titleAr: 'قريباً', destinationType: 'product', destinationValue: product, destinationProductStatus: 'coming_soon', sortOrder: 1 }),
        banner({ id: 'b3', titleAr: 'ظاهر', destinationType: 'product', destinationValue: product, destinationProductStatus: 'visible', sortOrder: 2 }),
        banner({ id: 'b4', titleAr: 'بلا وجهة', destinationProductStatus: null, sortOrder: 3 }),
      ],
    })
    renderPage()
    expect(await screen.findByTestId('banner-destination-not_public')).toHaveTextContent('البنر مخفي عن الزبائن حتى يُنشر')
    expect(screen.getByTestId('banner-destination-coming_soon')).toHaveTextContent('لا يظهر في التطبيقات القديمة')
    expect(screen.queryByTestId('banner-destination-visible')).not.toBeInTheDocument()
    expect(screen.queryByTestId('banner-destination-missing')).not.toBeInTheDocument()
  })
})

describe('صورة البنر — الرفع من الجهاز وحده', () => {
  it('نافذة الإضافة بلا حقل رابط صورة ولا تعليمات لصق', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openCreator(user)
    expect(within(dialog).queryByPlaceholderText(/رابط/)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/ألصق/)).not.toBeInTheDocument()
    expect(within(dialog).getByText('رفع صورة من الجهاز')).toBeInTheDocument()
  })

  it('[CRITICAL] صورةٌ مستضافة خارجياً محفوظة سابقاً تُعرض وتبقى كما هي عند الحفظ', async () => {
    const external = 'https://cdn.example.com/banners/legacy.jpg'
    vi.mocked(listAdminBanners).mockResolvedValue({ items: [banner({ imageUrl: external })] })
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user)
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(external)
    await fill(user, within(dialog).getByLabelText(LABELS.subtitleAr), ' ومزيد')
    await save(user, dialog)
    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    expect(vi.mocked(updateBanner).mock.calls[0]![1]).toMatchObject({ imageUrl: external })
  })

  it('استبدال الصورة بالرفع يُرسل المرجع الجديد', async () => {
    vi.mocked(uploadImage).mockResolvedValueOnce('/uploads/banner/2026/11/replaced.png')
    const user = userEvent.setup({ delay: null })
    renderPage()
    const dialog = await openEditor(user)
    await user.upload(
      dialog.querySelector('input[type="file"]') as HTMLInputElement,
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'r.png', { type: 'image/png' }),
    )
    await waitFor(() =>
      expect(dialog.querySelector('img')?.getAttribute('src')).toContain('/uploads/banner/2026/11/replaced.png'),
    )
    await save(user, dialog)
    await waitFor(() => expect(updateBanner).toHaveBeenCalledTimes(1))
    expect(vi.mocked(updateBanner).mock.calls[0]![1]).toMatchObject({
      imageUrl: '/uploads/banner/2026/11/replaced.png',
    })
  })
})
