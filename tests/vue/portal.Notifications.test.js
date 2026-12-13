/**
 * R163：通知点击兼容存量 /portal 前缀，新数据统一使用 vue-router 内部路径。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  list: vi.fn(),
  unreadCount: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
  error: vi.fn()
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key) => key,
    locale: { value: 'zh-CN' }
  })
}))

vi.mock('element-plus', () => ({
  ElMessage: { error: mocks.error }
}))

vi.mock('@portal/api/notifications.js', () => ({
  notificationAPI: {
    list: mocks.list,
    unreadCount: mocks.unreadCount,
    markRead: mocks.markRead,
    markAllRead: mocks.markAllRead
  }
}))

const Notifications = (await import('@portal/views/Notifications.vue')).default

async function mountAndOpen (link) {
  mocks.list.mockResolvedValue({
    data: {
      data: {
        notifications: [{
          id: 7,
          type: 'order_status',
          data: { order_no: 'SO-7', status: 'shipped' },
          link,
          is_read: false,
          created_at: '2026-01-01T00:00:00.000Z'
        }],
        total: 1
      }
    }
  })
  const wrapper = mount(Notifications)
  await flushPromises()
  const button = wrapper.findAll('button').find((item) => item.text() === 'notifications.viewDetail')
  expect(button).toBeDefined()
  await button.trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.unreadCount.mockResolvedValue({ data: { data: { unread: 1 } } })
  mocks.markRead.mockResolvedValue({ data: { success: true } })
  mocks.markAllRead.mockResolvedValue({ data: { success: true } })
})

describe('R163 Notifications.open', () => {
  it.each([
    ['/portal/orders/23', '/orders/23', '存量订单链接剥离一个 /portal 前缀'],
    ['/profile?tab=points', '/profile?tab=points', '新内部链接原样跳转并保留 query'],
    ['/portal/portal/orders/23', '/portal/orders/23', '重复前缀只剥离开头一个']
  ])('%s → %s（%s）', async (link, expected) => {
    await mountAndOpen(link)
    expect(mocks.markRead).toHaveBeenCalledWith(7)
    expect(mocks.push).toHaveBeenCalledWith(expected)
  })
})
