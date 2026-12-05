import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('../api/customersApi', () => ({ getCustomerPush: vi.fn() }))

import { getCustomerPush } from '../api/customersApi'
import CustomerPushCard from './CustomerPushCard'
import { pushRowLabel } from '../utils/customerPush'
import type { CustomerPushOverview } from '../types/notifications'

const overview = (over: Partial<CustomerPushOverview> = {}): CustomerPushOverview => ({
  push: { configured: true, provider: 'fcm', delivers: true },
  prefs: { orders: true, reviews: false, stock: true, offers: false, points: true, birthday: true },
  devices: [
    { id: '11111111-1111-4111-8111-aaaaaa111111', platform: 'android', reachable: true, reason: null, lastSeenAt: '2026-12-05T10:00:00Z', createdAt: '2026-12-01T10:00:00Z' },
    { id: '22222222-2222-4222-8222-bbbbbb222222', platform: 'android', reachable: false, reason: 'session_ended', lastSeenAt: '2026-11-05T10:00:00Z', createdAt: '2026-11-01T10:00:00Z' },
  ],
  reachableDevices: 1,
  recent: [
    { id: '9', type: 'promotion', title: 'عرض', status: 'skipped', attempts: 1, lastError: 'pref_disabled', devicesAccepted: null, createdAt: '2026-12-05T10:00:00Z', sentAt: null },
    { id: '8', type: 'orderAccepted', title: 'تم قبول طلبك', status: 'sent', attempts: 1, lastError: null, devicesAccepted: 1, createdAt: '2026-12-04T10:00:00Z', sentAt: '2026-12-04T10:00:05Z' },
  ],
  ...over,
})

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <ConfigProvider direction="rtl">
      <AntApp>
        <QueryClientProvider client={client}>
          <CustomerPushCard customerId="c1" />
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>,
  )
}

describe('CustomerPushCard (STEP 97) — why a customer did or did not get a push', () => {
  it('shows the customer’s own preferences read-only, devices with their state, and honest push outcomes', async () => {
    vi.mocked(getCustomerPush).mockResolvedValue(overview())
    renderCard()
    expect(await screen.findByTestId('pref-offers')).toHaveTextContent('مُطفأ')
    expect(screen.getByTestId('pref-orders')).toHaveTextContent('مفعّل')
    expect(screen.getByText('يصله الإشعار الفوري')).toBeInTheDocument()
    expect(screen.getByText('انتهت جلسته — لا يصله')).toBeInTheDocument()
    expect(screen.getByText('لم يُرسل: أطفأ الزبون هذا النوع')).toBeInTheDocument()
    expect(screen.getByText('قبلته FCM لـ1 جهاز')).toBeInTheDocument()
    // قراءةٌ فقط: لا مفتاح ولا زرّ يغيّر اختيار الزبون.
    const card = screen.getByTestId('customer-push-card')
    expect(within(card).queryAllByRole('switch')).toHaveLength(0)
    expect(within(card).queryAllByRole('button')).toHaveLength(0)
    expect(card.textContent).not.toMatch(/وصل(?!ه)|سُلّم|delivered/i)
  })

  it('push not configured in this environment: says so instead of implying delivery', async () => {
    vi.mocked(getCustomerPush).mockResolvedValue(overview({ push: { configured: false, provider: 'not_configured', delivers: false } }))
    renderCard()
    expect(await screen.findByText('الإشعار الفوري لا يصل أيّ هاتف في هذه البيئة بعد')).toBeInTheDocument()
  })

  it('no reachable device: in-app only, said plainly', async () => {
    vi.mocked(getCustomerPush).mockResolvedValue(overview({ devices: [], reachableDevices: 0 }))
    renderCard()
    expect(await screen.findByText('لا جهاز لهذا الزبون يصله الإشعار الفوري')).toBeInTheDocument()
  })

  it('a retrying row is not "sent"; failures are failures', () => {
    const base = overview().recent[1]!
    expect(pushRowLabel({ ...base, status: 'pending', attempts: 1 }).label).toBe('يُعاد إرساله')
    expect(pushRowLabel({ ...base, status: 'pending', attempts: 0 }).label).toBe('في الطابور')
    expect(pushRowLabel({ ...base, status: 'failed' }).label).toBe('فشل')
  })
})
