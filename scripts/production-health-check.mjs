#!/usr/bin/env node
/**
 * 生产巡检（第 71 轮；第 73 轮扩充）
 * ========================================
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
 * ## 第 73 轮补了什么（原来只有 6 项）
 *
 * 原来这 6 项有个共同盲区：**它们只看得见"服务此刻的状态"**，
 * 看不见"服务之外的世界正在烂掉"，也看不见"**这份巡检结果自己已经过期**"。
 * 于是出现两种"假绿"：
 *
 *   1. 巡检定时器挂了 → 没人再写 logs/health-check.json →
 *      管理端一直显示**上一次**那份"全绿"结果，看起来一切正常。
 *   2. 巡检脚本自己抛错 → main() 里只 process.exitCode = 2、**不写新文件** →
 *      旧的那份"全绿"文件原地不动 → 管理端继续显示"全绿"。
 *
 * 所以第 73 轮加了：
 *
 * | 新增检查 | 判据 | 为什么 |
 * |---|---|---|
 * | 巡检新鲜度 | 上一次巡检结果距今 > 36h → 报红 | 定时器停了要有人知道 |
 * | 磁盘使用率 | > 80% 黄灯 / > 90% 红灯 | 磁盘满 → 备份写不进去、日志写不进去 |
 * | 异地备份 | 没有"异地备份标记文件" → 报红 | 本机备份 ≠ 异地备份（机器坏了一起没） |
 * | 数据不变量 | 调 scripts/check-data-invariants.mjs，退出码 1/2/3 都报红 | 账实不符是"业务已经坏了" |
 * | 遗留临时文件 | 备份目录里的空壳文件 → 报红；/tmp 里的残留 → 黄灯 | 空壳备份 = 有备份但恢复不出来 |
 * | 部署前快照 | 最近一份 predeploy 快照存在且解压后非空 | 部署失败时要有回滚点 |
 * | 备份定时器 | universal-shop-backup.timer 必须 active | 备份入口本身挂了要有人知道 |
 * | 日志目录大小 | > 500MB 黄灯 / > 2GB 红灯 | PM2 的 out/err 原来**从不轮转** |
 *
 * 另外：**脚本自己出错时也要落一份"失败"结果**（不能再让旧的成功结果冒充）。
 *
 * ## 它做什么（除数据不变量外全是只读）
 *
 * | 检查 | 判据 |
 * |---|---|
 * | 服务存活 | `GET /api/health` → 200 且 `ready:true` |
 * | 备份新鲜度 | 最新一份每日备份的年龄 < `maxBackupAgeHours`（默认 36h） |
 * | 备份份数 | 至少 `minBackups` 份（默认 2，否则"只有一份、坏了就没了"） |
 * | 恢复演练 | 最近一次演练**成功**且在 `maxDrillAgeDays`（默认 14 天）内 |
 * | 进程重启次数 | PM2 重启次数 < `maxRestarts`（默认 20）—— 崩溃循环的信号 |
 * | 接口 5xx | 近 `logWindowHours`（默认 24h）内 error 级日志条数 < `maxErrors`（默认 50） |
 * | 巡检新鲜度 | 上一次巡检结果 < 36h（见上表） |
 * | 磁盘 / 异地 / 不变量 / 临时文件 / 快照 / 定时器 / 日志大小 | 见上表 |
 * | 弱口令 | 可选（HEALTHCHECK_WEAK_PASSWORD_SCAN=1），bcrypt 比对 |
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
 *   node scripts/production-health-check.mjs --root /home/app/universal-shop-v1.2.0/current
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
 * 第 73 轮：**巡检结果自身的过期判定**。
 *
 * 为什么要有：巡检定时器挂了 → 没人再写 health-check.json →
 * 管理端一直显示**上一次**那份"全绿"。这份结果本身已经过期了，
 * 却在报告里"看起来"是最新的。所以这里拿"上一次结果的时间戳"跟现在比。
 *
 * 没有上一次结果（第一次巡检）→ 黄灯，不是红灯：第一次跑没有"过期"可言。
 */
