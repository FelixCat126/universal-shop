/**
 * 集中式日志封装：Winston + 按天滚动（生产）+ 控制台（开发/测试）
 * 用法：
 *   import { logger } from '../utils/logger.js'
 *   logger.error('支付确认失败', { orderId, err: err.message })
 *
 * 日志文件位置：logs/{combined,error}-YYYY-MM-DD.log（生产）
 * 注意：旧 console.error/console.log 暂保留以防外部观察工具依赖；
 *       推荐新代码用 logger.* 替代。
 *
 * ## 测试环境怎么看服务端日志（E2E 排查必备）
 *
 * 默认测试环境是 **silent** 的（跑 vitest 时不必被日志刷屏），
 * 但这有个致命副作用：**E2E 里服务端抛的错一行都看不到** ——
 * 接口返回 500，服务端日志里什么都没有，只能靠猜。
 *
 * 两个开关（都由环境变量控制，互不冲突）：
 *
 * | 变量 | 作用 |
 * |---|---|
 * | `LOG_VERBOSE=1` | 测试环境也挂 Console transport（跟 `DEBUG=pw:webserver` 配合，能在 playwright 输出里看到） |
 * | `LOG_FILE=<路径>` | 额外把日志写进文件（**E2E 默认开**：`logs/e2e-server.log`）——跑完还能翻 |
 *
 * `LOG_FILE` 为什么重要：Playwright 默认**不转发** webServer 的 stdout，
 * 所以"服务端的错"在失败现场基本是**不可见**的。有个文件在，事后再看就行。
 */
import path from 'path'
import fs from 'fs'
import winston from 'winston'

const isTest = process.env.NODE_ENV === 'test'
const isProd = process.env.NODE_ENV === 'production'

const logDir = process.env.LOG_DIR || path.resolve(process.cwd(), 'logs')
if (!isTest || process.env.LOG_FILE) {
  try { fs.mkdirSync(logDir, { recursive: true }) } catch { /* 日志目录已存在或不可创建，忽略 */ }
}

const baseFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  isProd ? winston.format.json() : winston.format.simple()
)

const transports = []
/**
 * Console 输出。
 *
 * 测试环境默认**不开**（silent，见下），但 `LOG_VERBOSE=1` 时要开 ——
 * 否则 E2E 里服务端抛的错**一行都看不到**（winston 没有 transport 就丢弃），
 * 排查只能靠猜（比如"接口返回 500 但服务端日志里什么都没有"）。
 */
if (!isTest || process.env.LOG_VERBOSE === '1') {
  transports.push(new winston.transports.Console({ level: isProd ? 'info' : 'debug' }))
}
if (isProd) {
  transports.push(
    new winston.transports.File({
      filename: path.join(logDir, 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024,
      maxFiles: 14
    }),
    new winston.transports.File({
      filename: path.join(logDir, 'combined.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 7
    })
  )
}

/**
 * 额外的日志文件（`LOG_FILE=<路径>`）。
 *
 * 用途：**E2E 失败现场的排障**。
 * Playwright 默认不转发 webServer 的 stdout → 服务端的错在跑的时候是看不见的。
 * 有了这个文件，跑完还能翻（`tail logs/e2e-server.log`）。
 */
if (process.env.LOG_FILE) {
  const file = path.isAbsolute(process.env.LOG_FILE)
    ? process.env.LOG_FILE
    : path.resolve(process.cwd(), process.env.LOG_FILE)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    transports.push(new winston.transports.File({
      filename: file,
      level: process.env.LOG_FILE_LEVEL || 'error',
      maxsize: 5 * 1024 * 1024,
      maxFiles: 3
    }))
  } catch {
    // 建不出来就算了：不能因为日志文件失败就让整个服务起不来
  }
}

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || (isProd ? 'info' : 'debug'),
  format: baseFormat,
  transports,
  silent: isTest && process.env.LOG_VERBOSE !== '1' && !process.env.LOG_FILE
})

/** Express 请求审计辅助：仅记录方法/路径/状态/耗时；不打 body 防 PII 泄漏 */
export function requestLogger () {
  return (req, res, next) => {
    const t0 = Date.now()
    res.on('finish', () => {
      const dur = Date.now() - t0
      logger.info('http', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        ms: dur,
        ip: req.ip,
        requestId: req.requestId || null
      })
    })
    next()
  }
}
