import Redis from 'ioredis'

/**
 * 可选 Redis 的共享键值存储。
 * 默认使用进程内 Map（单实例开发/测试零依赖）；
 * 配置 REDIS_URL 后，限流、登录失败计数、验证码一次性 nonce、HTTP 缓存等自动切换为跨实例共享。
 */

let redisClient = null

/**
 * 原子自增 + 固定窗口 TTL（Redis 侧）
 *
 * KEYS[1] = 键，ARGV[1] = TTL 毫秒（0 表示不设过期）
 * 返回：新的计数值
 *
 * 关键点：键已存在时只更新值、不动 TTL —— 保证窗口从首次写入起算，
 * 与 MemoryStore 的 expiresAt 语义完全一致。
 */
const INCREMENT_LUA = `
local key = KEYS[1]
local ttl = tonumber(ARGV[1])
local raw = redis.call('GET', key)
local current = 0
if raw then
  -- 去掉 JSON 包装（值以 " 开头）
  if string.sub(raw, 1, 1) == '"' then
    raw = string.sub(raw, 2, string.len(raw) - 1)
  end
  current = tonumber(raw) or 0
end
current = current + 1

-- 固定窗口语义：窗口从「首次写入」起算，后续自增不得延长窗口。
-- 实现方式：先取剩余 TTL，再用「相同剩余 TTL」重写值。
-- 不能用 SET ... KEEPTTL（Redis 6+ 才有，生产版本不一定支持），
-- 也不能先 SET 再查 PTTL —— SET 已清掉 TTL，PTTL 恒为 -1，
-- 结果每次自增都重置窗口，固定窗口退化成滑动窗口（风控计数永不衰减）。
local pttl = -1
if ttl > 0 then
  pttl = redis.call('PTTL', key)
end

if ttl > 0 and pttl > 0 then
  -- 已有窗口：保留剩余 TTL 重写值
  -- ⚠️ 写回的格式必须与 RedisStore.set 一致：set 存的是 JSON.stringify(value)，
  --    数字 3 → '3'（**不带引号**）。这里若写成 '"' .. current .. '"'，
  --    get 的 JSON.parse('"3"') 会得到**字符串** '3' 而不是数字 3 ——
  --    increment 返回数字、get 返回字符串，类型契约就破了。
  --    （读取侧仍兼容带引号的旧值：上面的剥引号逻辑保留。）
  redis.call('SET', key, current, 'PX', pttl)
else
  -- 首次写入（或原本无 TTL）：设置完整窗口
  redis.call('SET', key, current, 'PX', ttl)
end
return current
`

/**
 * 原子「不存在才写入」：返回 1 表示写入成功（此前不存在），0 表示已存在
 * 用于一次性 nonce 的消费，避免 get-then-set 的 TOCTOU 竞态
 */
const SETNX_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', tonumber(ARGV[2]))
return 1
`

/**
 * 原子「字段值匹配才删除并返回」：
 * 一次性 OTP / 改密链接的消费必须一次完成比较与删除，不能 GET 后再 DEL
 * （两次 await 之间会让多个并发请求同时读到同一行而全部通过）。
 */
const CONSUME_MATCH_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end
local ok, data = pcall(cjson.decode, raw)
if not ok or type(data) ~= 'table' or data[ARGV[1]] ~= ARGV[2] then return nil end
redis.call('DEL', KEYS[1])
return raw
`

function getRedisClient () {
  if (!process.env.REDIS_URL) return null
  if (!redisClient) {
    redisClient = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 2,
      enableOfflineQueue: true,
      lazyConnect: false
    })
    redisClient.on('error', (err) => {
      console.error('[shared-state] Redis error:', err.message)
    })
  }
  return redisClient
}

/**
 * 内存 store 的条目上限。
 *
 * key 里含客户端可控成分（IP / 手机号 / Session-ID / userId），
 * 攻击者用大量不同 key 持续请求会让 Map 无限增长 → 进程 OOM。
 * 超限时按插入顺序淘汰最旧的条目（近似 LRU，足够防爆内存）。
 */
const MEMORY_STORE_MAX_ENTRIES = 10_000

class MemoryStore {
  constructor (namespace) {
    this.namespace = namespace
    this.map = new Map()
  }

  key (key) { return `${this.namespace}:${key}` }

