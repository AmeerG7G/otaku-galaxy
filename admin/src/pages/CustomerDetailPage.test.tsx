import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '../queryClient'

vi.setConfig({ testTimeout: 30_000 })

vi.mock('../api/customersApi', () => ({
  getCustomerDetail: vi.fn(),
  // [STEP 97] بطاقة الإشعارات الفورية — لها اختبارها (CustomerPushCard.test.tsx).
  getCustomerPush: vi.fn(() => new Promise(() => {})),
  setCustomerPassword: vi.fn(),
  deleteCustomer: vi.fn(),
}))
vi.mock('../api/pointsApi', () => ({ getCustomerPoints: vi.fn() }))
vi.mock('../hooks/useAdminProfile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/useAdminProfile')>()),
  useAdminProfile: vi.fn(() => ({ data: { isSuperAdmin: false } })),
}))

import { deleteCustomer, getCustomerDetail } from '../api/customersApi'
import { getCustomerPoints } from '../api/pointsApi'
import CustomerDetailPage from './CustomerDetailPage'
import { useAdminProfile } from '../hooks/useAdminProfile'
import type { AdminCustomerDetail } from '../types/customers'

/**
 * ملفّ الزبون: كل شيء من مكانٍ واحد — ولا سرّ فيه.
 */
function detail(overrides: Partial<AdminCustomerDetail> = {}): AdminCustomerDetail {
  return {
    profile: {
      id: 'u1',
      username: 'أمير',
      phone: '+9647701234567',
      gender: 'male',
      avatarUrl: null,
      isActive: true,
      isVerified: true,
      verifiedAt: '2026-09-02T00:00:00Z',
      preferredLanguage: 'ckb',
      isInternalAccount: false,
      createdAt: '2026-09-01T00:00:00Z',
    },
    points: { balance: 120, levelKey: 'explorer', levelNumber: 2, levelName: 'مستكشف المجرة', nextLevelKey: 'voyager', pointsToNextLevel: 130 },
    orders: {
      items: [{ id: 'o1234567-abcd', status: 'completed', total: 25000, createdAt: '2026-09-03T00:00:00Z', items: [{ productName: 'قبعة لوفي', quantity: 2 }] }],
      total: 1,
    },
    requests: [
      {
        id: 'req-9',
        kind: 'password_reset',
        status: 'pending',
        submitted: { phone: '+9647701234567', username: 'أمير', gender: 'male', levelKey: 'explorer' },
        account: null,
        match: { username: true, gender: true, level: true },
        adminNote: null,
        resolvedAt: null,
        resolvedBy: null,
        createdAt: '2026-09-04T00:00:00Z',
        updatedAt: '2026-09-04T00:00:00Z',
      },
    ],
    ...overrides,
  }
}

function renderPage(queryClient = createQueryClient({ retry: false })) {
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider direction="rtl">
        <AntApp>
          <MemoryRouter initialEntries={['/customers/u1']}>
            <Routes>
              <Route path="/customers/:id" element={<CustomerDetailPage />} />
              <Route path="/customers" element={<div>قائمة الزبائن</div>} />
            </Routes>
          </MemoryRouter>
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>,
  )
}

const ledger = {
  customer: { id: 'u1', username: 'أمير', phone: '+9647701234567', isActive: true, createdAt: '2026-09-01T00:00:00Z' },
  balance: 120,
  ledger: [
    { id: 'l1', label: 'نقاط شراء', amount: 120, reason: 'order_received' as const, orderId: 'o1234567-abcd', orderNumber: '10420', reviewId: null, balanceAfter: 120, createdAt: '2026-09-03T00:00:00Z' },
  ],
}

