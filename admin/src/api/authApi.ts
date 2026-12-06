import { ENDS_OWN_SESSION, get, post } from './client'
import type { LoginResult, PublicUser } from '../types/api'

export async function login(phone: string, password: string): Promise<LoginResult> {
  return post<LoginResult>('/auth/login', { phone, password })
}

export async function fetchMe(): Promise<PublicUser> {
  const body = await get<{ user: PublicUser }>('/auth/me')
  return body.user
}
/** المهلة القصوى لإبطال الجلسة على الخادم — الخروج المحلي لا ينتظر أكثر. */
export const LOGOUT_TIMEOUT_MS = 3000

/**
 * خروج هذا المتصفّح من الخادم (STEP 94) — يُبطل جلسته وحدها؛ متصفّحات المسؤول
 * الأخرى تبقى. أفضلُ جهد: يرمي عند أي فشل، والمستدعي يمسح الجلسة المحلية مهما حدث.
 */
export async function endServerSession(): Promise<void> {
  await post<{ loggedOut: true; revoked: boolean }>('/auth/logout', undefined, {
    ...ENDS_OWN_SESSION,
    timeout: LOGOUT_TIMEOUT_MS,
  })
}