  /** 容量保护：先清理已过期条目，仍超限再淘汰最旧的若干条目 */
  _evictIfNeeded () {
    if (this.map.size <= MEMORY_STORE_MAX_ENTRIES) return
    const now = Date.now()
    for (const [k, row] of this.map.entries()) {
      if (row.expiresAt && row.expiresAt <= now) {
        this.map.delete(k)
      }
    }
    if (this.map.size <= MEMORY_STORE_MAX_ENTRIES) return
    // Map 保持插入序，迭代前若干个即最旧条目
    const toRemove = this.map.size - MEMORY_STORE_MAX_ENTRIES
    let removed = 0
    for (const k of this.map.keys()) {
      this.map.delete(k)
      if (++removed >= toRemove) break
    }
  }

  async get (key) {
    const k = this.key(key)
    const row = this.map.get(k)
    if (!row) return null
    if (row.expiresAt && row.expiresAt <= Date.now()) {
      this.map.delete(k)
      return null
    }
    // 与 RedisStore 保持同一契约：值按 JSON 序列化存放，get 时还原
    try { return JSON.parse(row.value) } catch { return row.value }
  }

  async set (key, value, ttlMs) {
    if (value === undefined) {
      this.map.delete(this.key(key))
      return
    }
    this._evictIfNeeded()
    this.map.set(this.key(key), {
      value: JSON.stringify(value),
      expiresAt: ttlMs > 0 ? Date.now() + ttlMs : null
    })
  }

  async delete (key) {
    this.map.delete(this.key(key))
  }

  /**
   * 原子「不存在才写入」：返回 true 表示本次写入成功
   * Map 写入是同步的（无 await 间隙），单进程内天然原子
   */
  async setIfAbsent (key, value, ttlMs) {
    const k = this.key(key)
    const existing = this.map.get(k)
    if (existing && (!existing.expiresAt || existing.expiresAt > Date.now())) {
      return false
    }
    this._evictIfNeeded()
    this.map.set(k, {
      value: JSON.stringify(value),
      expiresAt: ttlMs > 0 ? Date.now() + ttlMs : null
    })
    return true
  }

  /**
   * 原子自增。
   *
   * ⚠️ 必须**全程同步**：Map 是进程内的，写入之间不能有 await ——
   * 一旦在读和写之间让出事件循环，两个并发调用会读到同一个旧值，
   * 各 +1 后写回同一个数 → **丢更新**（实测 5 个并发 increment 最终只到 1）。
   *
   * 这个计数是**限流的依据**（登录失败次数、游客下单次数），
   * 丢更新等于限流形同虚设：密码爆破可以并行发，永远触发不了验证码阈值。
   *
   * RedisStore 用 Lua 做同样的原子语义，两个后端行为必须一致。
   */
  async increment (key, ttlMs) {
    const k = this.key(key)
    const existing = this.map.get(k)
    // 已过期视为 0（与 get 的过期语义一致）
    const alive = existing && (!existing.expiresAt || existing.expiresAt > Date.now())
    const current = Number(alive ? JSON.parse(existing.value) : 0) + 1
    // increment 不重置 TTL（与 express-rate-limit 语义一致）——
    // 但过期项必须开启新窗口！若沿用已过期的 expiresAt，下一次又被判过期重置为 1，永远涨不过 1。
    this._evictIfNeeded()
    this.map.set(k, {
      value: JSON.stringify(current),
      expiresAt: alive ? existing.expiresAt : (ttlMs > 0 ? Date.now() + ttlMs : null)
    })
    return current
  }

  /**
   * 原子消费：字段值匹配才删除并返回该对象；全程同步无 await，单进程内天然原子。
   */
  async consumeIfFieldEquals (key, field, expectedValue) {
    const k = this.key(key)
    const entry = this.map.get(k)
    if (!entry) return null
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      this.map.delete(k)
      return null
    }
    let data
    try { data = JSON.parse(entry.value) } catch { return null }
    if (!data || typeof data !== 'object' || data[field] !== expectedValue) return null
    this.map.delete(k)
    return data
  }

  async clear () {
    const prefix = `${this.namespace}:`
    for (const key of this.map.keys()) {
      if (key.startsWith(prefix)) this.map.delete(key)
    }
  }
}

class RedisStore {
  constructor (namespace, client) {
    this.namespace = namespace
    this.client = client
  }

  key (key) { return `${this.namespace}:${key}` }

  async get (key) {
    const value = await this.client.get(this.key(key))
    if (value == null) return null
    try { return JSON.parse(value) } catch { return value }
  }