export function checkStale (previousNowMs, { maxAgeHours = 36, nowMs = Date.now() } = {}) {
  if (previousNowMs == null) {
    return { ok: true, level: 'warn', reason: '没有上一次巡检结果（首次巡检）', ageHours: null }
  }
  const ageHours = (nowMs - previousNowMs) / 3600000
  if (ageHours > maxAgeHours) {
    return {
      ok: false,
      reason: `上一次巡检结果是 ${Math.round(ageHours)} 小时前的（阈值 ${maxAgeHours}h）—— 巡检定时器可能没跑`,
      ageHours
    }
  }
  return { ok: true, reason: `上一次巡检在 ${Math.round(ageHours)} 小时前`, ageHours }
}

/**
 * 磁盘使用率：>90% 红灯，>80% 黄灯。
 * 磁盘满的后果很具体：备份写不进去、日志写不进去 → 连锁两个检查一起红。
 */
export function checkDiskUsage (usedPercent, { warnPercent = 80, failPercent = 90 } = {}) {
  if (usedPercent == null || !Number.isFinite(usedPercent)) {
    return { ok: true, level: 'warn', reason: '拿不到磁盘使用率（跳过）', usedPercent: null }
  }
  if (usedPercent >= failPercent) {
    return { ok: false, reason: `磁盘已用 ${usedPercent}%（阈值 ${failPercent}%）—— 快满了，备份和日志都会写不进去`, usedPercent }
  }
  if (usedPercent >= warnPercent) {
    return { ok: true, level: 'warn', reason: `磁盘已用 ${usedPercent}%（黄灯阈值 ${warnPercent}%）`, usedPercent }
  }
  return { ok: true, reason: `磁盘已用 ${usedPercent}%`, usedPercent }
}

/**
 * 日志目录大小。
 * 为什么要管：PM2 的 out.log / err.log 原来**从不轮转**（第 73 轮才加 logrotate），
 * 跑几个月能把磁盘吃满 —— 而磁盘满了，备份也就写不进去了。
 */
export function checkLogDirSize (bytes, { warnBytes = 500 * 1024 * 1024, failBytes = 2 * 1024 * 1024 * 1024 } = {}) {
  if (bytes == null || !Number.isFinite(bytes)) {
    return { ok: true, level: 'warn', reason: '拿不到日志目录大小（跳过）', bytes: null }
  }
  const mb = Math.round(bytes / 1024 / 1024)
  if (bytes >= failBytes) {
    return { ok: false, reason: `日志目录 ${mb} MB（阈值 ${Math.round(failBytes / 1024 / 1024)} MB）—— 日志在无限增长`, bytes }
  }
  if (bytes >= warnBytes) {
    return { ok: true, level: 'warn', reason: `日志目录 ${mb} MB（黄灯阈值 ${Math.round(warnBytes / 1024 / 1024)} MB）`, bytes }
  }
  return { ok: true, reason: `日志目录 ${mb} MB`, bytes }
}

/**
 * 异地备份标记。
 *
 * 标记由 scripts/db/backup-prod.sh 在**上传成功之后**写（logs/offsite-backup.json）。
 * 没有标记 = 异地备份从来没成功过 → 报红（本机备份挡不住机器坏）。
 */
export function checkOffsiteMarker (marker, { maxAgeHours = 48, nowMs = Date.now() } = {}) {
  if (!marker) {
    return { ok: false, reason: '没有异地备份标记 —— 备份与生产在同一台机器/同一块盘，机器坏了备份一起没', ageHours: null }
  }
  const at = Date.parse(marker.at || '')
  if (!Number.isFinite(at)) {
    return { ok: false, reason: `异地备份标记内容坏了（at=${marker.at}）`, ageHours: null }
  }
  const ageHours = (nowMs - at) / 3600000
  if (ageHours > maxAgeHours) {
    return { ok: false, reason: `异地备份标记已经 ${Math.round(ageHours)} 小时没更新（阈值 ${maxAgeHours}h）`, ageHours }
  }
  return { ok: true, reason: `异地备份 ${Math.round(ageHours)} 小时前成功（${marker.target || '目标未知'}）`, ageHours }
}

