import { describe, it, expect, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import { cacheGet, clearResponseCache } from '@server/utils/responseCache.js'

function deferred () {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

beforeEach(async () => {
  await clearResponseCache()
})

describe('R161 cacheGet 同 key miss 合并', () => {
  it('50 个并发 miss 只有一个 leader 执行 next，响应一致且随后可命中缓存', async () => {
    const app = express()
    const gate = deferred()
    const entered = deferred()
    let callCount = 0

    app.get('/coalesced', cacheGet({ ttlMs: 1000 }), async (req, res) => {
      callCount++
      entered.resolve()
      await gate.promise
      res.json({ success: true, data: { callCount } })
    })

    const pending = Array.from({ length: 50 }, () =>
      request(app).get('/coalesced').then(response => response)
    )
    await entered.promise
    await new Promise(resolve => setImmediate(resolve))
    expect(callCount, 'leader 未结束时 follower 不能重复进入业务 handler').toBe(1)

    gate.resolve()
    const responses = await Promise.all(pending)
    expect(callCount).toBe(1)
    for (const response of responses) {
      expect(response.status).toBe(200)
      expect(response.body).toEqual({ success: true, data: { callCount: 1 } })
    }

    const cached = await request(app).get('/coalesced')
    expect(cached.status).toBe(200)
    expect(cached.headers['x-cache']).toBe('HIT')
    expect(cached.body).toEqual(responses[0].body)
    expect(callCount).toBe(1)
  })

  it('leader 抛错不写失败缓存，清掉合并状态后下一请求可以重试成功', async () => {
    const app = express()
    let callCount = 0
    let shouldFail = true

    app.get('/retry', cacheGet({ ttlMs: 1000 }), (req, res) => {
      callCount++
      if (shouldFail) throw new Error('leader failed')
      res.json({ success: true, data: { callCount } })
    })
    app.use((err, req, res, _next) => {
      res.status(500).json({ success: false, message: err.message })
    })

    const failed = await request(app).get('/retry')
    expect(failed.status).toBe(500)
    expect(failed.body.success).toBe(false)
    expect(callCount).toBe(1)

    shouldFail = false
    const retry = await request(app).get('/retry')
    expect(retry.status).toBe(200)
    expect(retry.body).toEqual({ success: true, data: { callCount: 2 } })
    expect(callCount, '失败响应若被缓存或 leader 未清除，这次不会重新执行').toBe(2)

    const cached = await request(app).get('/retry')
    expect(cached.status).toBe(200)
    expect(cached.headers['x-cache']).toBe('HIT')
    expect(cached.body).toEqual(retry.body)
    expect(callCount).toBe(2)
  })
})
