/**
 * R134：401 响应只能清理它实际携带的凭证对应的会话。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const { axiosInstance, clearAuth } = vi.hoisted(() => ({
  axiosInstance: {
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() }
    }
  },
  clearAuth: vi.fn()
}))

vi.mock('axios', () => ({
  default: { create: vi.fn(() => axiosInstance) }
}))

vi.mock('@portal/stores/user.js', () => ({
  useUserStore: () => ({ clearAuth })
}))

vi.mock('@portal/i18n/index.js', () => ({
  resolveLocale: (locale) => locale || 'zh-CN'
}))

await import('@portal/api/index.js')

const responseHandlers = axiosInstance.interceptors.response.use.mock.calls
const onResponseError = responseHandlers[responseHandlers.length - 1][1]

const unauthorized = (authorization) => ({
  config: {
    url: '/users/profile',
    headers: { Authorization: authorization }
  },
  response: { status: 401, data: { message: 'unauthorized' } }
})

beforeEach(() => {
  localStorage.clear()
  clearAuth.mockReset()
  window.history.pushState({}, '', '/login')
})

describe('R134 api 401 认证竞态', () => {
  it('旧 token A 的请求返回 401 时，不得清除新登录 token B', async () => {
    localStorage.setItem('token', 'tokenB')
    localStorage.setItem('user', JSON.stringify({ id: 2 }))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = unauthorized('Bearer tokenA')

    await expect(onResponseError(error)).rejects.toBe(error)

    expect(localStorage.getItem('token')).toBe('tokenB')
    expect(JSON.parse(localStorage.getItem('user'))).toEqual({ id: 2 })
    expect(clearAuth).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('当前 token 的请求返回 401 时，仍按原逻辑清理会话', async () => {
    localStorage.setItem('token', 'tokenA')
    localStorage.setItem('user', JSON.stringify({ id: 1 }))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = unauthorized('Bearer tokenA')

    await expect(onResponseError(error)).rejects.toBe(error)

    expect(localStorage.getItem('token')).toBeNull()
    expect(localStorage.getItem('user')).toBeNull()
    expect(clearAuth).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })
})