describe('ملفّ الزبون', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getCustomerDetail).mockResolvedValue(detail())
    vi.mocked(getCustomerPoints).mockResolvedValue(ledger)
  })

  it('[regression STEP 66] «رصيده ١٢٠ — من أين؟»: سجلّ النقاط في ملفّ الزبون نفسه', async () => {
    renderPage()
    const card = (await screen.findByTestId('customer-points-ledger')) as HTMLElement
    expect(await within(card).findByText('نقاط شراء')).toBeInTheDocument()
    expect(within(card).getByText('+120')).toBeInTheDocument()
    expect(within(card).getByText(/#10420/)).toBeInTheDocument()
    expect(getCustomerPoints).toHaveBeenCalledWith('u1')
  })

  it('الهوية والنقاط والمستوى والطلبات وطلبات الحساب من مكانٍ واحد', async () => {
    renderPage()
    expect(await screen.findByText('07701234567')).toBeInTheDocument()
    expect(screen.getByText('مستكشف المجرة')).toBeInTheDocument()
    expect(screen.getByText('الكردية (سوراني)')).toBeInTheDocument()
    expect(screen.getByText('مفعَّل')).toBeInTheDocument()
    expect(screen.getByText(/قبعة لوفي ×2/)).toBeInTheDocument()
    expect(screen.getByText('إعادة تعيين كلمة المرور')).toBeInTheDocument()
  })

  it('[CRITICAL] طلب إعادة تعيين معلَّق يُنبَّه إليه مع ما أُرسل للمقارنة', async () => {
    renderPage()
    const alert = (await screen.findByText(/لهذا الزبون طلب إعادة تعيين كلمة مرور قيد المراجعة/)).closest('.ant-alert') as HTMLElement
    expect(within(alert).getByText(/المستوى explorer/)).toBeInTheDocument()
  })

  it('زرّ «تغيير كلمة مرور الزبون» موجود — ولا كلمة ولا تجزئة معروضة', async () => {
    renderPage()
    expect(await screen.findByText('تغيير كلمة مرور الزبون')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/password_hash|passwordHash|\$2[aby]\$/)
  })

  it('حساب غير مفعَّل يُعرض «بانتظار الموافقة»', async () => {
    vi.mocked(getCustomerDetail).mockResolvedValue(
      detail({ profile: { ...detail().profile, isVerified: false, verifiedAt: null }, requests: [] }),
    )
    renderPage()
    expect(await screen.findByText('بانتظار الموافقة')).toBeInTheDocument()
    expect(screen.queryByText(/قيد المراجعة/)).not.toBeInTheDocument()
  })
})

/**
 * تزامن الجنس مع التطبيق في ملفّ الزبون: «تحديث» وإعادة الفتح يقرآن من
 * الخادم، فالقيمة الجديدة تحلّ محلّ القديمة ولا تبقى في الذاكرة.
 */
describe('ملفّ الزبون — تزامن الجنس', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getCustomerPoints).mockResolvedValue(ledger)
  })

  const genderCell = () => {
    const label = screen.getByText('الجنس')
    return label.closest('.ant-descriptions-item')! as HTMLElement
  }

  it('[CRITICAL] «تحديث» بعد تغيير الزبون لجنسه يعرض «أنثى» بدل «ذكر»', async () => {
    vi.mocked(getCustomerDetail).mockResolvedValue(detail())
    renderPage()
    await screen.findByText('الجنس')
    expect(within(genderCell()).getByText('ذكر')).toBeInTheDocument()

    vi.mocked(getCustomerDetail).mockResolvedValue(
      detail({ profile: { ...detail().profile, gender: 'female' } }),
    )
    await userEvent.setup().click(screen.getByRole('button', { name: /تحديث/ }))
    await waitFor(() => expect(within(genderCell()).getByText('أنثى')).toBeInTheDocument())
    expect(within(genderCell()).queryByText('ذكر')).not.toBeInTheDocument()
  })

  it('إعادة فتح الملفّ تعيد الجلب من الخادم', async () => {
    const queryClient = createQueryClient({ retry: false })
    vi.mocked(getCustomerDetail).mockResolvedValue(detail())
    const first = renderPage(queryClient)
    await screen.findByText('الجنس')
    const fetchesBefore = vi.mocked(getCustomerDetail).mock.calls.length
    first.unmount()

    vi.mocked(getCustomerDetail).mockResolvedValue(
      detail({ profile: { ...detail().profile, gender: 'female' } }),
    )
    renderPage(queryClient)
    await waitFor(() =>
      expect(vi.mocked(getCustomerDetail).mock.calls.length).toBeGreaterThan(fetchesBefore),
    )
    await waitFor(() => expect(within(genderCell()).getByText('أنثى')).toBeInTheDocument())
  })
})

