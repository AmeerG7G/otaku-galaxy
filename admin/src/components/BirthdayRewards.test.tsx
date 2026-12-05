import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('../api/notificationsApi', () => ({ listBirthdayRewards: vi.fn() }))

import { listBirthdayRewards } from '../api/notificationsApi'
import BirthdayRewards from './BirthdayRewards'
import { birthdayPushLabel } from '../utils/birthdayRewards'
import type { BirthdayReward } from '../types/notifications'

const base: BirthdayReward = {
  id: 'r1',
  userId: 'u1',
  username: 'زبون الميلاد',
  phone: '+9647712345678',
  rewardYear: 2026,
  birthdayOn: '2026-12-04',
  discountPercent: 5,
  createdAt: '2026-12-04T06:00:00.000Z',
  status: 'available',
  notification: { id: 'n1', read: false, push: { status: 'pending', lastError: null } },
  redemption: null,
}

describe('birthday reward history (STEP 96)', () => {
  it('push state is the queue state — accepted by FCM, never "delivered"', () => {
    expect(birthdayPushLabel(base)).toBe('أُنشئ داخل التطبيق · فوري: في الطابور')
    expect(birthdayPushLabel({ ...base, notification: { id: 'n1', read: true, push: { status: 'sent', lastError: null } } })).toBe(
      'قُرئ داخل التطبيق · فوري: قبلته FCM',
    )
    expect(
      birthdayPushLabel({ ...base, notification: { id: 'n1', read: false, push: { status: 'skipped', lastError: 'pref_disabled' } } }),
    ).toContain('تُخطّي (pref_disabled)')
    expect(birthdayPushLabel({ ...base, notification: null })).toBe('بلا إشعار')
    for (const status of ['pending', 'sent', 'failed', 'skipped']) {
      const label = birthdayPushLabel({ ...base, notification: { id: 'n', read: false, push: { status, lastError: null } } })
      expect(label).not.toMatch(/وصل|سُلّم/)
    }
  })

  it('lists grant status, redemption and the derived summary', async () => {
    vi.mocked(listBirthdayRewards).mockResolvedValue({
      items: [
        base,
        { ...base, id: 'r2', username: 'زبون استعمل', status: 'redeemed', redemption: { orderId: 'o1', amount: 1000, usedAt: '2026-12-04T10:00:00.000Z' } },
        { ...base, id: 'r3', username: 'زبون فاته', status: 'expired', birthdayOn: '2026-11-01' },
      ],
      total: 3,
      page: 1,
      limit: 10,
      summary: { available: 1, redeemed: 1, expired: 1 },
    })
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConfigProvider direction="rtl">
          <AntApp>
            <BirthdayRewards />
          </AntApp>
        </ConfigProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('متاحة: 1')).toBeInTheDocument()
    expect(screen.getByText('استُعملت: 1')).toBeInTheDocument()
    expect(screen.getByText('انتهت: 1')).toBeInTheDocument()
    expect(screen.getAllByText('زبون استعمل').length).toBeGreaterThan(0)
    expect(screen.getAllByText('انتهت بلا استعمال').length).toBeGreaterThan(0)
  })
})
