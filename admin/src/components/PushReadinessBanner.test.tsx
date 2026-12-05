import { describe, expect, it } from 'vitest'
import { pushReachNotice, pushReadinessText } from '../utils/pushNotices'

describe('pushReadinessText (STEP 95)', () => {
  it('not configured → warning naming the missing variables (names only)', () => {
    const text = pushReadinessText({
      configured: false,
      provider: null,
      reason: 'PUSH_PROVIDER=fcm ينقصه: FCM_PROJECT_ID',
      devices: 0,
    })
    expect(text.type).toBe('warning')
    expect(text.description).toContain('لا يصل إلى أيّ هاتف')
    expect(text.description).toContain('FCM_PROJECT_ID')
  })

  it('console provider (dev) is not real delivery', () => {
    expect(pushReadinessText({ configured: true, provider: 'console', delivers: false, devices: 0 }).type).toBe('warning')
  })

  it('fcm → shows the Firebase project so staging/prod mix-ups are visible', () => {
    const text = pushReadinessText({
      configured: true,
      provider: 'fcm',
      delivers: true,
      projectId: 'otaku-galaxy-staging',
      devices: 0,
    })
    expect(text.type).toBe('success')
    expect(text.description).toContain('otaku-galaxy-staging')
  })
})

describe('test mode (STEP 99)', () => {
  it('fcm in test_accounts mode is a warning, never «configured» success, and gives the count only', () => {
    const text = pushReadinessText({
      configured: true,
      provider: 'fcm',
      delivers: true,
      projectId: 'otaku-galaxy-prod',
      customerAudience: 'test_accounts',
      testAccounts: 2,
      devices: 0,
    })
    expect(text.type).toBe('warning')
    expect(text.message).toContain('وضع الاختبار')
    expect(text.description).toContain('otaku-galaxy-prod')
    expect(text.description).toContain('2')
  })

  it('the audience preview says only test accounts get the push', () => {
    const notice = pushReachNotice({
      recipients: 40,
      push: {
        configured: true,
        delivers: true,
        provider: 'fcm',
        withDevice: 30,
        eligible: 1,
        customerAudience: 'test_accounts',
        testAccounts: 1,
      },
    })
    expect(notice?.type).toBe('warning')
    expect(notice?.message).toContain('حسابات الاختبار')
    expect(notice?.message).toContain('1 من 40')
  })

  it('all mode keeps the previous texts', () => {
    expect(
      pushReadinessText({ configured: true, provider: 'fcm', delivers: true, customerAudience: 'all', devices: 0 }).type,
    ).toBe('success')
  })
})
