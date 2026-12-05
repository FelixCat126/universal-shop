/**
 * 生产巡检状态（第 72 轮）
 * ==========================
 *
 * ## 为什么要有这个接口
 *
 * 服务器上**没有任何外部通知通道**（短信在生产也是关的），
 * 所以"出事了没人知道"这件事，光靠 webhook 解决不了 ——
 * **除非运营本来就每天在看管理端**。
 *
 * 于是把巡检结果直接搬进管理端首页：
 * 运营每天打开后台，第一眼就能看到"备份/演练/5xx/弱口令"红不红。
 * **零外部依赖**（不需要短信、不需要 webhook、不需要邮件）。
 *
 * ## 数据从哪来
 *
 * 服务器上的 `scripts/production-health-check.mjs` 每次跑完会写
 * `logs/health-check.json`（系统定时器每日 09:10 跑一次）。
 * 这个接口只是**读那个文件** → 不查库、不跑检查，**几乎零开销**。
 *
 * 读不到文件（还没跑过 / 路径不对）→ 返回 `available: false`，
 * 前端显示"尚未运行巡检"，而不是假装一切正常。
 */
import fs from 'node:fs'
import path from 'node:path'

/**
 * 巡检结果「过期」的判定阈值（小时）。
 *
 * 为什么需要：文件存在 ≠ 巡检在跑。
 * 定时器（universal-shop-health-check.timer）挂掉时，文件还在、
 * 内容还是**上一次**那份 —— 管理端显示"巡检正常"，其实是几天前的结论。
 * 定时器每日 09:10 跑一次，所以 36 小时还没跑 = 至少漏了一次，判定为过期。
 */
const STALE_AFTER_HOURS = 36

class HealthCheckController {
  /**
   * GET /api/admin/health-check
   * → 读 logs/health-check.json，返回巡检结论
   */
  static async get (req, res) {
    try {
      // 日志目录与 logger 一致：LOG_DIR 或 <cwd>/logs
      const logDir = process.env.LOG_DIR || path.resolve(process.cwd(), 'logs')
      const file = path.join(logDir, 'health-check.json')

      let raw
      try {
        raw = fs.readFileSync(file, 'utf8')
      } catch {
        return res.json({
          success: true,
          data: {
            available: false,
            reason: '尚未运行过生产巡检（服务器上的 universal-shop-health-check.timer 还没跑）'
          }
        })
      }

      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        return res.json({
          success: true,
          data: { available: false, reason: '巡检结果文件解析失败（内容不是合法 JSON）' }
        })
      }

      const checks = Array.isArray(parsed.checks) ? parsed.checks : []
      const failed = checks.filter(c => !c.ok)

      // 巡检跑完的时间（巡检脚本写的是 nowMs）+ 是否已过期
      const checkedAtMs = Number(parsed.nowMs) || 0
      const ageMs = checkedAtMs ? Date.now() - checkedAtMs : null
      const stale = ageMs === null
        ? true // 连时间都没有 → 无法证明是新鲜的，按过期处理
        : ageMs > STALE_AFTER_HOURS * 60 * 60 * 1000

      return res.json({
        success: true,
        data: {
          available: true,
          ok: parsed.ok === true,
          summary: parsed.summary || (failed.length ? `${failed.length} 项异常` : '全部正常'),
          failedCount: failed.length,
          checks: checks.map(c => ({
            name: c.name,
            ok: !!c.ok,
            reason: c.reason || ''
          })),
          // 巡检跑完的时间（巡检脚本写的是 nowMs）
          checkedAt: checkedAtMs ? new Date(checkedAtMs).toISOString() : null,
          // 巡检结果是否已过期（定时器挂掉时，文件还在但内容是旧的）
          stale,
          staleAfterHours: STALE_AFTER_HOURS,
          ageHours: ageMs === null ? null : Math.round(ageMs / (60 * 60 * 1000))
        }
      })
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: '读取巡检结果失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }
}

export default HealthCheckController
