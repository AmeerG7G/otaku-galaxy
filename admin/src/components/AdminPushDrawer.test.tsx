import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('../api/adminAccountsApi', () => ({
  fetchPushStatus: vi.fn(),
  fetchAdminNotificationPrefs: vi.fn(),
  setAdminNotificationPref: vi.fn(),
}))
vi.mock('../push/webPush', () => ({
  webPushConfigured: vi.fn(),
  webPushSupported: vi.fn(() => true),
  webPushEnabledFor: vi.fn(() => false),
  enableWebPush: vi.fn(),
  disableWebPush: vi.fn(),
}))

import { fetchAdminNotificationPrefs, fetchPushStatus, setAdminNotificationPref } from '../api/adminAccountsApi'
import { webPushConfigured } from '../push/webPush'
import { ADMIN_PUSH_EVENT_LABELS } from '../types/adminPermissions'
import AdminPushDrawer from './AdminPushDrawer'

const allOn = { prefs: { new_order: true, account_request: true, restock_request: true, product_schedule: true } }

function renderDrawer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <ConfigProvider direction="rtl">
      <AntApp>
        <QueryClientProvider client={client}>
          <AdminPushDrawer open onClose={() => {}} />
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>,
  )
}

/** مفاتيح أقسام التنبيهات (لا مفتاح الجهاز). */
function eventSwitches() {
  return Object.values(ADMIN_PUSH_EVENT_LABELS).map((label) => screen.getByRole('switch', { name: label }))
}

// [2026-12-05] لقطة المالك من لوحة الإنتاج على الهاتف: نصّ مطوّر (`VITE_FIREBASE_*`)
// للمسؤول، ومفاتيح أقسامٍ تبدو مفعّلة والإشعارات لا تعمل أصلاً.
describe('AdminPushDrawer — honest when push cannot work', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchAdminNotificationPrefs).mockResolvedValue(allOn)
  })

  it('dashboard build without push: admin-facing text, no build variable names, event switches disabled but keep their saved values', async () => {
    vi.mocked(webPushConfigured).mockReturnValue(false)
    vi.mocked(fetchPushStatus).mockResolvedValue({ configured: false, provider: null, devices: 0 })
    renderDrawer()

    const notice = await screen.findByTestId('admin-push-unavailable')
    expect(notice.textContent).toContain('غير مُفعّلة في هذه النسخة من اللوحة')
    expect(notice.textContent).toContain('تفضيلاتك أدناه محفوظة')
    expect(document.body.textContent).not.toMatch(/VITE_|FCM_|Firebase/)

    await waitFor(() => expect(fetchAdminNotificationPrefs).toHaveBeenCalled())
    for (const sw of eventSwitches()) {
      expect(sw).toBeDisabled()
      expect(sw).toHaveAttribute('aria-checked', 'true')
    }
  })

  it('server not configured: says so without variable names; switches disabled', async () => {
    vi.mocked(webPushConfigured).mockReturnValue(true)
    vi.mocked(fetchPushStatus).mockResolvedValue({ configured: false, provider: null, devices: 0 })
    renderDrawer()

    const notice = await screen.findByTestId('admin-push-unavailable')
    expect(notice.textContent).toContain('خادم الإشعارات الفورية غير مُعدّ')
    expect(document.body.textContent).not.toMatch(/VITE_|FCM_/)
    await waitFor(() => eventSwitches().forEach((sw) => expect(sw).toBeDisabled()))
  })

  it('saved preferences are never written while push is unavailable — shown as stored, clicks do nothing', async () => {
    vi.mocked(webPushConfigured).mockReturnValue(false)
    vi.mocked(fetchPushStatus).mockResolvedValue({ configured: false, provider: null, devices: 0 })
    vi.mocked(fetchAdminNotificationPrefs).mockResolvedValue({
      prefs: { new_order: true, account_request: false, restock_request: true, product_schedule: false },
    })
    renderDrawer()

    await waitFor(() => expect(screen.getByRole('switch', { name: ADMIN_PUSH_EVENT_LABELS.account_request })).toHaveAttribute('aria-checked', 'false'))
    for (const sw of eventSwitches()) fireEvent.click(sw)
    const states = eventSwitches().map((sw) => sw.getAttribute('aria-checked'))
    expect(states).toEqual(['true', 'false', 'true', 'false'])
    expect(setAdminNotificationPref).not.toHaveBeenCalled()
  })

  it('push ready: no warning and the event switches work', async () => {
    vi.mocked(webPushConfigured).mockReturnValue(true)
    vi.mocked(fetchPushStatus).mockResolvedValue({ configured: true, provider: 'fcm', delivers: true, devices: 1 })
    renderDrawer()

    await screen.findByText(/أجهزتك المسجّلة/)
    expect(screen.queryByTestId('admin-push-unavailable')).toBeNull()
    for (const sw of eventSwitches()) expect(sw).toBeEnabled()
    vi.mocked(setAdminNotificationPref).mockResolvedValue({ prefs: { ...allOn.prefs, new_order: false } })
    fireEvent.click(screen.getByRole('switch', { name: ADMIN_PUSH_EVENT_LABELS.new_order }))
    await waitFor(() => expect(setAdminNotificationPref).toHaveBeenCalledWith('new_order', false))
  })
})