/**
 * 备份目录里的"空壳文件"（解压后不到 1KB）。
 * 这类文件是**最阴的备份故障**：文件在、gzip -t 也过，但里面是空的 ——
 * 真要恢复时才发现备份是空的。（第 71 轮在生产上实测踩过：20 字节的 gzip 流。）
 */
export function checkBackupShells (shells) {
  if (!shells.length) {
    return { ok: true, reason: '备份目录里没有空壳文件', count: 0 }
  }
  return {
    ok: false,
    reason: `备份目录里有 ${shells.length} 个空壳文件（解压后 <1KB）：${shells.slice(0, 3).join('、')} —— 等于没有备份`,
    count: shells.length
  }
}

/**
 * 遗留临时文件（/tmp 里的部署残留、目录里的 .tmp/.bak/.orig）。
 * 不报红（不直接影响服务），但黄灯提醒"有人没收拾"。
 */
export function checkLegacyTempFiles (leftovers) {
  if (!leftovers.length) {
    return { ok: true, reason: '没有遗留临时文件', count: 0 }
  }
  return {
    ok: true,
    level: 'warn',
    reason: `发现 ${leftovers.length} 个遗留临时文件：${leftovers.slice(0, 5).join('、')}`,
    count: leftovers.length
  }
}

/**
 * 最近一次部署前快照：必须存在，且**解压后非空**。
 * 没有它 = 这次部署失败连回滚点都没有。
 */
export function checkPredeploySnapshot (snapshot, { minBytes = 1024 } = {}) {
  if (!snapshot) {
    return { ok: true, level: 'warn', reason: '还没有部署前快照（部署一次就有了）', bytes: null }
  }
  if (snapshot.bytes < minBytes) {
    return {
      ok: false,
      reason: `最近一次部署前快照 ${snapshot.name} 解压后只有 ${snapshot.bytes} 字节（< ${minBytes}）—— 是空壳，没有回滚点`,
      bytes: snapshot.bytes
    }
  }
  return { ok: true, reason: `最近一次部署前快照 ${snapshot.name}（解压 ${snapshot.bytes} 字节）`, bytes: snapshot.bytes }
}

/**
 * 备份定时器是否 active。
 * 备份入口（systemd timer）挂了但没人知道 → 备份永远停在最后一次。
 */
export function checkTimerActive (state, { unit = 'universal-shop-backup.timer' } = {}) {
  if (state == null) {
    return { ok: true, level: 'warn', reason: '拿不到 systemd 状态（不是 systemd 环境？跳过）', state: null }
  }
  if (state !== 'active') {
    return { ok: false, reason: `${unit} 不是 active（当前 ${state}）—— 每日 02:40 的备份不会跑`, state }
  }
  return { ok: true, reason: `${unit} active`, state }
}

/**
 * 数据不变量的结果判定。
 *
 * 退出码口径（见 scripts/check-data-invariants.mjs）：
 *   0 = 全部通过；1 = 有数据违规；2 = 环境/参数不对；3 = 查询失败（查不了，不是数据坏）。
 * **1/2/3 都算红**：查不了 ≠ 没毛病，"查不了"本身就是需要人处理的状态。
 */
export function checkInvariantsResult (code, stdout = '') {
  if (code === 0) {
    return { ok: true, reason: '数据不变量全部通过', code }
  }
  if (code === 1) {
    const m = stdout.match(/(\d+)\s*项检查有数据违规/)
    return { ok: false, reason: m ? `数据不变量有 ${m[1]} 项违规（账实不符）` : '数据不变量有违规（账实不符）', code }
  }
  if (code === 3) {
    return { ok: false, reason: '数据不变量**查询失败**（查不了，不是数据坏 —— 连接/权限问题）', code }
  }
  return { ok: false, reason: `数据不变量脚本没跑起来（退出码 ${code}）`, code }
}

