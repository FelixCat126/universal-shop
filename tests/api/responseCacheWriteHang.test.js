/** R161 反向故障：缓存写悬挂不能拖死同 key 的业务请求。 */
import { describe, it, expect, vi } from 'vitest'
import express from 'express'
import request from 'supertest'

const store = vi.hoisted(() => ({
  get: vi.fn(async () => null),
  set: vi.fn(() => new Promise(() => {})),
  delete: vi.fn(async () => {}),
  clear: vi.fn(async () => {})
}))
vi.mock('@server/utils/sharedState.js', () => ({
  createSharedStore: () => store
}))
const { cacheGet } = await import('@server/utils/responseCache.js')

describe('responseCache write hang', () => {
  it('set 永不返回时 follower 也在有界时间内走业务 handler', async () => {
    const app = express()
    let calls = 0
    app.get('/hang', cacheGet({ ttlMs: 1000 }), (req, res) => {
      calls++
      res.json({ success: true, data: { calls } })
    })

    const first = await request(app).get('/hang')
    expect(first.status).toBe(200)
    expect(calls).toBe(1)

    const started = Date.now()
    const second = await request(app).get('/hang')
    const elapsed = Date.now() - started
    expect(second.status).toBe(200)
    expect(calls, 'follower 等不到缓存写完成时必须自行执行，不能永久等待').toBe(2)
    expect(elapsed, '等待必须有上限，不能退化成永久阻塞').toBeLessThan(1500)
  }, 5000)
})
