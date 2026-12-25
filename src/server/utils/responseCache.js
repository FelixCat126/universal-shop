/**
 * GET 响应缓存中间件（进程内 Map 或 Redis 共享）
 * 仅缓存 200 / JSON 响应；带身份头（Authorization/Session-ID）请求不缓存
 *
 * 配置 REDIS_URL 后，缓存可被多个应用实例共享；
 * 未配置时退化为单实例内存实现，兼容现有开发/测试环境。
 */
import { createSharedStore } from './sharedState.js'

const cache = createSharedStore('http-cache')

/**
 * 正在进行的缓存写入。
 *
 * cache.set 是 fire-and-forget（不阻塞响应），因此「清缓存」可能发生在
 * 某次写入真正落库之前 —— 清完之后那次写入又把旧响应写回去了，
 * 缓存就"复活"了一份陈旧数据。这在测试里表现为
 * 「列表接口返回了上一个用例的数据」，非常难查。
 *
 * 记录在途写入，clearResponseCache 先等它们结束再清。
 */
const pendingWrites = new Set()
/**
 * 同 key 的 miss 合并只发生在当前进程内；即使缓存后端是 Redis，也不宣称跨实例合并。
 * Map 只保存正在执行的 leader，容量封顶；满员时新 key 保持原有直透+写缓存语义。
 */
const pendingMisses = new Map()
const MAX_PENDING_MISSES = 100
/**
 * 缓存代次：每次清缓存 +1。
 *
 * 写入缓存是 fire-and-forget（不阻塞响应），所以「清缓存」可能发生在某次写入
 * **真正落库之前** —— 清完之后那次写入又把旧响应写回去了，缓存就「复活」了一份
 * 陈旧数据。表现为「列表接口返回了上一个用例的数据」「状态机用例读到旧状态」。
 *
 * 用代次号消掉这个窗口：写入时记下当时的代次，写完之后若代次已变（说明期间
 * 清过缓存），就把这条刚写进去的旧数据删掉。
 */
let cacheGeneration = 0
/** 等待在途写入的上限（毫秒）—— 不能无限等，否则在途写入堆积时会把请求拖死 */
const PENDING_WAIT_TIMEOUT_MS = 500

function sendCached (res, hit) {
  res.setHeader('X-Cache', 'HIT')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  // 存储层实现差异：内存版原样返回字符串，Redis 版会 JSON.parse 成对象。
  // res.end() 只接受 string/Buffer，因此这里统一序列化为字符串。
  return res.status(200).end(typeof hit === 'string' ? hit : JSON.stringify(hit))
}

function finishMiss (entry) {
  if (!entry || entry.settled) return
  entry.settled = true
  if (entry.timeout) clearTimeout(entry.timeout)
  if (pendingMisses.get(entry.key) === entry) pendingMisses.delete(entry.key)
  entry.resolve()
}

/**
 * @param {object} [opts]
 * @param {number} [opts.ttlMs]
 * @param {Function} [opts.keyFn]     自定义缓存键
 * @param {Function} [opts.skipFn]    返回 true = **这次不缓存**（直接透传）
 *
 * skipFn 的用途：关键词搜索这类"键空间无界"的请求。
 * 缓存键含 query → 每个关键词各占一条；搜的人一多就把缓存写满，
 * 淘汰（FIFO）时把**热门列表**的缓存一起挤掉。
 * 与其让噪声把热点挤走，不如搜索结果不缓存（走 trgm 索引，本来就快）。
 */
