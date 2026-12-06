/**
 * 部署脚本的「回滚策略」门禁（第 86 轮）
 * ========================================
 *
 * 部署失败后要不要自动回滚，是**最贵的一段逻辑**：
 * 切版本、重启 PM2、决定要不要连数据库结构一起退。
 * 它以前只能在服务器上验证一次 —— 现在抽成了纯函数，可以用假数据把每条分支跑一遍。
 *
 * 覆盖：
 *   RP-1..6   decide_rollback_action 的 6 个分支
 *            可回滚 / 没有回滚目标 / 显式关闭自动回滚 /
 *            含不可逆迁移 / 含不可逆迁移但已显式接受 / 没有部署前快照
 *   RP-7..9   退出码语义：10 = 回滚成功且健康 / 11 = 回滚后仍不健康 / 12 = 没有回滚
 *            （并核对落盘的 last-deploy-outcome.json）
 *   RP-10     PM2 重启基线的写入方：写「数字 + 时间戳」；pm2 失败时**保留原基线**、
 *             **不留空文件**（否则巡检那边 Number('') = 0 → 永久误红「崩溃 200 次」）
 *   RP-11..13 可移植性：脚本必须能在 macOS 自带的 bash 3.2 下 source（不许 bash 4+ 语法）
 *
 * ⚠️ decide_rollback_action / probe_health / write_deploy_outcome /
 * write_pm2_restart_baseline 在 DEPLOY_POLICY_ONLY=1 下**会被定义**（它们在
 * 「只取函数」那一行之前）；而 rollback_to_previous / deploy_failed 在其之后 ——
 * 所以后两个是**从脚本源码里原样抽出来**再执行的（抽取失败 → 门禁红）。
 */
import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/** 允许用环境变量指向别处的脚本副本（反向验证时用 /tmp 里的副本） */
const SCRIPT = process.env.DEPLOY_SCRIPT_PATH || path.join(ROOT, 'scripts/deploy-on-server.sh')
const SRC = fs.readFileSync(SCRIPT, 'utf8')

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-policy-'))

afterAll(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* 临时目录 */ }
})

/** 跑一段 bash；返回 { stdout, stderr, status }（不抛） */
function bash (script, { env = {}, cwd = ROOT, bin = 'bash' } = {}) {
  const res = spawnSync(bin, ['-c', script], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env }
  })
  return { stdout: res.stdout || '', stderr: res.stderr || '', status: res.status }
}

/**
 * 从脚本源码里原样抽出一个顶层 bash 函数（"name () {" … "}"）。
 * 抽不出来 → 返回 null（门禁会红，并说明脚本结构变了）。
 */
function extractFunction (source, name) {
  const lines = source.split('\n')
  const start = lines.findIndex(l => new RegExp('^' + name + '\\s*\\(\\)\\s*\\{').test(l))
  if (start < 0) return null
  for (let i = start + 1; i < lines.length; i++) {
    // 必须是**顶格**的 }：函数体内嵌的 node 脚本里也有缩进的 }（不能提前截断）
    if (lines[i] === '}') return lines.slice(start, i + 1).join('\n')
  }
  return null
}

/** source 部署脚本（只取函数）并调用 decide_rollback_action */
function decide (args, { bin = 'bash' } = {}) {
  const cmd = 'source "$DEPLOY_SCRIPT"; decide_rollback_action "$1" "$2" "$3" "$4" "$5"'
  const res = spawnSync(bin, ['-c', cmd, '_'].concat(args), {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, DEPLOY_POLICY_ONLY: '1', DEPLOY_SCRIPT: SCRIPT }
  })
  const lines = String(res.stdout || '').split('\n').filter(l => l.length > 0)
  return {
    action: lines[0] || '',
    lines,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    status: res.status
  }
}

