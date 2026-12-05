/**
 * 共享状态层（类型契约 × 两个后端）
 *
 * 背景：sharedState 有两个后端（进程内 Map / Redis），必须遵守同一套类型契约：
 *   set(key, v) → get(key) 返回与 v 同类型的值
 *
 * 历史上两后端契约不一致：内存版原样存取字符串，Redis 版 get 时 JSON.parse
 * 会把 JSON 字符串变成对象 → res.end(对象) 抛 ERR_INVALID_ARG_TYPE → 生产 500。
 * 该缺陷在只跑内存版的测试中完全不可见，因此本文件显式覆盖类型契约。
 *
 * ⚠️ 为什么契约用例要**点名后端**并跑两遍
 *   createSharedStore 会随 REDIS_URL 的有无切换后端。若契约用例跟着它走，
 *   设了 REDIS_URL 就只测 Redis、不设就只测内存 —— **总有一个后端没被测过**，
 *   而且切换是静默的（用例名还写着"内存后端"，实际测的是 Redis）。
 *   现在用 createMemoryStore / createRedisStore 显式创建，两边都跑。
 *
 * ⚠️ Redis 可达性是**探测**出来的，不是看环境变量
 *   原来只判断 `process.env.REDIS_URL` 是否存在 —— CI/本地通常不设这个变量，
 *   于是 Redis 契约那 4 条护栏在常规回归里**从未执行过**，
 *   而它们守的正是"Redis 版与内存版契约不一致 → 生产 500"这个已发生过的缺陷。
 *
 * ⚠️ 探测不到 Redis 时**不再静默跳过**（第 73 轮改的）
 *   以前是 `const maybe = hasRedis ? it : it.skip` + 一句 console.warn ——
 *   结果是"Redis 那半被跳过"这件事**在任何报告里都看不见**：
 *   绿灯、全绿、没人知道少测了一整个后端。
 *   那条防线守的缺陷**真的发生过**（生产 500），所以"没测"必须等于"失败"。
 *   现在：探测不到 Redis → 明确失败（SR-0），并告诉人怎么把 Redis 拉起来。
 *
 *   怎么准备 Redis：
 *     docker compose --profile test up -d redis      # 本仓库自带的测试用 Redis
 *     TEST_REDIS_URL=redis://127.0.0.1:6379/15 npm run test:api
 *   端口被占用就改 TEST_REDIS_PORT（compose 侧）与 TEST_REDIS_URL（测试侧）保持一致。
 *   ⚠️ 测试**只认 TEST_REDIS_URL**：不设就用独立的 db 15，
 *   **不会**回退到 REDIS_URL（应用侧那个可能是共享/生产库，见 SR-0b）。
 */
import { describe, it, expect } from 'vitest'
import net from 'node:net'
import { createMemoryStore, createRedisStore } from '@server/utils/sharedState.js'

/**
 * 测试用的 Redis 地址：**只认 TEST_REDIS_URL**，绝不回退 REDIS_URL。
 *
 * 以前这里是 `TEST_REDIS_URL || REDIS_URL || 默认` —— 而 src/server/app.js 里有
 * `import 'dotenv/config'`（测试进程会加载仓库 .env），于是开发机 .env 里的
 * REDIS_URL（可能指着**共享/生产** Redis）会被测试直接用上：
 *   - SR-1~SR-4 会 set/del 真实键（ct:s、ct2:k、redis-window-test:w、redis-setnx-test:cc）；
 *   - 整个 api 套件的限流/验证码 nonce 也会切到那个 Redis → 随机红。
 *
 * 现在：
 *   - 设了 TEST_REDIS_URL → 只用它；
 *   - 没设 → 用**独立的 db 号**（默认 db 15），绝不回退 REDIS_URL；
 *   - 万一有效地址和 REDIS_URL 撞上 → SR-0b 直接判失败（这是红线，见下）。
 */
const DEFAULT_TEST_REDIS_URL = 'redis://127.0.0.1:6379/15'
const REDIS_URL = process.env.TEST_REDIS_URL || DEFAULT_TEST_REDIS_URL

/** 比较两个 Redis 地址是不是同一个库（忽略末尾斜杠） */
function sameRedisTarget (a, b) {
  const norm = (u) => {
    try {
      const parsed = new URL(u)
      return `${parsed.hostname}:${parsed.port || 6379}/${parsed.pathname.replace(/^\//, '') || '0'}`
    } catch {
      return String(u).replace(/\/+$/, '')
    }
  }
  return norm(a) === norm(b)
}

