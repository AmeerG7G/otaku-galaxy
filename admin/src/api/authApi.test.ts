import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios'
import { client, get } from './client'
import { endServerSession, LOGOUT_TIMEOUT_MS } from './authApi'
import { useAuthStore } from '../stores/authStore'

/**
 * خروج المتصفّح من الخادم (STEP 94) على السلك — بعميل اللوحة الحقيقي ومعترضاته.
 */
type Reply = (config: InternalAxiosRequestConfig) => Promise<unknown>
const seen: InternalAxiosRequestConfig[] = []
const originalAdapter = client.defaults.adapter

function replyWith(reply: Reply) {
  client.defaults.adapter = async (config) => {
    seen.push(config)
    return reply(config) as never
  }
}

const failure = (status: number, code: string) => (config: InternalAxiosRequestConfig) =>
  Promise.reject(
    new AxiosError('x', String(status), config, null, {
      status,
      statusText: '',
      headers: {},
      config,
      data: { success: false, data: null, message: 'x', error: { code } },
    }),
  )

beforeEach(() => {
  seen.length = 0
  useAuthStore.setState({ token: 'browser-session', user: null })
})
afterEach(() => {
  client.defaults.adapter = originalAdapter
})

describe('endServerSession', () => {
  it('[CRITICAL] POST /auth/logout بتوكن هذا المتصفّح وبمهلة قصيرة — والخروج المكرَّر نجاح', async () => {
    replyWith(async (config) => ({
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: { success: true, data: { loggedOut: true, revoked: false }, message: 'تم' },
    }))
    await endServerSession()
    expect(seen).toHaveLength(1)
    expect(seen[0]!.method).toBe('post')
    expect(seen[0]!.url).toBe('/auth/logout')
    expect(AxiosHeaders.from(seen[0]!.headers).get('Authorization')).toBe('Bearer browser-session')
    expect(seen[0]!.timeout).toBe(LOGOUT_TIMEOUT_MS)
    expect(LOGOUT_TIMEOUT_MS).toBeLessThanOrEqual(3000)
    // لا ترويسة مخصّصة تطلق طلب CORS تمهيدياً.
    expect(Object.keys(AxiosHeaders.from(seen[0]!.headers).toJSON()).filter((h) => h.toLowerCase().startsWith('x-'))).toEqual([])
  })

  it('[CRITICAL] ٤٠١ من الخروج يُرمى للمستدعي ولا يمسح الجلسة ولا يحوّل بنفسه — و٤٠١ عادي يمسحها', async () => {
    replyWith(failure(401, 'UNAUTHORIZED'))
    await expect(endServerSession()).rejects.toMatchObject({ status: 401 })
    expect(useAuthStore.getState().token).toBe('browser-session')

    // ضابط: الطلب العادي بالردّ نفسه ما يزال يُنهي الجلسة.
    await expect(get('/admin/stats')).rejects.toMatchObject({ status: 401 })
    expect(useAuthStore.getState().token).toBeNull()
  })

  it('بلا شبكة: يُرمى خطأ — والمسح للمستدعي', async () => {
    replyWith((config) => Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK', config)))
    await expect(endServerSession()).rejects.toBeTruthy()
    expect(useAuthStore.getState().token).toBe('browser-session')
  })
})