  /**
   * 统一以 JSON 序列化写入（字符串也序列化）。
   *
   * 这样 get 的 JSON.parse 能把值还原成「写进去时的类型」：
   *   set(key, '{"a":1}') → 存 '"{\\"a\\":1}"' → get 得到字符串 '{"a":1}'
   *   set(key, { a: 1 })  → 存 '{"a":1}'        → get 得到对象 { a: 1 }
   *   set(key, 5)         → 存 '5'              → get 得到数字 5
   *
   * 若字符串不序列化（早期实现），get 会把它 JSON.parse 成对象，
   * 导致 res.end(对象) 抛 ERR_INVALID_ARG_TYPE（生产 500）。
   * 内存版同样按此契约存取，两种后端行为一致。
   */
  async set (key, value, ttlMs) {
    if (value === undefined) {
      await this.client.del(this.key(key))
      return
    }
    const serialized = JSON.stringify(value)
    if (ttlMs > 0) {
      await this.client.set(this.key(key), serialized, 'PX', ttlMs)
    } else {
      await this.client.set(this.key(key), serialized)
    }
  }

  async delete (key) {
    await this.client.del(this.key(key))
  }

  /**
   * 原子「不存在才写入」：返回 true 表示本次写入成功
   * 一次性 nonce 的消费用它替代 get-then-set，消除并发重放/穷举窗口
   */
  async setIfAbsent (key, value, ttlMs) {
    const serialized = JSON.stringify(value)
    const res = await this.client.eval(
      SETNX_LUA,
      1,
      this.key(key),
      serialized,
      String(ttlMs > 0 ? ttlMs : 1)
    )
    return Number(res) === 1
  }

  /** 原子「字段匹配才消费」：Redis Lua GET + 比较 + DEL 单步完成 */
  async consumeIfFieldEquals (key, field, expectedValue) {
    const raw = await this.client.eval(
      CONSUME_MATCH_LUA,
      1,
      this.key(key),
      String(field),
      String(expectedValue)
    )
    if (raw == null) return null
    try { return JSON.parse(raw) } catch { return null }
  }

  /**
   * 计数自增（原子，固定窗口语义）。
   *
   * 语义要求与 MemoryStore 一致：
   *   - 窗口从「首次写入」起算，后续自增不延长窗口（否则"每小时 20 次"
   *     会变成"最后一次请求后 1 小时内 20 次"，风控计数永不衰减）
   *   - 自增与设 TTL 是原子的，不能出现"计数已加但 TTL 没设"的中间态
   *
   * 用 Lua 一次完成 GET→加→条件 SET：
   *   - 键不存在：写新值并设 TTL
   *   - 键存在：只更新值，保留原有 TTL（PTTL 不变）
   *
   * 之所以不用 Redis INCR：INCR 要求键值是裸数字，而 set 写入的是 JSON
   * 形式（"5"），同一 key 上 INCR 会报 "value is not an integer"。
   */
  async increment (key, ttlMs) {
    const k = this.key(key)
    const ttl = ttlMs > 0 ? ttlMs : 0
    const raw = await this.client.eval(
      INCREMENT_LUA,
      1,
      k,
      String(ttl)
    )
    return Number(raw)
  }

  async clear () {
    const pattern = `${this.namespace}:*`
    let cursor = '0'
    do {
      const [next, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 200)
      cursor = next
      if (keys.length > 0) await this.client.del(...keys)
    } while (cursor !== '0')
  }
}

export function createSharedStore (namespace) {
  const client = getRedisClient()
  return client ? new RedisStore(namespace, client) : new MemoryStore(namespace)
}

/**
 * 显式创建**内存**后端（无视 REDIS_URL）。
 *
 * 为什么需要它：createSharedStore 会随 REDIS_URL 的有无切换后端，
 * 于是同一组契约用例在不同环境下测的是**不同的实现** ——
 * 设了 REDIS_URL 就只测 Redis，不设就只测内存，两者永远有一个没被测到。
 * 测试要显式点名后端，才能把两个后端都覆盖住。
 */
export function createMemoryStore (namespace) {
  return new MemoryStore(namespace)
}

/**
 * 显式创建 **Redis** 后端（可指定连接串，不依赖全局 REDIS_URL）。
 *
 * 与 createMemoryStore 配对：测试要能点名后端，
 * 否则同一组契约用例会随环境（有没有 REDIS_URL）测到不同的实现，
 * 总有一个后端没被覆盖。
 */
export function createRedisStore (namespace, url) {
  const client = url
    ? new Redis(url, { maxRetriesPerRequest: 2, enableOfflineQueue: true, lazyConnect: false })
    : getRedisClient()
  if (!client) {
    throw new Error('[shared-state] 创建 Redis 后端失败：未配置 REDIS_URL')
  }
  return new RedisStore(namespace, client)
}

export function isSharedStateDistributed () {
  return Boolean(process.env.REDIS_URL)
}

export async function closeSharedState () {
  if (redisClient) {
    await redisClient.quit().catch(() => {})
    redisClient = null
  }
}