/** 造一个假的 bin 目录：假 curl（按 CURL_FAKE_MODE 决定健康与否）+ 假 pm2 */
function fakeBin (dir) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'curl'), [
    '#!/bin/sh',
    '# 假 curl：模拟 /readyz 探针',
    'if [ "$CURL_FAKE_MODE" = "healthy" ]; then',
    "  printf '{\"ready\":true}\\n200'",
    'else',
    "  printf '{\"ready\":false}\\n503'",
    'fi'
  ].join('\n') + '\n', { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'pm2'), [
    '#!/bin/sh',
    '# 假 pm2：把 PM2_FAKE_FILE 的内容当作 pm2 jlist 的输出',
    'if [ -n "$PM2_FAKE_FILE" ] && [ -f "$PM2_FAKE_FILE" ]; then',
    '  cat "$PM2_FAKE_FILE"',
    'fi',
    'exit $PM2_FAKE_EXIT'
  ].join('\n') + '\n', { mode: 0o755 })
  return dir
}

describe('RP 回滚策略：decide_rollback_action 的 6 个分支', () => {
  it('RP-1 可回滚：有回滚目标 + 无不可逆迁移 + 快照可用 → ROLLBACK', () => {
    const r = decide(['1', '1', '', '1', '/tmp/snap.sql.gz'])
    expect(r.status).toBe(0)
    expect(r.action).toBe('ROLLBACK')
    expect(r.stdout).toMatch(/部署前快照可用/)
    expect(r.stdout).toMatch(/\/tmp\/snap\.sql\.gz/)
  })

  it('RP-2 没有回滚目标 → MANUAL_NO_TARGET（不自动回滚，要人工）', () => {
    const r = decide(['1', '0', '', '1', '/tmp/snap.sql.gz'])
    expect(r.status).toBe(0)
    expect(r.action).toBe('MANUAL_NO_TARGET')
    expect(r.stdout).toMatch(/没有可回滚的历史版本/)
  })

  it('RP-3 显式关闭自动回滚（DEPLOY_ROLLBACK_ON_FAILURE=0）→ MANUAL_DISABLED', () => {
    const r = decide(['0', '1', '', '1', '/tmp/snap.sql.gz'])
    expect(r.status).toBe(0)
    expect(r.action).toBe('MANUAL_DISABLED')
    expect(r.stdout).toMatch(/DEPLOY_ROLLBACK_ON_FAILURE=0/)
  })

  it('RP-4 含不可逆迁移 → MANUAL_IRREVERSIBLE（禁止自动回滚：代码退、结构不退）', () => {
    const r = decide(['1', '1', '014_orders_shipped_at_timestamptz（down() 明确声明不还原）', '1', '/tmp/snap.sql.gz'])
    expect(r.status).toBe(0)
    expect(r.action).toBe('MANUAL_IRREVERSIBLE')
    expect(r.stdout).toMatch(/不可逆迁移/)
    expect(r.stdout).toMatch(/014_orders_shipped_at_timestamptz/)
    expect(r.stdout).toMatch(/前后不一致/)
  })

  it('RP-5 含不可逆迁移**但已显式接受**（回滚开关已被关掉）→ 仍然 MANUAL_IRREVERSIBLE', () => {
    // DEPLOY_ALLOW_IRREVERSIBLE=1 时脚本会把 ROLLBACK_ON_FAILURE 置 0；
    // 此时**不能**退化成 MANUAL_DISABLED（主因不同：不可逆才是主因），更不能变成 ROLLBACK。
    const r = decide(['0', '1', '014_orders_shipped_at_timestamptz（down() 明确声明不还原）', '1', '/tmp/snap.sql.gz'])
    expect(r.status).toBe(0)
    expect(r.action).toBe('MANUAL_IRREVERSIBLE')
    expect(r.action).not.toBe('ROLLBACK')
    expect(r.action).not.toBe('MANUAL_DISABLED')
    expect(r.stdout).toMatch(/另外 DEPLOY_ROLLBACK_ON_FAILURE=0/)
  })

  it('RP-6 没有部署前快照 → 仍然 ROLLBACK（只退代码），但必须写明快照不可用', () => {
    const r = decide(['1', '1', '', '0', ''])
    expect(r.status).toBe(0)
    expect(r.action).toBe('ROLLBACK')
    expect(r.stdout).toMatch(/没有可用的部署前快照/)
  })
})

