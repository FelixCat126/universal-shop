#!/usr/bin/env node
/**
 * 生产巡检（第 71 轮）
 * =====================
 *
 * ## 为什么需要
 *
 * 生产上现在**有**每日备份、**有**恢复演练脚本，但：
 *
 *   - 备份**失败**了（磁盘满、连接串变了、容器停了）→ 只有 journal 里一行，没人知道；
 *   - 恢复演练**没人跑** → 备份"存在"不等于"能恢复"（可能一直坏着）；
 *   - 接口开始 **5xx** → PM2 会重启进程，但没有告警；
 *   - 进程**反复重启**（崩溃循环）→ 没人知道。
 *
 * 这些都属于"**出事之后才知道**"的类别 ——
 * 而生产环境最贵的从来不是修 bug，是**发现问题晚了**。
 *
 * ## 它做什么（全是只读）
 *
 * | 检查 | 判据 |
 * |---|---|
 * | 服务存活 | `GET /api/health` → 200 且 `ready:true` |
 * | 备份新鲜度 | 最新一份每日备份的年龄 < `maxBackupAgeHours`（默认 36h） |
 * | 备份份数 | 至少 `minBackups` 份（默认 2，否则"只有一份、坏了就没了"） |
 * | 恢复演练 | 最近一次演练**成功**且在 `maxDrillAgeDays`（默认 14 天）内 |
 * | 进程重启次数 | PM2 重启次数 < `maxRestarts`（默认 20）—— 崩溃循环的信号 |
 * | 接口 5xx | 近 `logWindowHours`（默认 24h）内 error 级日志条数 < `maxErrors`（默认 50） |
 *
 * ## 输出与告警
 *
 * - 人话报告打到 stdout（journal 里能看）
 * - 报告写进 `logs/health-check.json`（最新一份，方便做趋势）
 * - **有 `HEALTHCHECK_WEBHOOK_URL` 就 POST 出去**（钉钉/企微/飞书/Slack 都能收）
 *   —— 没配就只落日志（这是**通道问题**，不是脚本问题）
 *
 * 退出码：0 = 全绿；1 = 有问题；2 = 脚本自己跑不起来
 *
 * ## 用法
 *
 *   node scripts/production-health-check.mjs
 *   node scripts/production-health-check.mjs --json
 *   node scripts/production-health-check.mjs --root /home/app/universal-shop-v1.2.0
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(__dirname, '..')

// ---------------------------------------------------------------------------
// 纯函数（可单测）
// ---------------------------------------------------------------------------

/**
 * 从备份目录列表里挑出"每日备份"（目录名形如 20261129-024333）。
 * 部署前快照（predeploy-*.sql.gz）是**文件**不是目录，天然被排除。
 */