export function cacheGet ({ ttlMs = 30_000, keyFn, skipFn } = {}) {
  return async (req, res, next) => {
    let missEntry = null
    try {
      if (req.method !== 'GET') return next()
      if (req.headers.authorization) return next() // 身份相关请求不缓存
      if (req.headers['session-id']) return next()
      if (skipFn && skipFn(req)) return next()

      const key = keyFn ? keyFn(req) : `${req.method} ${req.originalUrl}`
      // 缓存读故障按 miss 处理（回源数据库），不能让 Redis 抖动导致公开接口 500。
      const hit = await cache.get(key).catch(() => null)
      if (hit) return sendCached(res, hit)

      const existing = pendingMisses.get(key)
      if (existing) {
        // follower 等 leader 的缓存写入结束再读；失败没有缓存时恢复原直透语义
        await existing.done
        const followerHit = await cache.get(key).catch(() => null)
        if (followerHit) return sendCached(res, followerHit)
        return next()
      }

      if (pendingMisses.size < MAX_PENDING_MISSES) {
        let resolve
        const done = new Promise(r => { resolve = r })
        missEntry = { key, done, resolve, write: null, settled: false }
        pendingMisses.set(key, missEntry)
        const finish = () => finishMiss(missEntry)
        // cache.set / 代次清理若悬挂，响应可返回但 write 永远不 settle。
        // 必须有独立的时限释放，否则 follower 会永远卡在 existing.done。
        missEntry.timeout = setTimeout(finish, PENDING_WAIT_TIMEOUT_MS)
        if (typeof missEntry.timeout.unref === 'function') missEntry.timeout.unref()
        // next(err) / 非 JSON 响应不会触发成功写缓存，响应结束时也必须释放 leader
        res.once('finish', () => { if (!missEntry.write) finish() })
        res.once('close', () => { if (!missEntry.write) finish() })
      }

      const orig = res.json.bind(res)
      res.json = (body) => {
        try {
          if (res.statusCode === 200 && body && body.success !== false) {
            /**
             * 不阻塞响应；写缓存失败只记日志，不影响业务。
             *
             * 注意 pendingWrites 的登记/注销顺序：先把 promise 存进变量、再 add、
             * 最后挂 finally 删除 —— 若把 finally 串在赋值表达式里，
             * 同步结算时回调会在变量初始化前执行（TDZ），删除失败，
             * 在途集合只增不减 → 每次清缓存都要 await 越来越长的列表 →
             * 请求被拖慢甚至超时。
             */
            const generation = cacheGeneration
            let write
            // eslint-disable-next-line prefer-const -- 刻意拆开赋值：与 finally 串在一起会在初始化前触发 TDZ（见上方注释）
            write = cache.set(key, JSON.stringify(body), ttlMs)
              .then(async () => {
                // 写入期间清过缓存 → 这条是旧数据，删掉，别让它活过这次清库
                if (generation !== cacheGeneration) {
                  await cache.delete(key).catch(() => {})
                }
              })
              .catch(() => {})
            pendingWrites.add(write)
            write.then(() => pendingWrites.delete(write), () => pendingWrites.delete(write))
            if (missEntry) {
              missEntry.write = write
              // follower 必须等到缓存可读才醒来；无论写入成败都清除本 key 的 leader
              write.finally(() => finishMiss(missEntry))
            }
            res.setHeader('X-Cache', 'MISS')
          }
        } catch { /* 缓存写入失败不影响主流程 */ }
        return orig(body)
      }
      next()
    } catch (err) {
      finishMiss(missEntry)
      next(err)
    }
  }
}

export async function clearResponseCache () {
  try {
    // 代次 +1：此刻之后完成的写入会被识别为「旧数据」并被丢弃
    cacheGeneration++
    // 先等在途写入结束，再清 —— 否则刚清完又被写回来
    if (pendingWrites.size > 0) {
      // 加超时上限：在途写入异常卡住时不能把清缓存（以及写接口）一起拖死
      await Promise.race([
        Promise.allSettled([...pendingWrites]),
        new Promise(resolve => setTimeout(resolve, PENDING_WAIT_TIMEOUT_MS))
      ])
    }
    await cache.clear()
  } catch {
    // 缓存清理失败绝不 reject：调用方多在 DB 已提交后清缓存（甚至定时任务），
    // reject 会把已成功的业务改判 500、跳过通知，或在无 catch 调用处引发 unhandledRejection。
  }
}
