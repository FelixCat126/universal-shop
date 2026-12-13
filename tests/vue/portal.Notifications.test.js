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

describe('R177 Notifications 视觉与可访问性', () => {
  it('已读/未读卡片层次清晰，时间语义化，详情链接保留 44px 热区', async () => {
    const createdAt = '2026-01-01T00:00:00.000Z'
    mocks.list.mockResolvedValue({
      data: {
        data: {
          notifications: [
            { id: 1, type: 'system', data: { message: ' unread ' }, is_read: false, created_at: createdAt, link: '/orders/1' },
            { id: 2, type: 'system', data: { message: ' read ' }, is_read: true, created_at: createdAt, link: '/orders/2' }
          ],
          total: 2
        }
      }
    })
    const wrapper = mount(Notifications)
    await flushPromises()

    const cards = wrapper.findAll('.notification-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].attributes('data-read')).toBe('false')
    expect(cards[0].classes()).toContain('notification-card--unread')
    expect(cards[0].get('.notification-title').classes()).toContain('font-semibold')
    expect(cards[1].attributes('data-read')).toBe('true')
    expect(cards[1].classes()).toContain('notification-card--read')
    expect(cards[1].get('.notification-title').classes()).toContain('font-medium')

    const time = cards[0].get('time.notification-time')
    expect(time.attributes('datetime')).toBe(createdAt)
    expect(time.text().trim()).not.toBe('')
    const detailLinks = wrapper.findAll('.notification-detail-link')
    expect(detailLinks).toHaveLength(1)
    expect(detailLinks[0].classes()).toContain('min-h-[44px]')
    wrapper.unmount()
  })

  it('空态使用独立卡片和装饰性图标', async () => {
    mocks.list.mockResolvedValue({ data: { data: { notifications: [], total: 0 } } })
    mocks.unreadCount.mockResolvedValue({ data: { data: { unread: 0 } } })
    const wrapper = mount(Notifications)
    await flushPromises()

    const empty = wrapper.get('.notifications-empty')
    expect(empty.text()).toContain('notifications.empty')
    expect(empty.get('svg').attributes('aria-hidden')).toBe('true')
    wrapper.unmount()
  })
})

describe('R199 Notifications 全部已读按钮', () => {
  it('零未读时按钮仍常显但禁用，点击不会发空请求', async () => {
    mocks.list.mockResolvedValue({ data: { data: { notifications: [], total: 0 } } })
    mocks.unreadCount.mockResolvedValue({ data: { data: { unread: 0 } } })
    const wrapper = mount(Notifications)
    await flushPromises()

    const button = wrapper.get('[data-testid="notifications-mark-all-read"]')
    expect(button.text()).toBe('notifications.markAllRead')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.classes()).toEqual(expect.arrayContaining([
      'disabled:cursor-not-allowed',
      'disabled:bg-slate-100',
      'disabled:opacity-60'
    ]))

    await button.trigger('click')
    await flushPromises()
    expect(mocks.markAllRead).not.toHaveBeenCalled()
    expect(mocks.list).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('有未读时按钮可用并调用一次全部已读', async () => {
    mocks.list.mockResolvedValue({ data: { data: { notifications: [], total: 0 } } })
    mocks.unreadCount.mockResolvedValue({ data: { data: { unread: 2 } } })
    const wrapper = mount(Notifications)
    await flushPromises()

    const button = wrapper.get('[data-testid="notifications-mark-all-read"]')
    expect(button.attributes('disabled')).toBeUndefined()
    await button.trigger('click')
    await flushPromises()
    expect(mocks.markAllRead).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})