/**
 * 汇总判定：任何一项不通过 → 整体不通过。
 */
export function summarize (checks) {
  const failed = checks.filter(c => !c.ok)
  const warned = checks.filter(c => c.ok && c.level === 'warn')
  const base = failed.length === 0
    ? `全部 ${checks.length} 项正常`
    : `${failed.length}/${checks.length} 项异常：${failed.map(f => f.name).join('、')}`
  return {
    ok: failed.length === 0,
    failedCount: failed.length,
    warnCount: warned.length,
    total: checks.length,
    summary: warned.length ? `${base}（含 ${warned.length} 项黄灯：${warned.map(w => w.name).join('、')}）` : base
  }
}

/** 组装告警文本（钉钉/企微/飞书都吃 markdown） */
export function formatAlert (report) {
  const lines = report.checks.map(c => `${c.ok ? (c.level === 'warn' ? '⚠️' : '✅') : '❌'} ${c.name} —— ${c.reason}`)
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

function readJson (file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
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

/** 磁盘使用率（百分比）。拿不到就 null。 */
function readDiskUsage (target) {
  try {
    const raw = execFileSync('df', ['-P', target], { encoding: 'utf8', timeout: 10_000 })
    const lines = raw.trim().split('\n')
    const last = lines[lines.length - 1] || ''
    const parts = last.trim().split(/\s+/)
    const pct = Number((parts[4] || '').replace('%', ''))
    return Number.isFinite(pct) ? pct : null
  } catch {
    return null
  }
}

/** 目录占用（字节）。拿不到就 null。 */
function readDirSize (dir) {
  try {
    const raw = execFileSync('du', ['-sk', dir], { encoding: 'utf8', timeout: 30_000 })
    const kb = Number((raw.trim().split(/\s+/)[0]) || '')
    return Number.isFinite(kb) ? kb * 1024 : null
  } catch {
    return null
  }
}

/** systemd 单元状态。拿不到（没有 systemctl）就 null。 */
function readSystemdState (unit) {
  try {
    const raw = execFileSync('systemctl', ['is-active', unit], { encoding: 'utf8', timeout: 10_000 })
    return raw.trim() || 'unknown'
  } catch (e) {
    // systemctl 存在但单元没 active 时退出码非 0，stderr 里是状态文字
    const out = (e?.stdout || '').toString().trim()
    return out || null
  }
}

/**
 * 备份目录里的"空壳"文件（解压后 < 1KB）。
 * 只看 .sql.gz（pg_dump 快照），用 gzip -dc 数真实字节数。
 */
function findBackupShells (backupDir) {
  const shells = []
  let names = []
  try {
    names = fs.readdirSync(backupDir).filter(n => n.endsWith('.sql.gz'))
  } catch {
    return shells
  }
  for (const name of names.slice(0, 50)) {
    const full = path.join(backupDir, name)
    let bytes = 0
    try {
      const raw = execFileSync('gzip', ['-dc', full], { encoding: 'buffer', timeout: 60_000 })
      bytes = raw.length
    } catch {
      // 解不开 = 损坏，也算空壳
      bytes = 0
    }
    if (bytes < 1024) shells.push(name)
  }
  return shells
}

/**
 * 最近一次部署前快照（predeploy-*.sql.gz）。
 * 返回 { name, bytes }；没有就 null。
 */
function findLatestPredeploySnapshot (backupDir) {
  let names = []
  try {
    names = fs.readdirSync(backupDir).filter(n => /^pg-dump\.predeploy\..*\.sql\.gz$/.test(n))
  } catch {
    return null
  }
  if (!names.length) return null
  names.sort()
  const name = names[names.length - 1]
  let bytes = 0
  try {
    const raw = execFileSync('gzip', ['-dc', path.join(backupDir, name)], { encoding: 'buffer', timeout: 120_000 })
    bytes = raw.length
  } catch {
    bytes = 0
  }
  return { name, bytes }
}

/**
 * 遗留临时文件：
 *   - /tmp 里的部署残留（universal-shop-deploy-*）
 *   - 应用目录里的 .tmp / .bak / .orig / ~ 结尾文件
 */
function findLegacyTempFiles (root) {
  const found = []
  try {
    for (const n of fs.readdirSync('/tmp')) {
      if (n.startsWith('universal-shop-deploy-')) found.push(`/tmp/${n}`)
    }
  } catch { /* /tmp 读不到就算了 */ }
  try {
    for (const n of fs.readdirSync(root)) {
      if (/\.(tmp|bak|orig)$/.test(n) || n.endsWith('~')) found.push(n)
    }
  } catch { /* 读不到就算了 */ }
  return found
}

/**
 * 跑数据不变量校验（只读）。
 * 用 spawnSync 而不是 execFileSync：脚本"有数据违规"时退出码是 1，
 * 那属于"检查结果"，不该被当成"脚本跑不起来"。
 */
async function runDataInvariants (root) {
  const script = path.join(root, 'scripts/check-data-invariants.mjs')
  if (!fs.existsSync(script)) {
    return { code: 127, stdout: '', reason: '找不到 scripts/check-data-invariants.mjs' }
  }
  const { spawnSync } = await import('node:child_process')
  const res = spawnSync(process.execPath, [script, '--allow-production'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env, NODE_ENV: 'production' }
  })
  if (res.error) {
    return { code: 127, stdout: String(res.stdout || ''), reason: res.error.message }
  }
  return { code: res.status === null ? 127 : res.status, stdout: String(res.stdout || ''), reason: null }
}

/**
 * 写巡检结果文件（最新一份，方便做趋势）。
 * 单独抽出来：**脚本自己出错时也要用**（否则旧的成功结果会冒充）。
 */
function writeReport (root, report) {
  try {
    const outDir = path.join(root, 'logs')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, 'health-check.json'), JSON.stringify(report, null, 2), 'utf8')
    return true
  } catch {
    return false
  }
}