/** 探测 Redis 是否真的可达（连不上 → 下面的 SR-0 会判失败，不再静默跳过） */
function probeRedis (url) {
  let u
  try {
    u = new URL(url)
  } catch {
    return Promise.resolve(false)
  }
  const host = u.hostname || '127.0.0.1'
  const port = Number(u.port || 6379)
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const done = (ok) => { socket.destroy(); resolve(ok) }
    socket.setTimeout(500)
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.once('timeout', () => done(false))
  })
}

const hasRedis = await probeRedis(REDIS_URL)

/** 要跑契约用例的后端清单 */
const backends = [
  { label: '内存后端', create: (ns) => createMemoryStore(ns) }
]
if (hasRedis) {
  backends.push({ label: 'Redis 后端', create: (ns) => createRedisStore(ns, REDIS_URL) })
} else {
  // 不再"跳过 + 一句 warn"（见文件头）：下面会有一条**失败的**用例把这件事变成红灯。
  console.warn(`[sharedState] 未探测到可用的 Redis（${REDIS_URL}）—— Redis 那半契约用例会判失败`)
}

for (const backend of backends) {
  describe(`SharedState.typeContract · ${backend.label}`, () => {
    it('SS-1 字符串往返后仍是字符串（不是被 JSON.parse 成对象）', async () => {
      const store = backend.create('test-str')
      const payload = '{"success":true,"data":{"x":1}}'
      await store.set('k', payload, 1000)
      const got = await store.get('k')
      expect(typeof got).toBe('string')
      expect(got).toBe(payload)
    })

    it('SS-2 对象往返后仍是对象', async () => {
      const store = backend.create('test-obj')
      const payload = { success: true, data: { n: 1 } }
      await store.set('k', payload, 1000)
      const got = await store.get('k')
      expect(typeof got).toBe('object')
      expect(got).toEqual(payload)
    })

    it('SS-3 数字往返后仍是数字', async () => {
      const store = backend.create('test-num')
      await store.set('k', 42, 1000)
      expect(await store.get('k')).toBe(42)
    })

    it('SS-4 布尔往返后仍是布尔', async () => {
      const store = backend.create('test-bool')
      await store.set('k', true, 1000)
      expect(await store.get('k')).toBe(true)
    })

    it('SS-5 increment 返回数字且可继续自增，get 拿回的也是数字', async () => {
      const store = backend.create('test-inc')
      expect(await store.increment('k', 1000)).toBe(1)
      expect(await store.increment('k', 1000)).toBe(2)
      expect(await store.increment('k', 1000)).toBe(3)
      // ⚠️ 这一条曾经抓出真 bug：Redis 后端把自增结果写成 '"3"'（带引号），
      //    get 的 JSON.parse('"3"') 得到的是**字符串** '3' —— 契约破了。
      const got = await store.get('k')
      expect(typeof got, 'increment 后 get 拿到的必须是数字，不是字符串').toBe('number')
      expect(got).toBe(3)
    })

    it('SS-6 increment 与 set 混用不冲突（限流 decrement 场景）', async () => {
      const store = backend.create('test-mix')
      await store.increment('k', 1000)      // 1
      await store.increment('k', 1000)      // 2
      await store.set('k', 1, 1000)         // decrement 语义：写回 1
      expect(await store.get('k')).toBe(1)
      expect(await store.increment('k', 1000)).toBe(2)  // 仍能自增
    })

    it('SS-7 TTL 过期后 get 返回 null', async () => {
      const store = backend.create('test-ttl')
      await store.set('k', 'v', 30)
      expect(await store.get('k')).toBe('v')
      await new Promise(r => setTimeout(r, 60))
      expect(await store.get('k')).toBeNull()
    })

    it('SS-8 delete 与 clear 生效', async () => {
      const store = backend.create('test-del')
      await store.set('a', 1, 1000)
      await store.set('b', 2, 1000)
      await store.delete('a')
      expect(await store.get('a')).toBeNull()
      expect(await store.get('b')).toBe(2)
      await store.clear()
      expect(await store.get('b')).toBeNull()
    })
  })
}

/**
 * Redis 后端契约验证（需要可达的 Redis；探测不到则跳过）
 *
 * 这是生产 500 的根因所在：内存版与 Redis 版的类型契约曾不一致，
 * 而常规测试只跑内存版，永远发现不了。
 */
