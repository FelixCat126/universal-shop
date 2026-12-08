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
 * ## 第 86 轮：三态（"红"只代表真事故）
 *
 * 以前有一批项在"**根本没配**"的情况下长期报红 —— 这叫告警疲劳：
 * 巡检天天红，人就学会无视它，真出事那天也不会看。
 *
 * | 情况 | 现在 | 例子 |
 * |---|---|---|
 * | 正常 | ✅ ok | 备份定时器 active |
 * | **未配置 / 未安装** | ⚠️ warn（计入"未配置项"） | 备份单元没装、没配 OSS 凭据、演练单元没装 |
 * | **坏了** | ❌ fail（真事故） | 单元 loaded 但 inactive/failed、备份太旧、有数据违规 |
 *
 * 另外把三种"**没查成**"从"**数据坏了**"里拆了出来：
 *   · 校验**超时** → 黄灯（这次没查完，不是数据坏了）
 *   · 校验**环境/参数不对**（退出码 2）→ 黄灯
 *   · 校验**查询失败**（退出码 3，连不上库/没权限）→ 红灯（查不了 ≠ 没毛病）
 *
 * ## 第 86 轮修掉的"假绿/假红"
 *
 * | 问题 | 以前 | 现在 |
 * |---|---|---|
 * | 日志目录大小 | `du -sk logs` —— logs 是软链，恒为 0（**假绿**） | `du -skL`（顺软链统计真实占用） |
 * | 备份空壳文件 | 只扫 backups **顶层** → 每日备份（`backups/<时间戳>/shop.sql.gz`）里的空壳扫不到 | 顶层 + 两层子目录都扫 |
 * | 崩溃重启基线 | 空文件 → `Number('')` = 0 → 增量 = 累计（**永久误红**） | 空/非数字 = **未知**，跳过并说明原因 |
 *
 * ## 环境变量（可选）
 *
 * | 变量 | 默认 | 作用 |
 * |---|---|---|
 * | HEALTHCHECK_MAX_BACKUP_AGE_H / HEALTHCHECK_MIN_BACKUPS | 36 / 2 | 备份新鲜度与份数阈值 |
 * | HEALTHCHECK_MAX_DRILL_AGE_D | 14 | 恢复演练最长时间 |
 * | HEALTHCHECK_MAX_RESTARTS | 5 | 部署后崩溃重启阈值 |
 * | HEALTHCHECK_MAX_ERRORS / HEALTHCHECK_LOG_WINDOW_H | 50 / 24 | error 日志条数与窗口 |
 * | HEALTHCHECK_DISK_WARN_PCT / HEALTHCHECK_DISK_FAIL_PCT | 80 / 90 | 磁盘水位 |
 * | HEALTHCHECK_MAX_OFFSITE_AGE_H | 48 | 异地备份标记有效期 |
 * | HEALTHCHECK_BACKUP_TIMER / HEALTHCHECK_DRILL_TIMER | universal-shop-backup.timer / universal-shop-restore-drill.timer | 检查哪个单元 |
 * | HEALTHCHECK_WEAK_PASSWORD_SCAN | 未开 | 打开弱口令扫描 |
 * | HEALTHCHECK_WEAK_SCAN_TIMEOUT_S / HEALTHCHECK_WEAK_SCAN_PER_ACCOUNT_S | 180 / 2 | 弱口令扫描超时（**按账号数自适应**：基础 + 账号数 × 每账号预算） |
 * | HEALTHCHECK_INVARIANTS_TIMEOUT_S | 180 | 数据不变量超时（**超时 ≠ 数据坏了**） |
 * | HEALTHCHECK_INVARIANTS_RECENT_DAYS | 未设（用脚本默认 30） | 缩小"近期严格"窗口，降开销 |
 * | HEALTHCHECK_INVARIANTS_RUN | 未设 | 只跑指定的几条检查（逗号分隔），降开销 |
 * | HEALTHCHECK_WEBHOOK_URL | 未设 | 告警通道 |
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
 *   ⚠️ 用**绝对路径**的 node：/usr/bin/node 是系统 Node 18，/usr/local/bin/node 才是 Node 22
 *      （与 deploy/systemd/universal-shop-health-check.service 的 ExecStart 保持一致；
 *        脚本内部 spawn 子进程用的是 process.execPath，runtime 不一致会静默跑偏）
 *
 *   /usr/local/bin/node scripts/production-health-check.mjs
 *   /usr/local/bin/node scripts/production-health-check.mjs --json
 *   /usr/local/bin/node scripts/production-health-check.mjs --root /home/app/universal-shop-v1.2.0/current
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import dotenv from 'dotenv'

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
export function checkBackups (backups, { maxBackupAgeHours = 36, minBackups = 2, nowMs = Date.now(), configured = true } = {}) {
  /**
   * 三态（第 86 轮）：**未配置** ≠ **坏了**。
   *
   * 备份入口（systemd timer）根本没装的时候，"一份备份都没有"是**配置问题**，
   * 不是事故 —— 报红只会让人学会忽略这一项（告警疲劳）。
   * configured=false 时只给黄灯，并写明"未配置"。
   */
  if (configured === false) {
    return {
      ok: true,
      level: 'warn',
      checkState: 'not-configured',
      reason: '未配置每日备份（备份入口未安装 / 未启用）—— 没有备份，但没有"备份坏掉"',
      count: backups.length,
      newestAgeHours: null
    }
  }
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
export function checkDrill (text, { maxDrillAgeDays = 14, nowMs = Date.now(), atMs = null, configured = true } = {}) {
  /**
   * 三态（第 86 轮）：演练单元**没装** → "从没跑过演练"是未配置，不是失败。
   */
  if (configured === false) {
    return {
      ok: true,
      level: 'warn',
      checkState: 'not-configured',
      reason: '未配置恢复演练（演练单元未安装）—— 没演练不等于演练失败',
      ageDays: null
    }
  }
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
  // 小体积别一律显示成 "0 MB"（刚启动时目录才几百 KB，显示 0 会让人以为"没读到"）
  const human = (b) => (b >= 1024 * 1024 * 1024
    ? `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`
    : b >= 1024 * 1024
      ? `${Math.round(b / 1024 / 1024)} MB`
      : `${Math.max(1, Math.round(b / 1024))} KB`)
  const mb = Math.round(bytes / 1024 / 1024)
  if (bytes >= failBytes) {
    return { ok: false, reason: `日志目录 ${human(bytes)}（阈值 ${Math.round(failBytes / 1024 / 1024)} MB）—— 日志在无限增长`, bytes }
  }
  if (bytes >= warnBytes) {
    return { ok: true, level: 'warn', reason: `日志目录 ${human(bytes)}（黄灯阈值 ${Math.round(warnBytes / 1024 / 1024)} MB）`, bytes }
  }
  return { ok: true, reason: `日志目录 ${human(bytes)}`, bytes }
}

/**
 * 异地备份标记。
 *
 * 标记由 scripts/db/backup-prod.sh 在**上传成功之后**写（logs/offsite-backup.json）。
 * 没有标记 = 异地备份从来没成功过 → 报红（本机备份挡不住机器坏）。
 */
export function checkOffsiteMarker (marker, { maxAgeHours = 48, nowMs = Date.now(), configured = true } = {}) {
  /**
   * 三态（第 86 轮）。
   *
   * 没有标记文件有两种完全不同的含义：
   *   1. **没配异地备份**（没有 OSS 凭据、没有 BACKUP_OFFSITE_DIR）
   *      → 备份脚本压根不会写标记 → 这是"未配置"，黄灯；
   *   2. **配了但没成功**（上传挂了 / 定时器停了）
   *      → 这是"坏了"，红灯。
   * 以前两种都报红 → 服务器上永远红这一项（OSS"只差凭据"）→ 告警疲劳。
   */
  if (!marker) {
    if (configured === false) {
      return {
        ok: true,
        level: 'warn',
        checkState: 'not-configured',
        reason: '未配置异地备份（没有 OSS 凭据，也没有 BACKUP_OFFSITE_DIR）—— 本机备份与生产同盘，机器坏了会一起没',
        ageHours: null
      }
    }
    return { ok: false, checkState: 'fail', reason: '没有异地备份标记 —— 备份与生产在同一台机器/同一块盘，机器坏了备份一起没', ageHours: null }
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
export function checkTimerActive (state, { unit = 'universal-shop-backup.timer', loadState = null } = {}) {
  /**
   * 三态（第 86 轮）。
   *
   * `systemctl is-active` 对**没安装**的单元也输出 "inactive"（退出码非 0）——
   * 以前把它一律当成"坏了" → 服务器上没装备份单元时**永远红**。
   * 现在用 LoadState 区分：
   *   not-found = 单元根本没装 → 未配置（黄灯）
   *   masked    = 人为禁用 → 未配置（黄灯）
   *   loaded    + ActiveState=active → 正常
   *   loaded    + ActiveState=inactive/failed → 坏了（红灯）
   */
  if (loadState === 'not-found') {
    return {
      ok: true,
      level: 'warn',
      checkState: 'not-configured',
      reason: `${unit} **未安装**（systemd 里没有这个单元）—— 未配置，不是故障`,
      state: null,
      loadState
    }
  }
  if (loadState === 'masked') {
    return {
      ok: true,
      level: 'warn',
      checkState: 'not-configured',
      reason: `${unit} 被 mask（人为禁用）—— 未启用，不是故障`,
      state: null,
      loadState
    }
  }
  if (state == null) {
    return { ok: true, level: 'warn', checkState: 'skipped', reason: '拿不到 systemd 状态（不是 systemd 环境？跳过）', state: null, loadState }
  }
  if (state !== 'active') {
    return { ok: false, checkState: 'fail', reason: `${unit} 不是 active（当前 ${state}）—— 每日 02:40 的备份不会跑`, state, loadState }
  }
  return { ok: true, reason: `${unit} active`, state, loadState }
}

/**
 * 数据不变量的结果判定。
 *
 * 退出码口径（见 scripts/check-data-invariants.mjs）：
 *   0 = 全部通过；1 = 有数据违规；2 = 环境/参数不对；3 = 查询失败（查不了，不是数据坏）；
 *   4 = 只有单条检查超时（其余通过）。
 * **1/3 算红，2/4 算黄**：查不了 ≠ 没毛病，但"没查完/跑不起来"与"数据坏了"必须分开。
 */
export function checkInvariantsResult (code, stdout = '') {
  /**
   * 退出码口径（见 scripts/check-data-invariants.mjs）：
   *   0 = 全部通过；1 = 有数据违规；2 = 环境/参数不对；3 = 查询失败（查不了，不是数据坏）。
   *
   * 第 86 轮：**超时**与**跑不起来**与**数据违规**必须分开（第 86 轮 M12）。
   * 以前"查不了"与"数据坏了"都写进同一条红色理由里，
   * 数据量涨上去 → 校验超时 → 报红"数据坏了" → 长期误报。
   * 现在：
   *   1 = 数据真的坏了      → 红灯
   *   2 = 环境/参数不对      → 黄灯（没查成，不是数据问题）
   *   3 = 查询失败（连不上）  → 红灯（**查不了 ≠ 没毛病**，是真问题）
   *   4 = 只有单条检查超时    → 黄灯（**没查完 ≠ 数据坏了**）
   *   整体超时               → 黄灯（见调用方 runDataInvariants）
   */
  if (code === 0) {
    return { ok: true, checkState: 'ok', reason: '数据不变量全部通过', code }
  }
  if (code === 1) {
    const m = stdout.match(/(\d+)\s*项检查有数据违规/)
    return { ok: false, checkState: 'fail', reason: m ? `数据不变量有 ${m[1]} 项违规（账实不符）` : '数据不变量有违规（账实不符）', code }
  }
  if (code === 2) {
    return {
      ok: true,
      level: 'warn',
      checkState: 'warn',
      reason: '数据不变量脚本**没跑起来**（环境/参数不对，退出码 2）—— 本次没查成，**不是数据坏了**',
      code
    }
  }
  if (code === 3) {
    return { ok: false, checkState: 'fail', reason: '数据不变量**查询失败**（查不了，不是数据坏 —— 连接/权限问题）', code }
  }
  if (code === 4) {
    /**
     * 退出码 4 = 只有**单条检查超时**（其余通过），既没有数据违规也没有连接/权限失败。
     *
     * 为什么必须是黄灯而不是红灯：每条检查现在有独立的 statement_timeout（默认 30s），
     * 数据量涨上去后某条反连接跑不完是**必然**的 —— 报红并写"连接/权限问题"会让人
     * 去查数据库连通性，而真正的问题是"这条查询太重"。
     */
    return {
      ok: true,
      level: 'warn',
      checkState: 'timeout',
      reason: '数据不变量有**单条检查超时**（这次没查完，**不是数据坏了**）—— 可用 HEALTHCHECK_INVARIANTS_RUN / _RECENT_DAYS 降开销，或调大 INVARIANTS_STATEMENT_TIMEOUT_MS',
      code
    }
  }
  return { ok: false, checkState: 'fail', reason: `数据不变量脚本没跑起来（退出码 ${code}）`, code }
}

/**
 * 迁移未应用检查（第 85 轮）。
 *
 * 为什么要有：迁移框架里 up() 返回 'skipped'（缺权限、表不存在）时
 * **不写** schema_migrations —— 这是对的（下次启动会重试），
 * 但早先启动只打一行 warn，**巡检 14 项里也没有这一项** →
 * 生产 DB 账号缺 CREATE INDEX 权限时，022 加的"门户商品描述"列始终缺失，
 * 门户继续空白、**没有任何告警**。
 *
 * 判据：schema_migrations 里的记录 与 src/server/migrations/*.js 的差集非空 → 报红。
 *
 * @param {string[]} appliedNames 库里 schema_migrations 的迁移名
 * @param {string[]} expectedNames 迁移文件里定义的迁移名
 */
export function checkMigrations (appliedNames, expectedNames) {
  const applied = new Set(appliedNames || [])
  const expected = expectedNames || []
  if (expected.length === 0) {
    return { ok: true, level: 'warn', reason: '找不到迁移文件（跳过）', missing: [] }
  }
  const missing = expected.filter(name => !applied.has(name))
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `有 ${missing.length} 条迁移未应用：${missing.join('、')} —— 结构可能停在旧版本（缺权限/表不存在时服务照常对外，门户会继续空白）`,
      missing
    }
  }
  const orphan = (appliedNames || []).filter(name => !expected.includes(name))
  return {
    ok: true,
    reason: orphan.length > 0
      ? `${expected.length} 条迁移全部已应用（另有 ${orphan.length} 条库里有记录但文件已不在）`
      : `${expected.length} 条迁移全部已应用`,
    missing: []
  }
}

/**
 * 共享的 sequelize 实例。
 *
 * ⚠️ 为什么要共享：`src/server/config/database.js` 是 **ESM 模块**，
 * import 同一个路径**永远拿到同一个实例**。谁先 close()，后面的人就撞上
 * "ConnectionManager.getConnection was called after the connection manager was closed"
 * （第 86 轮踩过：弱口令扫描数完账号把池关了 → 紧接着的「迁移未应用」查不了）。
 * 所以：一份实例、最后统一关（main() 的 finally）。
 */
let sharedSequelize = null
let sharedSequelizeClosed = false

async function getSharedSequelize (root) {
  if (sharedSequelize) return sharedSequelize
  const envFile = path.join(root, '.env')
  if (!process.env.DATABASE_URL && fs.existsSync(envFile)) {
    dotenv.config({ path: envFile })
  }
  const dbPath = path.join(root, 'src/server/config/database.js')
  if (!fs.existsSync(dbPath)) return null
  const { default: sequelize } = await import(pathToFileURL(dbPath).href)
  sharedSequelize = sequelize
  return sequelize
}

async function closeSharedSequelize () {
  if (sharedSequelize && !sharedSequelizeClosed) {
    sharedSequelizeClosed = true
    await sharedSequelize.close().catch(() => {})
  }
}

/**
 * 连库读 schema_migrations + 迁移目录里的期望名单（**只读**）。
 *
 * 只读的关键：不调用 ensureMigrationsTable（那是 CREATE TABLE），
 * 直接 SELECT —— 表不存在就说明迁移一次都没跑过，直接报红。
 */
async function readMigrationStatus (root) {
  const migrationsPath = path.join(root, 'src/server/migrations')
  const indexPath = path.join(migrationsPath, 'index.js')
  if (!fs.existsSync(indexPath)) {
    return { ok: true, level: 'warn', reason: '找不到 src/server/migrations（跳过）' }
  }
  const mig = await import(pathToFileURL(indexPath).href)
  const expected = (await mig.loadMigrations(migrationsPath)).map(m => m.name)

  const sequelize = await getSharedSequelize(root)
  if (!sequelize) {
    return { ok: true, level: 'warn', reason: '找不到 src/server/config/database.js（跳过）' }
  }
  const rows = await sequelize.query('SELECT name FROM schema_migrations', { type: 'SELECT' })
  const list = Array.isArray(rows) ? rows : (rows?.[0] || [])
  return checkMigrations(list.map(r => r.name), expected)
}

/**
 * 汇总判定：任何一项不通过 → 整体不通过。
 */
export function summarize (checks) {
  const failed = checks.filter(c => !c.ok)
  // 第 86 轮：**未配置**单独计数 —— 目标是"红只代表真事故"。
  const notConfigured = checks.filter(c => c.checkState === 'not-configured')
  // 黄灯**不重复计入未配置**：以前 `warned` 也把 not-configured 数进去，
  // 摘要会写"含 3 项黄灯：B、C、D；含 2 项未配置：C、D" —— 同一项被数两次，
  // 读的人得自己减一遍才知到到底有几项真黄灯。
  const warned = checks.filter(c => c.ok && c.level === 'warn' && c.checkState !== 'not-configured')
  const base = failed.length === 0
    ? `全部 ${checks.length} 项正常`
    : `${failed.length}/${checks.length} 项异常：${failed.map(f => f.name).join('、')}`
  const details = []
  if (warned.length) details.push(`含 ${warned.length} 项黄灯：${warned.map(w => w.name).join('、')}`)
  if (notConfigured.length) details.push(`含 ${notConfigured.length} 项未配置：${notConfigured.map(w => w.name).join('、')}`)
  return {
    ok: failed.length === 0,
    failedCount: failed.length,
    warnCount: warned.length,
    notConfiguredCount: notConfigured.length,
    total: checks.length,
    summary: details.length ? `${base}（${details.join('；')}）` : base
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

/**
 * 列出日志的轮转兄弟（logrotate：<name>-YYYYMMDD / <name>.1 / .gz），按 mtime 从新到旧。
 *
 * 第 92 轮：logrotate 用 copytruncate —— 轮转后当前文件是空的，真实记录在轮转文件里。
 * 巡检原来只读当前文件，于是「恢复演练」误报「从没跑过」、「错误统计」漏掉轮转走的 error。
 */
export function listRotatedLogs (file) {
  const dir = path.dirname(file)
  const base = path.basename(file)
  try {
    return fs.readdirSync(dir)
      .filter(n => n !== base && (n.startsWith(base + '-') || n.startsWith(base + '.')))
      .map(n => ({ name: n, full: path.join(dir, n), mtimeMs: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
  } catch {
    return []
  }
}

/** 读日志文本；.gz 自动解压 */
function readLogText (file) {
  try {
    if (file.endsWith('.gz')) return zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function safeMtime (file) {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/**
 * 恢复演练：取最新的非空日志。
 * 演练服务用 tee 覆盖写 + logrotate copytruncate → 当前文件往往是空的，
 * 最近一次演练的输出在最新的那个轮转文件里。
 */
export function readNewestNonEmptyLog (file, lines = 2000) {
  const candidates = [{ full: file, mtimeMs: safeMtime(file) }, ...listRotatedLogs(file)]
  for (const c of candidates) {
    const text = readLogText(c.full)
    if (text.trim()) return text.split('\n').slice(-lines).join('\n')
  }
  return ''
}

/**
 * 错误统计：当前文件 + 最近几个轮转文件（旧 → 新拼接）。
 * 只读当前文件的话，轮转走的那部分 error 会被漏掉 —— 24 小时窗口就形同虚设。
 */
export function readLogWithRotated (file, { lines = 20000, maxFiles = 3 } = {}) {
  const rotated = listRotatedLogs(file).slice(0, maxFiles).reverse()
  const parts = [...rotated.map(r => readLogText(r.full)), readLogText(file)]
  return parts.join('\n').split('\n').slice(-lines)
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
    const raw = fs.readFileSync(path.join(root, 'logs/pm2-restart-baseline.txt'), 'utf8')
    const baseline = parseRestartBaseline(raw)
    // ⚠️ 空文件 / 非数字 = **未知**（不是 0）。
    //   Number('') === 0 → 基线取 0 → 增量 = **累计**重启数 → 永久误红"崩溃 200 次"。
    //   写入方（deploy-on-server.sh）失败时会留下空文件，所以这里必须当"未知"。
    if (baseline == null) return null
    const delta = current - baseline
    return delta > 0 ? delta : 0
  } catch {
    return null
  }
}

/**
 * 解析 PM2 重启基线文件。兼容两种格式：
 *   1) 纯数字（旧格式）："202"
 *   2) 数字 + 时间戳（新格式，deploy-on-server.sh 现在写的）：
 *      "202\n# baseline written at 2026-12-05T15:04:05Z"
 *
 * 空 / 非数字 → null（**未知**）。
 */
export function parseRestartBaseline (raw) {
  if (raw == null) return null
  const text = String(raw).trim()
  if (!text) return null
  const first = text.split('\n')[0].trim()
  if (!first) return null
  const m = first.match(/-?\d+/)
  if (!m) return null
  const n = Number(m[0])
  return Number.isFinite(n) ? n : null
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

/**
 * 目录占用（字节）。拿不到就 null。
 *
 * ⚠️ 必须用 `-L`（dereference）：新结构里 `<root>/logs` 是指向共享目录的**软链**
 * （deploy-on-server.sh 的 link_shared），`du -sk` 只报**链接自身**大小（= 0），
 * 于是"日志目录大小"这一项永远是 0 → **假绿**（日志涨到 10GB 也看不出来）。
 * `du -skL` 才会顺着软链统计真实占用。
 */
export function readDirSize (dir) {
  try {
    const raw = execFileSync('du', ['-skL', dir], { encoding: 'utf8', timeout: 30_000 })
    const kb = Number((raw.trim().split(/\s+/)[0]) || '')
    return Number.isFinite(kb) ? kb * 1024 : null
  } catch {
    return null
  }
}

/**
 * systemd 单元状态。拿不到（没有 systemctl）就 null。
 *
 * 第 86 轮：光有 `is-active` 分不清"**没装**"与"**坏了**"——
 * 两者都输出 "inactive"。所以改成读 `systemctl show` 的 LoadState：
 *   not-found = 单元没安装；loaded = 装了（再看 ActiveState）。
 */
function readSystemdState (unit) {
  const info = readSystemdUnitInfo(unit)
  return info.activeState
}

/**
 * 读一个 systemd 单元的 LoadState / ActiveState。
 * @returns {{loadState: string|null, activeState: string|null}}
 */
function readSystemdUnitInfo (unit) {
  const empty = { loadState: null, activeState: null }
  try {
    const raw = execFileSync('systemctl', ['show', unit, '-p', 'LoadState', '-p', 'ActiveState'], {
      encoding: 'utf8',
      timeout: 10_000
    })
    const info = { loadState: null, activeState: null }
    for (const line of String(raw).split('\n')) {
      const m = line.match(/^(LoadState|ActiveState)=(.*)$/)
      if (!m) continue
      if (m[1] === 'LoadState') info.loadState = m[2].trim()
      else info.activeState = m[2].trim()
    }
    return info
  } catch (e) {
    // 某些 systemctl 版本对不存在的单元返回非 0，输出里仍然带着 LoadState=not-found
    const out = String(e?.stdout || '') + String(e?.stderr || '')
    const load = out.match(/LoadState=(\S+)/)
    if (load) {
      const active = out.match(/ActiveState=(\S+)/)
      return { loadState: load[1], activeState: active ? active[1] : null }
    }
    return empty
  }
}

/**
 * 备份目录里的"空壳"文件（解压后 < 1KB）。
 * 用 gzip -dc 数真实字节数。
 *
 * ⚠️ 第 86 轮：**每日备份是目录形式** `backups/<时间戳>/shop.sql.gz`
 * （scripts/db/backup-prod.sh：BACKUP_DIR="$BACKUP_ROOT/$TS"），
 * 而旧实现只扫 backups **顶层**的 *.sql.gz → 顶层永远匹配不到每日备份，
 * 只重复覆盖了"部署前快照"。第 71 轮在生产踩到的 20 字节 gzip 空壳
 * **正是在每日备份里** → 旧实现扫不到。
 * 现在：顶层 *.sql.gz（部署前快照）+ 最多两层子目录里的 *.sql.gz（每日备份）。
 */
export function findBackupShells (backupDir) {
  const shells = []
  const targets = []
  try {
    for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.sql.gz')) {
        targets.push({ rel: entry.name, full: path.join(backupDir, entry.name) })
      }
    }
  } catch {
    return shells
  }
  // 子目录（每日备份目录 / 手工归档目录）：限两层，避免无限递归
  let subDirs = []
  try {
    subDirs = fs.readdirSync(backupDir, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => path.join(backupDir, e.name))
  } catch {
    subDirs = []
  }
  for (const dir of subDirs) {
    let inner = []
    try {
      inner = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      inner = []
    }
    for (const e of inner) {
      if (e.isFile() && e.name.endsWith('.sql.gz')) {
        targets.push({ rel: path.join(path.basename(dir), e.name), full: path.join(dir, e.name) })
      } else if (e.isDirectory()) {
        // 第二层：<时间戳>/<子目录>/*.sql.gz
        let deeper = []
        try {
          deeper = fs.readdirSync(path.join(dir, e.name), { withFileTypes: true })
        } catch {
          deeper = []
        }
        for (const d of deeper) {
          if (d.isFile() && d.name.endsWith('.sql.gz')) {
            targets.push({
              rel: path.join(path.basename(dir), e.name, d.name),
              full: path.join(dir, e.name, d.name)
            })
          }
        }
      }
    }
  }
  // 50 个上限（第 73 轮定的）：超过就**只检查前 50 个**。
  // 以前这是**静默**的 —— 报告说"没有空壳文件"，其实只是没看到第 51 个之后的部分。
  // 现在把 truncated 用**不可枚举**属性挂在返回数组上：
  // 既不破坏既有断言（toEqual / toInclude / JSON.stringify 都看不到它），调用方又能说出"没查全"。
  Object.defineProperty(shells, 'truncated', { value: targets.length > 50, enumerable: false })
  for (const t of targets.slice(0, 50)) {
    const bytes = gunzipByteCount(t.full, 60_000)
    if (bytes < 1024) shells.push(t.rel)
  }
  return shells
}

/**
 * 解压后的**真实字节数**（第 86 轮修）。
 *
 * ⚠️ 不能用 `execFileSync('gzip', ['-dc'])` 把解压内容读进 Node：
 *   `maxBuffer` 默认只有 **1MB**，而生产转储解压后约 **1.16MB** → 抛 ENOBUFS →
 *   被 catch 当成「0 字节空壳」→ 巡检误报 **41 个空壳文件** + 「部署前快照没有回滚点」
 *   （备份其实好得很：压缩 196KB / 解压 1,158,903 字节）。
 *
 * 这里让 gzip 自己解压、`wc -c` 数字节，**完全不进 Node 内存**；
 * 解不开（损坏 / 不是 gzip）→ 返回 0，按空壳处理。
 */
function gunzipByteCount (file, timeout = 60_000) {
  try {
    const out = execFileSync('sh', ['-c', 'gzip -dc -- "$1" | wc -c', 'sh', file], { encoding: 'utf8', timeout })
    return parseInt(String(out).trim(), 10) || 0
  } catch {
    return 0
  }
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
  const bytes = gunzipByteCount(path.join(backupDir, name), 120_000)
  return { name, bytes }
}

/**
 * 遗留临时文件：
 *   - /tmp 里的部署残留（universal-shop-deploy-*）
 *   - 应用目录里的 .tmp / .bak / .orig / ~ 结尾文件
 */
export function findLegacyTempFiles (root) {
  const found = []
  try {
    for (const n of fs.readdirSync('/tmp')) {
      // 现行暂存目录是 `mktemp -d /tmp/universal-shop-deploy.XXXXXX`（**点号**），
      // 上传的产物包是 `universal-shop-v<版本>-<sha>.tar.gz` —— 两者都不匹配旧正则，
      // 于是**新增的残留永远看不见**（这项会永远停在旧数字上 = 假绿）。
      if (
        n.startsWith('universal-shop-deploy-') ||
        n.startsWith('universal-shop-deploy.') ||
        /^universal-shop-v.*\.tar\.gz$/.test(n)
      ) found.push(`/tmp/${n}`)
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
 *
 * 第 86 轮（M12）：**超时**必须与"跑不起来"、"数据违规"分开 ——
 * 数据量涨上去后全量反连接会超过超时，以前一律报红"数据坏了"（长期误报）。
 *
 * 开销开关（默认行为不变）：
 *   HEALTHCHECK_INVARIANTS_TIMEOUT_S    超时秒数（默认 180）
 *   HEALTHCHECK_INVARIANTS_RECENT_DAYS  近期窗口天数（不设 = 用脚本默认 30）
 *   HEALTHCHECK_INVARIANTS_RUN          只跑这几条检查（逗号分隔，见下方建议）
 */
async function runDataInvariants (root, { timeoutMs = 180_000 } = {}) {
  const script = path.join(root, 'scripts/check-data-invariants.mjs')
  if (!fs.existsSync(script)) {
    return { code: 127, stdout: '', reason: '找不到 scripts/check-data-invariants.mjs', missing: true }
  }
  const { spawnSync } = await import('node:child_process')
  const args = [script, '--allow-production']
  const recentDays = process.env.HEALTHCHECK_INVARIANTS_RECENT_DAYS
  if (recentDays) args.push(`--recent-days=${recentDays}`)
  const run = process.env.HEALTHCHECK_INVARIANTS_RUN
  if (run) args.push(`--run=${run}`)
  const res = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, NODE_ENV: 'production' }
  })
  if (res.error) {
    // 超时：spawnSync 会用 SIGTERM 杀掉子进程，error.code = ETIMEDOUT
    const timedOut = res.error.code === 'ETIMEDOUT' || res.signal === 'SIGTERM'
    return {
      code: timedOut ? 124 : 127,
      stdout: String(res.stdout || ''),
      reason: timedOut ? '超时' : res.error.message,
      timedOut
    }
  }
  return { code: res.status === null ? 127 : res.status, stdout: String(res.stdout || ''), reason: null, timedOut: false }
}

/**
 * 数一数要参与弱口令扫描的账号数（只读 count）。
 *
 * 用途（M13）：bcrypt 比对约 60~100ms/次 × 12 个候选 ≈ **1 秒/账号**，
 * 账号涨上去以后固定 180 秒的超时**必然**被打爆 → 报"扫描失败"（红）。
 * 拿到账号数才能按比例给超时。
 * 拿不到就返回 null（调用方退回基础超时）。
 */
async function countScanAccounts (root) {
  let sequelize = null
  try {
    sequelize = await getSharedSequelize(root)
    if (!sequelize) return null
    const rows = await sequelize.query(
      'SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM partners) + (SELECT count(*) FROM administrators) AS n',
      { type: 'SELECT' }
    )
    const list = Array.isArray(rows) ? rows : (rows?.[0] || [])
    const n = Number(list?.[0]?.n)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

/**
 * 异地备份**有没有配过**（只判断"配没配"，不看、不打印任何凭据值）。
 *
 * 判据来源：scripts/db/backup-prod.sh 只在配了 BACKUP_OFFSITE_DIR
 * 或 OSS_ACCESS_KEY_ID/SECRET/BUCKET 时才写 logs/offsite-backup.json。
 * 服务器上目前两者都没配（RUNTIME.md：OSS"只差凭据"）→ 这一项只能是"未配置"。
 */
function readOffsiteConfig (root) {
  const sources = []
  if (process.env.BACKUP_OFFSITE_DIR) sources.push('进程环境 BACKUP_OFFSITE_DIR')
  if (process.env.OSS_ACCESS_KEY_ID && process.env.OSS_ACCESS_KEY_SECRET && process.env.OSS_BUCKET) {
    sources.push('进程环境 OSS 凭据')
  }
  for (const f of [path.join(root, '.env'), '/etc/universal-shop/backup.env']) {
    let text = ''
    try {
      text = fs.readFileSync(f, 'utf8')
    } catch {
      continue
    }
    if (/^\s*BACKUP_OFFSITE_DIR\s*=\s*\S/m.test(text)) sources.push(`${f} 的 BACKUP_OFFSITE_DIR`)
    if (/^\s*OSS_ACCESS_KEY_ID\s*=\s*\S/m.test(text) && /^\s*OSS_BUCKET\s*=\s*\S/m.test(text)) {
      sources.push(`${f} 的 OSS 凭据`)
    }
  }
  try {
    // 只看**键名**，绝不打印值（值是密钥）
    const raw = execFileSync('systemctl', ['show', 'universal-shop-backup.service', '-p', 'Environment'], {
      encoding: 'utf8',
      timeout: 10_000
    })
    if (/OSS_ACCESS_KEY_ID=/.test(String(raw)) || /BACKUP_OFFSITE_DIR=/.test(String(raw))) {
      sources.push('备份 systemd 单元的 Environment')
    }
  } catch { /* 没有 systemd / 没有这个单元 */ }
  return { configured: sources.length > 0, sources }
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

  /**
   * 第 86 轮：先摸清"备份 / 演练"两个 systemd 单元**装没装** ——
   * 没装 = **未配置**（黄灯），装了但 inactive/failed = **坏了**（红灯）。
   * 以前一律按"坏了"报红 → 服务器上没装单元时**永远红**（告警疲劳）。
   */
  const backupTimerUnit = process.env.HEALTHCHECK_BACKUP_TIMER || 'universal-shop-backup.timer'
  const drillTimerUnit = process.env.HEALTHCHECK_DRILL_TIMER || 'universal-shop-restore-drill.timer'
  const backupTimerInfo = readSystemdUnitInfo(backupTimerUnit)
  const drillTimerInfo = readSystemdUnitInfo(drillTimerUnit)
  // loadState 读不到（非 systemd 环境）时按"装了"处理 —— 不凭空降级成黄灯
  const backupTimerInstalled = backupTimerInfo.loadState !== 'not-found'
  const drillInstalled = drillTimerInfo.loadState !== 'not-found'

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

    // 1) 服务存活（探**就绪**探针 /readyz）
    //    既然已经把"存活 / 就绪"分成两个探针，巡检就该探就绪的那个 ——
    //    否则数据库一抖，巡检报"服务活着"，而用户拿到的是 500。
    //    /readyz 与 /api/health 同口径，且形状一致（success/ready/timestamp）。
    {
      const url = process.env.HEALTHCHECK_URL || 'http://127.0.0.1:3000/readyz'
      let res = null
      let body = {}
      let note = ''
      try {
        res = await fetch(url, { signal: AbortSignal.timeout(8000) })
        body = await res.json().catch(() => ({}))
        // 旧版本没有 /readyz：未知路径会被 SPA 兜底**重定向（302）**或 404 →
        // 回退 /api/health（与部署脚本 probe_health 同口径），否则回滚到旧版本时会假红。
        if (!res.ok && (res.status === 404 || (res.status >= 300 && res.status < 400))) {
          const fallback = url.replace(/\/readyz$/, '/api/health')
          note = `（/readyz 不可用 HTTP ${res.status}，已回退 ${fallback}）`
          res = await fetch(fallback, { signal: AbortSignal.timeout(8000) })
          body = await res.json().catch(() => ({}))
        }
      } catch (e) {
        checks.push({ name: '服务存活', ok: false, reason: `连不上：${e.message}` })
      }
      if (res) {
        const healthy = res.ok && body.ready === true
        checks.push({
          name: '服务存活',
          ok: healthy,
          reason: healthy ? `健康检查通过${note}` : `HTTP ${res.status} ready=${body.ready}${note}`
        })
      }
    }

    // 2) 备份新鲜度与份数
    {
      const backups = pickDailyBackups(readDirEntries(backupDir))
      const r = checkBackups(backups, {
        maxBackupAgeHours: Number(process.env.HEALTHCHECK_MAX_BACKUP_AGE_H || 36),
        minBackups: Number(process.env.HEALTHCHECK_MIN_BACKUPS || 2),
        configured: backupTimerInstalled
      })
      checks.push({ name: '每日备份', ok: r.ok, level: r.level, checkState: r.checkState, reason: r.reason })
    }

    // 2.5) 上传静态目录（商品图 / 头像）
    //    第 92 轮事故：release 里的 public/uploads 软链少了一层 .. → 断链 → 商品图全部 404，
    //    而当时 15 项巡检全绿（没有任何一项看上传目录）。这一项就是为它加的。
    {
      const uploadsDir = path.join(root, 'public/uploads')
      const productsDir = path.join(uploadsDir, 'products')
      let ok = false
      let reason = ''
      try {
        const st = fs.statSync(uploadsDir) // 断链时 statSync 直接抛 ENOENT
        if (!st.isDirectory()) {
          reason = 'public/uploads 不是目录'
        } else {
          const files = fs.readdirSync(productsDir).filter(f => /\.(webp|jpg|jpeg|png)$/i.test(f))
          if (files.length === 0) {
            ok = true
            reason = 'public/uploads 可达（暂无商品图）'
          } else {
            const fst = fs.statSync(path.join(productsDir, files[0]))
            ok = fst.size > 0
            reason = ok ? `public/uploads 可达，商品图 ${files.length} 张` : `商品图 ${files[0]} 是空文件`
          }
        }
      } catch (e) {
        reason = `public/uploads 不可达：${e.code || e.message}（软链断了？商品图会 404）`
      }
      checks.push({ name: '上传静态目录', ok, reason })
    }

    // 3) 恢复演练
    {
      const drillFile = path.join(root, 'logs/restore-drill.log')
      const r = checkDrill(readNewestNonEmptyLog(drillFile, 2000), {
        maxDrillAgeDays: Number(process.env.HEALTHCHECK_MAX_DRILL_AGE_D || 14),
        configured: drillInstalled
      })
      checks.push({ name: '恢复演练', ok: r.ok, level: r.level, checkState: r.checkState, reason: r.reason })
    }

    // 4) 接口 5xx（error 级日志）
    //    ⚠️ 只读 combined.log（winston 自己的日志）。
    //    PM2 的 out.log / err.log 是**另一个**文件，原来从不轮转也不看 ——
    //    第 73 轮加了 logrotate，日志目录大小单独有检查盯着。
    {
      const lines = readLogWithRotated(path.join(root, 'logs/combined.log'), { lines: 20000, maxFiles: 3 })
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
        /**
         * 超时**按账号数自适应**（第 86 轮 M13）。
         *
         * 成本：bcrypt 比对 60~100ms/次 × 12 个候选 ≈ **1 秒/账号**。
         * 固定 180 秒 → 账号超过约 180 个**必然**超时 → 报"扫描失败"（红），
         * 而且用户越多越必然发生。
         * 现在：超时 = 基础 180s + 账号数 × 每账号预算（默认 2s）。
         */
        const baseTimeout = Number(process.env.HEALTHCHECK_WEAK_SCAN_TIMEOUT_S || 180)
        const perAccount = Number(process.env.HEALTHCHECK_WEAK_SCAN_PER_ACCOUNT_S || 2)
        const accounts = await countScanAccounts(root)
        const timeoutMs = Math.round((baseTimeout + (accounts || 0) * perAccount) * 1000)
        // 先删掉上一次的旧结果：扫描器这次没跑完时，不能拿旧文件冒充新结果
        try { fs.rmSync(outFile, { force: true }) } catch { /* 没有旧文件就算了 */ }
        const res = spawnSync(process.execPath, [script, `--out=${outFile}`], {
          cwd: root,
          encoding: 'utf8',
          timeout: timeoutMs
        })
        if (res.error && (res.error.code === 'ETIMEDOUT' || res.signal === 'SIGTERM')) {
          // 超时 = **这次没查完**，不是"扫描失败"，更不是"有弱口令"
          checks.push({
            name: '弱口令',
            ok: true,
            level: 'warn',
            checkState: 'timeout',
            reason: `弱口令扫描**超时**（${Math.round(timeoutMs / 1000)}s 没跑完${accounts != null ? `，约 ${accounts} 个账号` : ''}）—— 这次没查完，**不是"扫描失败"**。可用 HEALTHCHECK_WEAK_SCAN_TIMEOUT_S 调大、HEALTHCHECK_WEAK_SCAN_PER_ACCOUNT_S 调每账号预算`
          })
        } else if (!fs.existsSync(outFile)) {
          throw new Error(`扫描器没有产出结果文件：${String(res.stderr || '').slice(0, 200)}`)
        } else {
          const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'))
          const hits = parsed.hits || []
          checks.push({
            name: '弱口令',
            ok: hits.length === 0,
            checkState: hits.length === 0 ? 'ok' : 'fail',
            reason: hits.length === 0
              ? `扫了 ${parsed.scanned} 个账号，没有弱口令`
              : `${hits.length} 个账号用了弱口令：${hits.map(h => `${h.kind}「${h.account}」`).join('、')}`
          })
        }
      } catch (e) {
        // 扫描器自己出错 → 查不了（不是"没问题"）
        checks.push({ name: '弱口令', ok: false, checkState: 'fail', reason: `扫描失败：${e.message}` })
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
      const offsite = readOffsiteConfig(root)
      const marker = readJson(path.join(root, 'logs/offsite-backup.json'))
      const r = checkOffsiteMarker(marker, {
        maxAgeHours: Number(process.env.HEALTHCHECK_MAX_OFFSITE_AGE_H || 48),
        configured: offsite.configured
      })
      checks.push({ name: '异地备份', ok: r.ok, level: r.level, checkState: r.checkState, reason: r.reason })
    }

    // 10) 数据不变量（第 73 轮；第 86 轮拆成三态）
    //    ① 超时（没查完）② 跑不起来（环境/参数不对）③ 数据真的坏了
    //    超时**不能**显示成"数据坏了" —— 数据量涨上去必然超时，那是误报。
    {
      const invTimeoutSec = Number(process.env.HEALTHCHECK_INVARIANTS_TIMEOUT_S || 180)
      const res = await runDataInvariants(root, { timeoutMs: invTimeoutSec * 1000 })
      if (res.missing) {
        checks.push({
          name: '数据不变量',
          ok: true,
          level: 'warn',
          checkState: 'not-configured',
          reason: '未安装 scripts/check-data-invariants.mjs —— 未配置校验，不是数据坏了'
        })
      } else if (res.timedOut) {
        checks.push({
          name: '数据不变量',
          ok: true,
          level: 'warn',
          checkState: 'timeout',
          reason: `数据不变量校验**超时**（${invTimeoutSec}s 没跑完）—— 这次**没查完**，不是数据坏了。可用 HEALTHCHECK_INVARIANTS_RECENT_DAYS / HEALTHCHECK_INVARIANTS_RUN 降开销，或调大 HEALTHCHECK_INVARIANTS_TIMEOUT_S`
        })
      } else if (res.reason) {
        checks.push({ name: '数据不变量', ok: false, checkState: 'fail', reason: `校验脚本跑不起来：${res.reason}` })
      } else {
        const r = checkInvariantsResult(res.code, res.stdout)
        checks.push({ name: '数据不变量', ok: r.ok, level: r.level, checkState: r.checkState, reason: r.reason })
      }
    }

    // 11) 遗留临时文件 + 备份空壳（第 73 轮）
    {
      const r = checkLegacyTempFiles(findLegacyTempFiles(root))
      checks.push({ name: '遗留临时文件', ok: r.ok, level: r.level, reason: r.reason })

      const shellList = findBackupShells(backupDir)
      const s = checkBackupShells(shellList)
      if (shellList.truncated) {
        // 上限是 50 个文件：超了必须说出来，否则"没有空壳文件"是假绿
        s.reason = `${s.reason}（⚠️ 备份文件超过 50 个，只检查了前 50 个 —— 其余未检查）`
      }
      checks.push({ name: '备份空壳文件', ok: s.ok, reason: s.reason })
    }

    // 12) 部署前快照（第 73 轮）
    {
      const r = checkPredeploySnapshot(findLatestPredeploySnapshot(backupDir))
      checks.push({ name: '部署前快照', ok: r.ok, level: r.level, reason: r.reason })
    }

    // 13) 备份定时器是否 active（第 73 轮；第 86 轮区分"没装"与"坏了"）
    {
      const r = checkTimerActive(backupTimerInfo.activeState, {
        unit: backupTimerUnit,
        loadState: backupTimerInfo.loadState
      })
      checks.push({ name: '备份定时器', ok: r.ok, level: r.level, checkState: r.checkState, reason: r.reason })
    }

    // 14) 迁移是否全部应用（第 85 轮）
    //    查不了 ≠ 没毛病：连不上库 / 表不存在一律报红。
    {
      try {
        const r = await readMigrationStatus(root)
        checks.push({ name: '迁移未应用', ok: r.ok, level: r.level, reason: r.reason })
      } catch (e) {
        checks.push({ name: '迁移未应用', ok: false, reason: `查不了迁移状态：${e.message}` })
      }
    }

    // 第 86 轮：统一补齐三态字段（ok / warn / fail / not-configured / timeout）
    for (const c of checks) {
      if (!c.checkState) c.checkState = !c.ok ? 'fail' : (c.level === 'warn' ? 'warn' : 'ok')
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
      // 第 86 轮：把"未配置"单独点出来 —— 目标是"红只代表真事故"
      if (report.notConfiguredCount > 0) {
        const names = report.checks.filter(c => c.checkState === 'not-configured').map(c => c.name)
        console.log(`  ℹ️  未配置 ${report.notConfiguredCount} 项（不算事故，但也没有保障）：${names.join('、')}`)
      }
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
  } finally {
    // 共享的数据库连接池：最后统一关（不关的话进程挂着不退）
    await closeSharedSequelize()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('❌ 巡检脚本自身出错：', err?.message || err)
    process.exitCode = 2
  })
}