async function main () {
  const args = process.argv.slice(2)
  const jsonOut = args.includes('--json')
  // --root 支持两种写法：--root=/path 与 --root /path
  //   （只支持等号形式时，"--root /path" 会被静默忽略 → 巡检的是**当前目录**，
  //    跑的人以为在看服务器，其实在看本地 —— 这种"看起来执行了"的坑很贵。）
  let rootArg = (args.find(a => a.startsWith('--root=')) || '').replace('--root=', '')
  if (!rootArg) {
    const i = args.indexOf('--root')
    if (i >= 0 && args[i + 1]) rootArg = args[i + 1]
  }
  const root = rootArg || process.env.HEALTHCHECK_ROOT || DEFAULT_ROOT

  const checks = []
  const backupDir = path.join(root, 'database/backups')

  try {
    // 0) 上一次巡检结果（读**旧**文件：它马上会被本次结果覆盖）
    //    —— 这一项就是"巡检自己过期了没"的判据。
    const prevReport = readJson(path.join(root, 'logs/health-check.json'))
    {
      const r = checkStale(prevReport?.nowMs ?? null, {
        maxAgeHours: Number(process.env.HEALTHCHECK_MAX_STALE_H || 36)
      })
      checks.push({ name: '巡检新鲜度', ok: r.ok, level: r.level, reason: r.reason })
    }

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
      const backups = pickDailyBackups(readDirEntries(backupDir))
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
    //    ⚠️ 只读 combined.log（winston 自己的日志）。
    //    PM2 的 out.log / err.log 是**另一个**文件，原来从不轮转也不看 ——
    //    第 73 轮加了 logrotate，日志目录大小单独有检查盯着。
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

    // 7) 磁盘使用率（第 73 轮）
    {
      const r = checkDiskUsage(readDiskUsage(root), {
        warnPercent: Number(process.env.HEALTHCHECK_DISK_WARN_PCT || 80),
        failPercent: Number(process.env.HEALTHCHECK_DISK_FAIL_PCT || 90)
      })
      checks.push({ name: '磁盘使用率', ok: r.ok, level: r.level, reason: r.reason })
    }

    // 8) 日志目录大小（第 73 轮：PM2 的 out/err 原来从不轮转）
    {
      const r = checkLogDirSize(readDirSize(path.join(root, 'logs')))
      checks.push({ name: '日志目录大小', ok: r.ok, level: r.level, reason: r.reason })
    }

    // 9) 异地备份标记（第 73 轮）
    {
      const marker = readJson(path.join(root, 'logs/offsite-backup.json'))
      const r = checkOffsiteMarker(marker, {
        maxAgeHours: Number(process.env.HEALTHCHECK_MAX_OFFSITE_AGE_H || 48)
      })
      checks.push({ name: '异地备份', ok: r.ok, reason: r.reason })
    }

    // 10) 数据不变量（第 73 轮）
    {
      const res = await runDataInvariants(root)
      if (res.reason) {
        checks.push({ name: '数据不变量', ok: false, reason: `校验脚本跑不起来：${res.reason}` })
      } else {
        const r = checkInvariantsResult(res.code, res.stdout)
        checks.push({ name: '数据不变量', ok: r.ok, reason: r.reason })
      }
    }

    // 11) 遗留临时文件 + 备份空壳（第 73 轮）
    {
      const r = checkLegacyTempFiles(findLegacyTempFiles(root))
      checks.push({ name: '遗留临时文件', ok: r.ok, level: r.level, reason: r.reason })

      const s = checkBackupShells(findBackupShells(backupDir))
      checks.push({ name: '备份空壳文件', ok: s.ok, reason: s.reason })
    }

    // 12) 部署前快照（第 73 轮）
    {
      const r = checkPredeploySnapshot(findLatestPredeploySnapshot(backupDir))
      checks.push({ name: '部署前快照', ok: r.ok, level: r.level, reason: r.reason })
    }

    // 13) 备份定时器是否 active（第 73 轮）
    {
      const unit = process.env.HEALTHCHECK_BACKUP_TIMER || 'universal-shop-backup.timer'
      const r = checkTimerActive(readSystemdState(unit), { unit })
      checks.push({ name: '备份定时器', ok: r.ok, level: r.level, reason: r.reason })
    }

    const report = { ...summarize(checks), checks, nowMs: Date.now(), root }

    // 落盘（最新一份，方便做趋势）
    writeReport(root, report)

    if (jsonOut) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(`🩺 生产巡检（${report.summary}）`)
      console.log('='.repeat(60))
      for (const c of report.checks) {
        const icon = !c.ok ? '❌' : (c.level === 'warn' ? '⚠️' : '✅')
        console.log(`  ${icon} ${c.name} —— ${c.reason}`)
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
  } catch (err) {
    /**
     * 脚本自己出错了（第 73 轮补的）。
     *
     * 以前这里只 process.exitCode = 2、**不写新文件** →
     * logs/health-check.json 里还留着**上一次那份"全绿"** →
     * 管理端首页继续显示"全绿"。脚本挂了反而是最需要告警的时候，
     * 却在报告里显示"一切正常" —— 这比不巡检更糟。
     *
     * 所以这里必须落一份"失败"结果。
     */
    const msg = err?.message || String(err)
    const report = {
      ok: false,
      failedCount: 1,
      warnCount: 0,
      total: 1,
      summary: `巡检脚本自身出错：${msg}`,
      checks: [{ name: '巡检脚本', ok: false, reason: msg }],
      nowMs: Date.now(),
      root,
      error: msg
    }
    const written = writeReport(root, report)
    console.error('❌ 巡检脚本自身出错：', msg)
    console.error(written
      ? `   已写入失败结果：${path.join(root, 'logs/health-check.json')}（管理端会显示红色）`
      : '   ⚠️ 连失败结果都写不进去（logs 目录不可写？）')
    process.exitCode = 2
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('❌ 巡检脚本自身出错：', err?.message || err)
    process.exitCode = 2
  })
}