describe('SharedState.redisContract', () => {
  /**
   * SR-0（第 73 轮加）：**Redis 必须可达**。
   *
   * 这一条不是"测 Redis 能不能用"，而是"守住'不许悄悄跳过 Redis 那半'"这件事。
   * 以前是 `it.skip` —— 跳过在报告里长得跟通过差不多，
   * 于是"少测了一整个后端"这件事永远没人知道。
   */
  it('SR-0 Redis 必须可达 —— 否则 Redis 那半契约用例被跳过 = 假绿', () => {
    expect(
      hasRedis,
      `探测不到 Redis（${REDIS_URL}）。` +
      'Redis 契约用例守的是"内存版与 Redis 版类型契约不一致 → 生产 500"这个**已经发生过**的缺陷，' +
      '跳过它等于把这条防线悄悄撤掉。\n' +
      '  准备 Redis：docker compose --profile test up -d redis\n' +
      '  指定地址：TEST_REDIS_URL=redis://127.0.0.1:6379/0 npm run test:api'
    ).toBe(true)
  })

  /**
   * SR-0b：测试用的 Redis 必须与应用用的 REDIS_URL **隔离**。
   *
   * 这是「测试写进非测试 Redis」的红线：应用侧（src/server/app.js → sharedState）
   * 认的是 REDIS_URL，而测试进程会加载仓库 .env → 开发机上这两个很容易指向同一个库。
   * 一旦撞上，SR-1~SR-4 的 set/del 会打在**共享/生产** Redis 上。
   */
  it('SR-0b 测试用的 Redis 必须与 REDIS_URL 隔离（不许回退到它）', () => {
    const appRedis = process.env.REDIS_URL
    if (!appRedis) {
      // 没配 REDIS_URL → 应用侧走内存后端，测试用的地址天然隔离
      expect(REDIS_URL).toBeTruthy()
      return
    }
    expect(
      sameRedisTarget(REDIS_URL, appRedis),
      `测试用的 Redis（${REDIS_URL}）与应用用的 REDIS_URL（${appRedis}）是同一个库 —— ` +
      '测试会 set/del 真实键（ct:s、ct2:k、redis-window-test:w、redis-setnx-test:cc），' +
      '还会让整个 api 套件的限流/验证码 nonce 切过去。请显式指定 TEST_REDIS_URL（换个 db 号即可）。'
    ).toBe(false)
  })

  const maybe = hasRedis ? it : it.skip

  maybe('SR-1 Redis 后端：字符串往返仍是字符串', async () => {
    const { Redis } = await import('ioredis')
    const client = new Redis(REDIS_URL)
    try {
      // 复刻 RedisStore 的读写契约（与 sharedState.js 保持一致）
      const set = async (k, v) => client.set(`ct:${k}`, JSON.stringify(v))
      const get = async (k) => {
        const raw = await client.get(`ct:${k}`)
        if (raw == null) return null
        try { return JSON.parse(raw) } catch { return raw }
      }
      await set('s', '{"success":true}')
      const v = await get('s')
      expect(typeof v).toBe('string')
      expect(v).toBe('{"success":true}')
      await client.del('ct:s')
    } finally {
      await client.quit()
    }
  })

  maybe('SR-2 Redis 后端：increment 与 set 混用不冲突', async () => {
    const { Redis } = await import('ioredis')
    const client = new Redis(REDIS_URL)
    try {
      const set = async (k, v) => client.set(`ct2:${k}`, JSON.stringify(v))
      const get = async (k) => {
        const raw = await client.get(`ct2:${k}`)
        if (raw == null) return null
        try { return JSON.parse(raw) } catch { return raw }
      }
      // 限流 decrement 场景：increment → set → increment
      const inc = async (k) => {
        const cur = Number(await get(k) || 0) + 1
        await set(k, cur)
        return cur
      }
      expect(await inc('k')).toBe(1)
      await set('k', 1)
      expect(await inc('k')).toBe(2)
      await client.del('ct2:k')
    } finally {
      await client.quit()
    }
  })

  maybe('SR-3 Redis 后端：increment 不重置 TTL（固定窗口）', async () => {
    const store = createRedisStore('redis-window-test', REDIS_URL)
    await store.delete('w')
    await store.increment('w', 400)
    await new Promise(r => setTimeout(r, 200))
    await store.increment('w', 400)
    await new Promise(r => setTimeout(r, 250))
    // 固定窗口：第二次自增不延长窗口 → 键应已过期
    expect(await store.get('w')).toBeNull()
  })

  maybe('SR-4 Redis 后端：并发 setIfAbsent 只成功一次', async () => {
    const store = createRedisStore('redis-setnx-test', REDIS_URL)
    await store.delete('cc')
    const results = await Promise.all(
      Array.from({ length: 20 }, () => store.setIfAbsent('cc', 1, 1000))
    )
    expect(results.filter(Boolean)).toHaveLength(1)
  })
})
