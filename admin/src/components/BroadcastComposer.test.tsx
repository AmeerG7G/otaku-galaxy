import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.setConfig({ testTimeout: 30_000 })

vi.mock('../api/notificationsApi', () => ({
  broadcastNotification: vi.fn(),
  previewAudience: vi.fn(),
}))
vi.mock('../api/customersApi', () => ({ listCustomers: vi.fn() }))

import { broadcastNotification, previewAudience } from '../api/notificationsApi'
import BroadcastComposer from './BroadcastComposer'

function renderComposer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ConfigProvider direction="rtl">
        <AntApp>
          <BroadcastComposer open onClose={() => {}} />
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.clearAllMocks())

describe('مؤلّف البثّ — مفتاح عدم التكرار (CA-7)', () => {
  it('[CRITICAL] إعادة المحاولة بعد فشل ترسل المفتاح نفسه، والنجاح يجدّده', async () => {
    vi.mocked(previewAudience).mockResolvedValue({ recipients: 5 })
    vi.mocked(broadcastNotification)
      .mockRejectedValueOnce(new Error('تعذر الاتصال بالخادم — تحقق من الشبكة ثم أعد المحاولة'))
      .mockResolvedValue({ recipients: 5, push: { provider: 'fcm', queued: 5 }, campaignId: 'c1', replayed: false })
    renderComposer()
    await userEvent.type(screen.getByPlaceholderText('عرض خاص لنهاية الأسبوع'), 'عرض')
    // antd يعيد إنشاء الزرّ بين حالتَي التحميل — يُقرأ من جديد في كل مرة.
    const send = () => screen.getByRole('button', { name: /إرسال/ })
    await waitFor(() => expect(send()).toBeEnabled())

    await userEvent.click(send())
    await waitFor(() => expect(broadcastNotification).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(send()).toBeEnabled())
    await userEvent.click(send())
    await waitFor(() => expect(broadcastNotification).toHaveBeenCalledTimes(2))

    const [first, second] = vi.mocked(broadcastNotification).mock.calls
    expect(first![1]).toMatch(/^[0-9a-f-]{36}$/)
    expect(second![1]).toBe(first![1])
  })

  it('بثٌّ أُعيد بالمفتاح نفسه يُبلَّغ أنه لم يُكرَّر', async () => {
    vi.mocked(previewAudience).mockResolvedValue({ recipients: 2 })
    vi.mocked(broadcastNotification).mockResolvedValue({ recipients: 2, push: { provider: 'fcm', queued: 0 }, campaignId: 'c1', replayed: true })
    renderComposer()
    await userEvent.type(screen.getByPlaceholderText('عرض خاص لنهاية الأسبوع'), 'عرض')
    const send = () => screen.getByRole('button', { name: /إرسال/ })
    await waitFor(() => expect(send()).toBeEnabled())
    await userEvent.click(send())
    expect(await screen.findByText('هذا البثّ أُرسل مسبقاً — لم يُكرَّر')).toBeInTheDocument()
  })
})

describe('مؤلّف البثّ — صدق حالة الدفع (STEP 95)', () => {
  it('push not configured: a warning before sending, and the success message says no phone gets it', async () => {
    vi.mocked(previewAudience).mockResolvedValue({
      recipients: 4,
      push: { configured: false, delivers: false, provider: 'not_configured', withDevice: 0, eligible: 0 },
    })
    vi.mocked(broadcastNotification).mockResolvedValue({
      recipients: 4,
      push: { provider: 'not_configured', configured: false, queued: 4, eligible: 0 },
      campaignId: 'c1',
      replayed: false,
    })
    renderComposer()
    expect(await screen.findByText(/الإشعارات الفورية غير مُعدّة في هذه البيئة/)).toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText('عرض خاص لنهاية الأسبوع'), 'عرض')
    const send = () => screen.getByRole('button', { name: /إرسال/ })
    await waitFor(() => expect(send()).toBeEnabled())
    await userEvent.click(send())
    expect(await screen.findByText(/لن يصل أيّ إشعار إلى الهواتف/)).toBeInTheDocument()
  })

  it('push configured: in-app and push-reachable are separate figures, with the offers/no-device breakdown', async () => {
    vi.mocked(previewAudience).mockResolvedValue({
      recipients: 10,
      push: { configured: true, delivers: true, provider: 'fcm', withDevice: 6, eligible: 2 },
    })
    renderComposer()
    expect(await screen.findByText('داخل التطبيق')).toBeInTheDocument()
    expect(await screen.findByText('قد يصله إشعارٌ فوري')).toBeInTheDocument()
    expect(await screen.findByText(/2 من 10\. 4 أطفؤوا العروض، و4 بلا جهاز مسجّل/)).toBeInTheDocument()
    // [STEP 96] من أطفأ العروض: تحذيرٌ صريح — لا دفع، والإشعار داخل التطبيق يُنشأ مع ذلك.
    expect(screen.getByText(/يُحترم اختياره ولا يُتجاوز/)).toBeInTheDocument()
    expect(screen.getByText(/الإشعار داخل التطبيق يُنشأ له مع ذلك/)).toBeInTheDocument()
  })
})

describe('broadcastSuccessText — never claims delivery', () => {
  it('words every outcome without «وصل» to phones', async () => {
    const { broadcastSuccessText } = await import('../utils/pushNotices')
    const base = { recipients: 3, campaignId: 'c', replayed: false }
    const texts = [
      broadcastSuccessText({ ...base, push: { provider: 'fcm', configured: true, queued: 3, eligible: 2 } }),
      broadcastSuccessText({ ...base, push: { provider: 'fcm', configured: true, queued: 3, eligible: 0 } }),
      broadcastSuccessText({ ...base, push: { provider: 'not_configured', configured: false, queued: 3, eligible: 0 } }),
      broadcastSuccessText({ ...base, push: { provider: 'fcm', queued: 3 } }), // خادمٌ أقدم
    ]
    expect(texts[0]).toContain('طابور الإرسال لـ2')
    expect(texts[1]).toContain('لا أحد منهم يستقبل')
    expect(texts[2]).toContain('غير مُعدّة')
    for (const text of texts) {
      expect(text).toContain('داخل التطبيق')
      expect(text).not.toMatch(/وصل إلى|وصلت|سُلّم/)
    }
  })
})