export function pickDailyBackups (dirEntries) {
  return dirEntries
    .filter(e => /^\d{8}-\d{6}$/.test(e.name))
    .map(e => ({ name: e.name, mtimeMs: e.mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
}

/**
 * 判断备份是否够新。
 * @returns {{ok:boolean, reason:string, count:number, newestAgeHours:number|null}}
 */
export function checkBackups (backups, { maxBackupAgeHours = 36, minBackups = 2, nowMs = Date.now() } = {}) {
  if (!backups.length) {
    return { ok: false, reason: '一份每日备份都没有', count: 0, newestAgeHours: null }
  }
  const newestAgeHours = (nowMs - backups[0].mtimeMs) / 3600000
  if (backups.length < minBackups) {
    return {
      ok: false,
      reason: `只剩 ${backups.length} 份备份（至少要 ${minBackups} 份 —— 一份坏了就没了）`,
      count: backups.length,
      newestAgeHours
    }
  }
  if (newestAgeHours > maxBackupAgeHours) {
    return {
      ok: false,
      reason: `最新备份已经 ${Math.round(newestAgeHours)} 小时没更新（阈值 ${maxBackupAgeHours}h）—— 定时任务可能挂了`,
      count: backups.length,
      newestAgeHours
    }
  }
  return { ok: true, reason: `最新备份 ${Math.round(newestAgeHours)} 小时前，共 ${backups.length} 份`, count: backups.length, newestAgeHours }
}

/**
 * 从恢复演练的日志里判断"最近一次演练是否成功"。
 *
 * 演练脚本成功时最后一行是 "✅ 演练通过"（见 scripts/db/restore-drill.sh）。
 * @param {string} text 演练输出全文
 * @returns {{ok:boolean, reason:string}}
 */
export function checkDrill (text, { maxDrillAgeDays = 14, nowMs = Date.now(), atMs = null } = {}) {
  if (!text || !text.trim()) {
    return { ok: false, reason: '没有找到恢复演练记录（演练从没跑过？备份可能一直不可用）' }
  }
  const passed = /演练通过/.test(text)
  const failed = /演练失败|❌/.test(text)
  const stampMatch = text.match(/restore_drill_(\d{14})/) || text.match(/(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})/)
  let ageDays = null
  if (stampMatch) {
    const raw = stampMatch[1]
    const iso = raw.includes('-')
      ? raw.replace(' ', 'T')
      : `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}`
    const t = Date.parse(iso)
    if (Number.isFinite(t)) ageDays = (nowMs - t) / 86400000
  } else if (atMs) {
    ageDays = (nowMs - atMs) / 86400000
  }
  if (!passed) {
    return { ok: false, reason: failed ? '最近一次恢复演练**失败**' : '最近一次恢复演练没有通过记录' }
  }
  if (ageDays != null && ageDays > maxDrillAgeDays) {
    return { ok: false, reason: `最近一次恢复演练是 ${Math.round(ageDays)} 天前（阈值 ${maxDrillAgeDays} 天）`, ageDays }
  }
  return { ok: true, reason: ageDays != null ? `最近一次恢复演练 ${Math.round(ageDays)} 天前，通过` : '最近一次恢复演练通过', ageDays }
}

/**
 * 从 winston 的 JSON 日志行里数最近 N 小时内的 error 条数。
 * @param {string[]} lines 日志行
 */
export function countRecentErrors (lines, { windowHours = 24, nowMs = Date.now() } = {}) {
  const since = nowMs - windowHours * 3600000
  let count = 0
  const samples = []
  for (const line of lines) {
    if (!line || !line.includes('"level":"error"')) continue
    let ts = null
    try {
      const obj = JSON.parse(line)
      ts = Date.parse(obj.timestamp)
    } catch { /* 不是 JSON 行，跳过 */ }
    if (ts != null && ts < since) continue
    count++
    if (samples.length < 5) samples.push(line.slice(0, 200))
  }
  return { count, samples }
}

/**
 * 汇总判定：任何一项不通过 → 整体不通过。
 */
export function summarize (checks) {
  const failed = checks.filter(c => !c.ok)
  return {
    ok: failed.length === 0,
    failedCount: failed.length,
    total: checks.length,
    summary: failed.length === 0
      ? `全部 ${checks.length} 项正常`
      : `${failed.length}/${checks.length} 项异常：${failed.map(f => f.name).join('、')}`
  }
}

/** 组装告警文本（钉钉/企微/飞书都吃 markdown） */
export function formatAlert (report) {
  const lines = report.checks.map(c => `${c.ok ? '✅' : '❌'} ${c.name} —— ${c.reason}`)
  const head = report.ok ? '✅ 生产巡检：全部正常' : `❌ 生产巡检：${report.summary}`
  return [head, ...lines, `时间：${new Date(report.nowMs).toISOString()}`].join('\n')
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function readDirEntries (dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => ({ name: e.name, mtimeMs: fs.statSync(path.join(dir, e.name)).mtimeMs }))
  } catch {
    return []
  }
}

function readTail (file, lines = 5000) {
  try {
    const content = fs.readFileSync(file, 'utf8')
    const arr = content.split('\n')
    return arr.slice(-lines)
  } catch {
    return []
  }
}

/**
 * 取 PM2 里 `universal-shop` 的**累计**重启次数。
 *
 * ⚠️ 这个数**不能直接当崩溃信号**：
 * PM2 的 `restart_time` 把**部署时的 reload 也算进去**
 * —— 本项目每轮部署都 reload 一次，所以这个数会**一直涨**
 * （实测已到 202，而其中 202 次全是正常部署，0 次崩溃）。
 *
 * 所以要看的是**增量**：部署脚本在重启后把当时的计数写进
 * `logs/pm2-restart-baseline.txt`，巡检算 `当前 - 基线`。
 * @returns {number|null} 拿不到就 null
 */
function readPm2RestartCount () {
  try {
    const raw = execFileSync('pm2', ['jlist'], { encoding: 'utf8', timeout: 10_000 })
    const list = JSON.parse(raw)
    const proc = list.find(p => p.name === 'universal-shop')
    if (!proc) return null
    const n = Number(proc.pm2_env?.restart_time)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

/**
 * 部署后**崩溃重启**的次数 = 累计 - 上次部署时的基线。
 *
 * 没有基线文件（第一次巡检 / 老部署）→ 返回 null（跳过这一项），
 * 而不是拿累计值去比阈值（那必然误报）。
 */
export function readCrashRestartsSinceBaseline (root, current) {
  if (current == null) return null
  try {
    const raw = fs.readFileSync(path.join(root, 'logs/pm2-restart-baseline.txt'), 'utf8').trim()
    const baseline = Number(raw)
    if (!Number.isFinite(baseline)) return null
    const delta = current - baseline
    return delta > 0 ? delta : 0
  } catch {
    return null
  }
}

async function main () {
  const args = process.argv.slice(2)
  const jsonOut = args.includes('--json')
  const rootArg = (args.find(a => a.startsWith('--root=')) || '').replace('--root=', '')
  const root = rootArg || process.env.HEALTHCHECK_ROOT || DEFAULT_ROOT

  const checks = []

  // 1) 服务存活
  {
    const url = process.env.HEALTHCHECK_URL || 'http://127.0.0.1:3000/api/health'
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
      const body = await res.json().catch(() => ({}))
      checks.push({
        name: '服务存活',
        ok: res.ok && body.ready === true,
        reason: res.ok && body.ready === true ? '健康检查通过' : `HTTP ${res.status} ready=${body.ready}`
      })
    } catch (e) {
      checks.push({ name: '服务存活', ok: false, reason: `连不上：${e.message}` })
    }
  }

  // 2) 备份新鲜度与份数
  {
    const backups = pickDailyBackups(readDirEntries(path.join(root, 'database/backups')))
    const r = checkBackups(backups, {
      maxBackupAgeHours: Number(process.env.HEALTHCHECK_MAX_BACKUP_AGE_H || 36),
      minBackups: Number(process.env.HEALTHCHECK_MIN_BACKUPS || 2)
    })
    checks.push({ name: '每日备份', ok: r.ok, reason: r.reason })
  }

  // 3) 恢复演练
  {
    const drillFile = path.join(root, 'logs/restore-drill.log')
    const r = checkDrill(readTail(drillFile, 2000).join('\n'), {
      maxDrillAgeDays: Number(process.env.HEALTHCHECK_MAX_DRILL_AGE_D || 14)
    })
    checks.push({ name: '恢复演练', ok: r.ok, reason: r.reason })
  }

  // 4) 接口 5xx（error 级日志）
  {
    const lines = readTail(path.join(root, 'logs/combined.log'), 20000)
    const r = countRecentErrors(lines, {
      windowHours: Number(process.env.HEALTHCHECK_LOG_WINDOW_H || 24)
    })
    const max = Number(process.env.HEALTHCHECK_MAX_ERRORS || 50)
    checks.push({
      name: '接口错误',
      ok: r.count < max,
      reason: r.count === 0 ? '近 24 小时没有 error 级日志' : `近 24 小时 ${r.count} 条 error 级日志（阈值 ${max}）`
    })
  }

  // 5) 部署后崩溃重启次数（崩溃循环信号）
  {
    const total = readPm2RestartCount()
    const crashes = readCrashRestartsSinceBaseline(root, total)
    if (crashes == null) {
      checks.push({
        name: '进程重启次数',
        ok: true,
        reason: total == null
          ? '拿不到 PM2 重启次数（跳过）'
          : '没有部署基线，跳过（累计次数里含正常部署，不能当崩溃看）'
      })
    } else {
      const max = Number(process.env.HEALTHCHECK_MAX_RESTARTS || 5)
      checks.push({
        name: '进程重启次数',
        ok: crashes < max,
        reason: crashes === 0
          ? '上次部署后没有崩溃重启'
          : `上次部署后崩溃重启 ${crashes} 次（阈值 ${max}）`
      })
    }
  }

  // 6) 弱口令扫描（第 72 轮）
  //    不变量只查"默认口令"，查不到用户自设的弱口令 —— 这个补上。
  //    默认**关**（bcrypt 比对较慢），用 HEALTHCHECK_WEAK_PASSWORD_SCAN=1 打开。
  if (process.env.HEALTHCHECK_WEAK_PASSWORD_SCAN === '1') {
    try {
      const { spawnSync } = await import('node:child_process')
      const script = path.join(root, 'scripts/security/weak-password-scan.mjs')
      /**
       * 用 spawnSync 而不是 execFileSync：
       * 扫描器**命中弱口令时退出码是 1**（那是"有问题"，不是"跑不起来"），
       * execFileSync 遇到非零就抛 → 会被当成"扫描失败"，
       * 反而把真正的原因（命中了几个）盖掉了。
       */
      // 让扫描器把结果**写文件**（stdout 里混着日志行，不能靠截 JSON 解析）
      const outFile = path.join(root, 'logs/weak-password-scan.json')
      const res = spawnSync(process.execPath, [script, `--out=${outFile}`], {
        cwd: root,
        encoding: 'utf8',
        timeout: 180_000
      })
      if (!fs.existsSync(outFile)) {
        throw new Error(`扫描器没有产出结果文件：${String(res.stderr || '').slice(0, 200)}`)
      }
      const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'))
      checks.push({
        name: '弱口令',
        ok: (parsed.hits || []).length === 0,
        reason: (parsed.hits || []).length === 0
          ? `扫了 ${parsed.scanned} 个账号，没有弱口令`
          : `${parsed.hits.length} 个账号用了弱口令：${parsed.hits.map(h => `${h.kind}「${h.account}」`).join('、')}`
      })
    } catch (e) {
      // 扫描器自己出错 → 查不了（不是"没问题"）
      checks.push({ name: '弱口令', ok: false, reason: `扫描失败：${e.message}` })
    }
  }

  const report = { ...summarize(checks), checks, nowMs: Date.now(), root }

  // 落盘（最新一份，方便做趋势）
  try {
    const outDir = path.join(root, 'logs')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, 'health-check.json'), JSON.stringify(report, null, 2), 'utf8')
  } catch { /* 落盘失败不影响判定 */ }

  if (jsonOut) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`🩺 生产巡检（${report.summary}）`)
    console.log('='.repeat(60))
    for (const c of report.checks) {
      console.log(`  ${c.ok ? '✅' : '❌'} ${c.name} —— ${c.reason}`)
    }
    console.log('='.repeat(60))
  }

  // 告警通道（没配就只落日志）
  const webhook = process.env.HEALTHCHECK_WEBHOOK_URL
  if (webhook) {
    try {
      await fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msg_type: 'text', text: { content: formatAlert(report) } }),
        signal: AbortSignal.timeout(8000)
      })
    } catch (e) {
      console.error('⚠️ 告警发送失败：' + e.message)
    }
  } else if (!report.ok) {
    console.error('⚠️ 有异常但没有配置 HEALTHCHECK_WEBHOOK_URL —— 只能靠人看日志')
  }

  process.exitCode = report.ok ? 0 : 1
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('❌ 巡检脚本自身出错：', err?.message || err)
    process.exitCode = 2
  })
}