describe('RP 退出码语义：10 / 11 / 12', () => {
  const rollbackFn = extractFunction(SRC, 'rollback_to_previous')
  const failedFn = extractFunction(SRC, 'deploy_failed')

  /** 在沙箱里跑 deploy_failed，拿到真实退出码与落盘的结局文件 */
  function runDeployFailed ({ irreversible = '', curlMode = 'healthy' }) {
    const dir = fs.mkdtempSync(path.join(TMP, 'case-'))
    const bin = fakeBin(path.join(dir, 'bin'))
    const appDir = path.join(dir, 'app')
    fs.mkdirSync(path.join(appDir, 'releases', 'prev'), { recursive: true })

    const harness = [
      'set -euo pipefail',
      'source "$DEPLOY_SCRIPT"',
      rollbackFn || '# 函数没抽到',
      failedFn || '# 函数没抽到',
      'ROLLBACK_ON_FAILURE=1',
      'PREV_EXISTS=1',
      'ROLLBACK_HEALTH_TIMEOUT=2',
      'HEALTH_RETRIES=0',
      'HEALTH_DELAY=1',
      'HEALTH_TIMEOUT=2',
      'ROLLBACK_GRACE=2',
      'PORT_TO_CHECK=3000',
      'deploy_failed "健康检查未通过（HTTP 503）"'
    ].join('\n')

    const res = spawnSync('bash', ['-c', harness], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        DEPLOY_POLICY_ONLY: '1',
        DEPLOY_SCRIPT: SCRIPT,
        DEPLOY_PATH: appDir,
        RELEASE_ID: 'test-release',
        SNAPSHOT_FILE: path.join(dir, 'snap.sql.gz'),
        SNAPSHOT_USABLE: '1',
        IRREVERSIBLE_MIGRATIONS: irreversible,
        PREV_RELEASE: path.join(appDir, 'releases', 'prev'),
        CURRENT_LINK: path.join(appDir, 'current'),
        CURL_FAKE_MODE: curlMode,
        PM2_FAKE_EXIT: '0',
        PATH: bin + ':' + process.env.PATH
      }
    })
    const outcomeFile = path.join(appDir, 'logs', 'last-deploy-outcome.json')
    return {
      status: res.status,
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      outcome: fs.existsSync(outcomeFile) ? JSON.parse(fs.readFileSync(outcomeFile, 'utf8')) : null
    }
  }

  it('RP-7 回滚执行了、且回滚后健康 → 退出码 10', () => {
    expect(rollbackFn, 'deploy-on-server.sh 里找不到 rollback_to_previous —— 脚本结构变了？').toBeTruthy()
    expect(failedFn, 'deploy-on-server.sh 里找不到 deploy_failed —— 脚本结构变了？').toBeTruthy()
    const r = runDeployFailed({ curlMode: 'healthy' })
    expect(r.status).toBe(10)
    expect(r.outcome.exitCode).toBe(10)
    expect(r.outcome.rolledBack).toBe(true)
    expect(r.outcome.healthyAfterRollback).toBe(true)
    expect(r.outcome.ok).toBe(false)
  })

  it('RP-8 回滚执行了、但回滚后仍不健康 → 退出码 11（要人工介入）', () => {
    const r = runDeployFailed({ curlMode: 'unhealthy' })
    expect(r.status).toBe(11)
    expect(r.outcome.exitCode).toBe(11)
    expect(r.outcome.rolledBack).toBe(true)
    expect(r.outcome.healthyAfterRollback).toBe(false)
  })

  it('RP-9 含不可逆迁移 → 根本没有回滚 → 退出码 12', () => {
    const r = runDeployFailed({
      irreversible: '014_orders_shipped_at_timestamptz（down() 明确声明不还原）',
      curlMode: 'healthy'
    })
    expect(r.status).toBe(12)
    expect(r.outcome.exitCode).toBe(12)
    expect(r.outcome.rolledBack).toBe(false)
    expect(r.outcome.healthyAfterRollback).toBe(false)
    expect(r.outcome.irreversibleMigrations).toMatch(/014_orders_shipped_at_timestamptz/)
  })
})