describe('سلامة الحساب (D5 + D2)', () => {
  it('[CRITICAL] حسابٌ له جنس: يُعرض الجنس ولا زرّ إكمال؛ حسابٌ قديم بلا جنس: زرّ «إكمال جنس الحساب» لا فئةٌ ثالثة', async () => {
    vi.mocked(getCustomerDetail).mockResolvedValue(detail())
    vi.mocked(getCustomerPoints).mockResolvedValue({ balance: 0, entries: [] } as never)
    const first = renderPage()
    expect(await screen.findByText('ذكر')).toBeInTheDocument()
    expect(screen.queryByText('إكمال جنس الحساب')).not.toBeInTheDocument()
    // غير الأعلى لا يرى تعليم الحساب الداخلي.
    expect(screen.queryByText('تعليمه حساباً داخلياً')).not.toBeInTheDocument()
    first.unmount()

    vi.mocked(getCustomerDetail).mockResolvedValue(detail({ profile: { ...detail().profile, gender: null } }))
    renderPage()
    expect(await screen.findByText('إكمال جنس الحساب')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/غير محدد|لم يُحدَّد|مجهول/)
  })

  it('[SECURITY] تعليم الحساب داخلياً للمسؤول الأعلى وحده', async () => {
    vi.mocked(getCustomerDetail).mockResolvedValue(detail())
    vi.mocked(getCustomerPoints).mockResolvedValue({ balance: 0, entries: [] } as never)
    vi.mocked(useAdminProfile).mockReturnValue({ data: { isSuperAdmin: true } } as never)
    renderPage()
    expect(await screen.findByText('تعليمه حساباً داخلياً')).toBeInTheDocument()
    vi.mocked(useAdminProfile).mockReturnValue({ data: { isSuperAdmin: false } } as never)
  })

  it('[SECURITY] «حذف الحساب» للمسؤول الأعلى وحده', async () => {
    renderPage()
    expect(await screen.findByText('الهوية')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /حذف الحساب/ })).toBeNull()
  })

  it('حذف الحساب: يتطلّب كلمة مرور المسؤول، يُرسل السبب، ثم يعود إلى قائمة الزبائن', async () => {
    vi.mocked(useAdminProfile).mockReturnValue({ data: { isSuperAdmin: true } } as never)
    vi.mocked(deleteCustomer).mockResolvedValue({ reference: 'DEL-ABCDEFGHJK', deletedAt: '2026-12-14T00:00:00Z', retainedOrders: 1 })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: /حذف الحساب/ }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: /حذف نهائي/ })
    expect(confirm).toBeDisabled()
    await user.type(within(dialog).getByLabelText('كلمة مرور المسؤول'), 'admin-secret')
    await user.type(within(dialog).getByLabelText('السبب'), 'طلب عبر واتساب')
    await user.click(confirm)
    await waitFor(() =>
      expect(deleteCustomer).toHaveBeenCalledWith('u1', { password: 'admin-secret', reason: 'طلب عبر واتساب' }),
    )
    expect(await screen.findByText('قائمة الزبائن')).toBeInTheDocument()
    vi.mocked(useAdminProfile).mockReturnValue({ data: { isSuperAdmin: false } } as never)
  })

  it('حذفٌ مرفوض (طلب قيد التنفيذ): تظهر رسالة الخادم ويبقى الملفّ', async () => {
    vi.mocked(useAdminProfile).mockReturnValue({ data: { isSuperAdmin: true } } as never)
    vi.mocked(deleteCustomer).mockRejectedValue(new Error('لا يمكن حذف الحساب وله طلبٌ قيد التنفيذ'))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: /حذف الحساب/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('كلمة مرور المسؤول'), 'admin-secret')
    await user.click(within(dialog).getByRole('button', { name: /حذف نهائي/ }))
    expect(await screen.findByText(/وله طلبٌ قيد التنفيذ/)).toBeInTheDocument()
    expect(screen.queryByText('قائمة الزبائن')).toBeNull()
    vi.mocked(useAdminProfile).mockReturnValue({ data: { isSuperAdmin: false } } as never)
  })
})
