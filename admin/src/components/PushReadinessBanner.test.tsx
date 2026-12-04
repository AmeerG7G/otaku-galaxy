import { describe, expect, it } from 'vitest'
import { pushReadinessText } from '../utils/pushNotices'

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