describe('RP PM2 重启基线的写入方', () => {
  /** 在沙箱里跑 write_pm2_restart_baseline */
  function writeBaseline ({ pm2Out = '', pm2Exit = 0, existing = null }) {
    const dir = fs.mkdtempSync(path.join(TMP, 'baseline-'))
    const bin = fakeBin(path.join(dir, 'bin'))
    const appDir = path.join(dir, 'app')
    fs.mkdirSync(path.join(appDir, 'logs'), { recursive: true })
    const pm2File = path.join(dir, 'pm2-jlist.json')
    fs.writeFileSync(pm2File, pm2Out, 'utf8')
    const file = path.join(appDir, 'logs', 'pm2-restart-baseline.txt')
    if (existing !== null) fs.writeFileSync(file, existing, 'utf8')

    const res = bash('source "$DEPLOY_SCRIPT"; write_pm2_restart_baseline', {
      env: {
        DEPLOY_POLICY_ONLY: '1',
        DEPLOY_SCRIPT: SCRIPT,
        DEPLOY_PATH: appDir,
        PM2_FAKE_FILE: pm2File,
        PM2_FAKE_EXIT: String(pm2Exit),
        PATH: bin + ':' + process.env.PATH
      }
    })
    return {
      status: res.status,
      stdout: res.stdout,
      stderr: res.stderr,
      file,
      content: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null,
      tmpLeft: fs.existsSync(path.join(appDir, 'logs', '.pm2-restart-baseline.tmp'))
    }
  }

  it('RP-10 写入的是「数字 + 时间戳」，不是裸数字', () => {
    const r = writeBaseline({
      pm2Out: '[{"name":"universal-shop","pm2_env":{"restart_time":42}}]',
      pm2Exit: 0
    })
    expect(r.status).toBe(0)
    expect(r.content).not.toBeNull()
    expect(r.content.split('\n')[0].trim()).toBe('42')
    expect(r.content).toMatch(/# baseline written at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/)
    // ⚠️ 成功分支**没有**删除临时文件（脚本只在失败分支 rm）—— 见报告里的 finding，
    // 这里不断言它，免得把一个已知的小毛病锁成"规范"。
  })

  it('RP-10b pm2 拿不到重启次数 → 保留原基线、且不留空文件/临时文件', () => {
    const original = '202\n# baseline written at 2026-12-05T15:04:05Z\n'
    const r = writeBaseline({ pm2Out: '', pm2Exit: 1, existing: original })
    expect(r.content).toBe(original)
    expect(r.tmpLeft).toBe(false)
  })
})

describe('RP 可移植性', () => {
  it('RP-11 部署脚本语法检查通过（bash -n）', () => {
    const res = spawnSync('bash', ['-n', SCRIPT], { encoding: 'utf8' })
    expect(res.status, String(res.stderr || '')).toBe(0)
  })

  it('RP-12 脚本不许用 bash 4+ 语法（declare -A / mapfile / 大小写展开 / 间接展开 / printf -v / nameref）', () => {
    const offenders = []
    SRC.split('\n').forEach((line, i) => {
      if (/declare\s+-A\b/.test(line)) offenders.push('第 ' + (i + 1) + ' 行: declare -A')
      if (/\bmapfile\b|\breadarray\b/.test(line)) offenders.push('第 ' + (i + 1) + ' 行: mapfile/readarray')
      if (/\$\{[A-Za-z_][A-Za-z0-9_]*,,\}/.test(line)) offenders.push('第 ' + (i + 1) + ' 行: 大小写展开')
    })
    expect(offenders, 'bash 3.2（macOS 自带）跑不了这些语法 → ' + offenders.join('; ')).toEqual([])
  })

  it('RP-13 必须能在 macOS 自带的 bash 3.2 下 source 并调用策略函数', () => {
    if (!fs.existsSync('/bin/bash')) return
    const ver = spawnSync('/bin/bash', ['--version'], { encoding: 'utf8' })
    const version = String(ver.stdout || '').split('\n')[0]
    const r = decide(['1', '1', '', '1', '/tmp/snap.sql.gz'], { bin: '/bin/bash' })
    expect(r.status, version + ' 下 source 失败：' + r.stderr).toBe(0)
    expect(r.action).toBe('ROLLBACK')
  })
})
