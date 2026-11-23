import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('../api/communityApi', () => ({ fetchSettings: vi.fn(), updateSettings: vi.fn() }))
vi.mock('../hooks/useAdminProfile', () => ({ useCan: vi.fn(() => true) }))

import { fetchSettings, updateSettings } from '../api/communityApi'
import { useCan } from '../hooks/useAdminProfile'
import SettingsPage from './SettingsPage'

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ConfigProvider direction="rtl">
        <AntApp>
          <SettingsPage />
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
}

const card = (title: string) => screen.getByText(title).closest('.ant-card') as HTMLElement

/** الإعدادات (STEP 64 §19) — رابط المشاركة. إجبار التحديث صار صفحة «تحديث التطبيق» (STEP 70). */
describe('إعدادات المتجر', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchSettings).mockResolvedValue({
      social_tiktok: '',
      social_instagram: '',
      social_whatsapp: '',
      social_description: '',
      store_share_url: 'https://otakugalaxystore.com',
    })
    vi.mocked(updateSettings).mockResolvedValue({} as never)
  })

  it('لا بطاقة إجبار تحديث هنا — انتقلت إلى «تحديث التطبيق»', async () => {
    renderPage()
    await screen.findByDisplayValue('https://otakugalaxystore.com')
    expect(screen.queryByText('إجبار التحديث')).toBeNull()
    expect(screen.queryByText('الحدّ الأدنى للنسخة')).toBeNull()
  })

  it('رابط المشاركة يُحفظ وحده عبر إعدادات المتجر', async () => {
    const user = userEvent.setup()
    renderPage()
    const input = await screen.findByDisplayValue('https://otakugalaxystore.com')
    await user.clear(input)
    await user.type(input, 'https://otakugalaxystore.com/app')
    await user.click(within(card('رابط المتجر للمشاركة')).getByText('حفظ'))
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ store_share_url: 'https://otakugalaxystore.com/app' }))
  })
  it('روابط تيك توك وإنستغرام وواتساب تُحرَّر وتُحفظ من النموذج نفسه', async () => {
    vi.mocked(fetchSettings).mockResolvedValue({
      social_tiktok: 'https://www.tiktok.com/@old',
      social_instagram: 'https://www.instagram.com/old',
      social_whatsapp: '',
      social_description: '',
      store_share_url: '',
    })
    const user = userEvent.setup()
    renderPage()
    const tiktok = await screen.findByDisplayValue('https://www.tiktok.com/@old')
    const form = tiktok.closest('form') as HTMLElement
    const instagram = within(form).getByDisplayValue('https://www.instagram.com/old')
    const whatsapp = within(form).getByPlaceholderText('+9647701234567')

    await user.clear(tiktok)
    await user.type(tiktok, 'https://www.tiktok.com/@otakugalaxy')
    await user.clear(instagram)
    await user.type(instagram, 'https://www.instagram.com/otakugalaxy')
    await user.type(whatsapp, '+9647701234567')
    await user.click(within(form).getByRole('button', { name: /حفظ/ }))

    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1))
    expect(vi.mocked(updateSettings).mock.calls[0][0]).toMatchObject({
      social_tiktok: 'https://www.tiktok.com/@otakugalaxy',
      social_instagram: 'https://www.instagram.com/otakugalaxy',
      social_whatsapp: '+9647701234567',
    })
  })

  describe('إعلان التطبيق في المتجر الإلكتروني', () => {
    const PLAY = 'https://play.google.com/store/apps/details?id=com.otakugalaxy.otaku_galaxy'
    const promoCard = () => card('إعلان التطبيق في المتجر الإلكتروني')

    it('المحفوظ يُعرض، والحفظ يرسل الإعلان كاملاً بتفعيلٍ منطقي ورابطٍ قانوني', async () => {
      vi.mocked(fetchSettings).mockResolvedValue({
        social_tiktok: '',
        social_instagram: '',
        social_whatsapp: '',
        social_description: '',
        store_share_url: '',
        web_app_promo_enabled: 'false',
        web_app_promo_title: 'حمّل تطبيقنا',
        web_app_promo_subtitle: '',
        web_app_promo_cta: '',
        web_app_promo_url: PLAY,
        web_app_promo_style: 'night',
      })
      const user = userEvent.setup()
      renderPage()
      await screen.findByDisplayValue('حمّل تطبيقنا')
      const scope = within(promoCard())
      expect(scope.getByText('الإعلان مخفيّ عن زوّار المتجر.')).toBeInTheDocument()
      expect(within(scope.getByTestId('web-app-promo-preview')).getByText('حمّل التطبيق الآن')).toBeInTheDocument()
      await user.click(scope.getByRole('switch'))
      await user.click(scope.getByRole('button', { name: /حفظ/ }))
      await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1))
      expect(vi.mocked(updateSettings).mock.calls[0][0]).toEqual({
        web_app_promo_enabled: true,
        web_app_promo_title: 'حمّل تطبيقنا',
        web_app_promo_subtitle: '',
        web_app_promo_cta: '',
        web_app_promo_url: PLAY,
        web_app_promo_style: 'night',
        web_app_promo_image: '',
      })
    })

    it('صورة الإعلان: المحفوظة تُعرض وتبقى في الحفظ، و«إزالة» تعيد الصورة الافتراضية', async () => {
      const image = '/uploads/banner/2026/11/promo.webp'
      vi.mocked(fetchSettings).mockResolvedValue({
        social_tiktok: '',
        social_instagram: '',
        social_whatsapp: '',
        social_description: '',
        store_share_url: '',
        web_app_promo_enabled: 'true',
        web_app_promo_title: 'حمّل تطبيقنا',
        web_app_promo_url: PLAY,
        web_app_promo_style: 'night',
        web_app_promo_image: image,
      })
      const user = userEvent.setup()
      renderPage()
      await screen.findByDisplayValue('حمّل تطبيقنا')
      const scope = within(promoCard())
      // الصورة المحفوظة تُعرض معاينةً — ولا حقلَ رابطٍ يدوي لها.
      await waitFor(() =>
        expect(promoCard().querySelector('.ant-image img')?.getAttribute('src')).toContain(image),
      )
      expect(scope.queryByPlaceholderText(/ألصق رابط/)).not.toBeInTheDocument()
      expect(scope.queryByDisplayValue(image)).not.toBeInTheDocument()
      expect(scope.getByText('صورة الإعلان (اختيارية)')).toBeInTheDocument()
      await user.click(scope.getByRole('button', { name: /حفظ/ }))
      await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1))
      expect(vi.mocked(updateSettings).mock.calls[0][0]).toMatchObject({ web_app_promo_image: image, web_app_promo_enabled: true })

      await user.click(scope.getByText('إزالة'))
      await user.click(scope.getByRole('button', { name: /حفظ/ }))
      await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(2))
      expect(vi.mocked(updateSettings).mock.calls[1][0]).toMatchObject({ web_app_promo_image: '' })
    })

    it('بلا صلاحية المنتجات أو البنرات: الرفع معطّل، والسبب ظاهر', async () => {
      vi.mocked(useCan).mockReturnValue(false)
      renderPage()
      await screen.findByDisplayValue('https://otakugalaxystore.com')
      const scope = within(promoCard())
      expect(scope.getByText('رفع الصور يتطلّب صلاحية المنتجات أو البنرات.')).toBeInTheDocument()
      expect(scope.getByText('رفع صورة من الجهاز').closest('button')).toBeDisabled()
      vi.mocked(useCan).mockReturnValue(true)
    })

    it('لا يُظهَر بلا رابط، ولا يُقبل رابط APK أو متجر آخر أو نسخة staging', async () => {
      const user = userEvent.setup()
      renderPage()
      await screen.findByDisplayValue('https://otakugalaxystore.com')
      const scope = within(promoCard())
      await user.click(scope.getByRole('switch'))
      await user.click(scope.getByRole('button', { name: /حفظ/ }))
      expect(await scope.findByText('أدخل رابط التطبيق على Google Play قبل إظهار الإعلان')).toBeInTheDocument()

      const url = scope.getByPlaceholderText(PLAY)
      for (const bad of [
        'https://otakugalaxystore.com/otaku-galaxy.apk',
        'https://apps.apple.com/app/id123',
        `${PLAY}.staging`,
      ]) {
        await user.clear(url)
        await user.click(url)
        await user.paste(bad)
        await user.click(scope.getByRole('button', { name: /حفظ/ }))
        expect(await scope.findByText('الرابط ليس صفحة تطبيق مجرة الأوتاكو على Google Play')).toBeInTheDocument()
      }
      expect(updateSettings).not.toHaveBeenCalled()
    })
  })
})
