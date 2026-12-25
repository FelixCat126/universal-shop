/**
 * 部署健康门禁的「时间窗口」门禁（第 86 轮 M11）
 * ==================================================
 *
 * 健康门禁以前是「次数 × 间隔」：10 次 × 3 秒 = **30 秒**固定窗口。
 * 问题有两个：
 *   ① 窗口长度写死在代码里，改不动（服务器慢一点就不够用）；
 *   ② 失败后**立刻**回滚 —— 而启动链要等 runSchemaPhase()（sync + prepareSchema +
 *      迁移）跑完才 ready，大库/慢盘时启动慢是常态 → 这时候回滚 =
 *      把**好版本**回滚掉（而回滚目标更老、往往启动更慢）。
 *
 * 现在：
 *   - 健康探测按**总时长上限**截止（DEPLOY_HEALTH_TIMEOUT，默认 180 秒）
 *   - 失败后先进**宽限窗口**（DEPLOY_ROLLBACK_GRACE，默认 120 秒）；
 *     宽限内恢复健康 → **不触发回滚**
 *
 * 这里用**假 curl**（PATH 前置一个临时目录，放一个假的 curl 可执行文件）把
 * 「多久放弃」这件事测成确定的行为，而不是靠真实服务。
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-healthwindow-'))

afterAll(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* 临时目录 */ }
})

/**
 * 假 curl：前 CURL_FAIL_TIMES 次返回 503，之后返回 200 + ready:true。
 * 用计数文件记住被调了几次（假 curl 是独立进程，变量传不回去）。
 */
function makeFakeBin (dir, { failTimes = 0 } = {}) {
  fs.mkdirSync(dir, { recursive: true })
  const countFile = path.join(dir, 'curl-count.txt')
  fs.writeFileSync(countFile, '0', 'utf8')
  fs.writeFileSync(path.join(dir, 'curl'), [
    '#!/bin/sh',
    '# 假 curl：前 $CURL_FAIL_TIMES 次失败，之后返回健康',
    'n=$(cat "$CURL_FAKE_COUNT_FILE")',
    'n=$((n + 1))',
    'printf "%s" "$n" > "$CURL_FAKE_COUNT_FILE"',
    'if [ "$n" -le "$CURL_FAIL_TIMES" ]; then',
    "  printf '{\"ready\":false}\\n503'",
    'else',
    "  printf '{\"ready\":true,\"node\":\"v22.99.99-hwtest\"}\\n200'",
    'fi'
  ].join('\n') + '\n', { mode: 0o755 })
  const nodeBin = path.join(dir, 'fake-node')
  fs.writeFileSync(nodeBin, [
    '#!/bin/sh',
    'if [ "$1" = "-p" ]; then echo "v22.99.99-hwtest"; exit 0; fi',
    'exit 1'
  ].join('\n') + '\n', { mode: 0o755 })
  return { bin: dir, countFile, failTimes, nodeBin }
}

/** 在沙箱里 source 部署脚本并跑 probe_health；返回 { status, stdout, elapsedMs } */
function runProbe (timeoutSec, { failTimes = 999, delay = 1 } = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, 'probe-'))
  const fake = makeFakeBin(path.join(dir, 'bin'), { failTimes })
  const t0 = Date.now()
  const res = spawnSync('bash', ['-c', 'source "$DEPLOY_SCRIPT"; probe_health "$1" ""', '_', String(timeoutSec)], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      DEPLOY_POLICY_ONLY: '1',
      DEPLOY_SCRIPT: SCRIPT,
      CURL_FAKE_COUNT_FILE: fake.countFile,
      CURL_FAIL_TIMES: String(failTimes),
      HEALTH_RETRIES: '0',
      HEALTH_DELAY: String(delay),
      PORT_TO_CHECK: '3000',
      PATH: fake.bin + ':' + process.env.PATH
    }
  })
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    elapsedMs: Date.now() - t0,
    curlCalls: Number(fs.readFileSync(fake.countFile, 'utf8'))
  }
}

/**
 * 从 startIdx 起，按 if/fi 深度抽出第一个完整的 if 块（含首行与结尾 fi）。
 * ⚠️ 不能用"遇到顶格 } 就截断"那种粗暴办法：脚本里内嵌的 node 代码也有缩进的 }。
 */
function extractIfBlock (lines, startIdx) {
  if (startIdx < 0) return null
  let depth = 0
  for (let i = startIdx; i < lines.length; i++) {
    const t = lines[i].trim()
    if (/^if\s/.test(t)) depth++
    if (t === 'fi') {
      depth--
      if (depth === 0) return { text: lines.slice(startIdx, i + 1).join('\n'), start: startIdx, end: i }
    }
  }
  return null
}

/**
 * 从脚本源码里原样抽出「健康门禁」与「失败分支」两段。
 *
 * ⚠️ 必须**分开**抽：健康门禁与失败分支之间，脚本源码里还夹着
 * rollback_to_previous / deploy_failed 两个**函数定义** ——
 * 一起抽进来就会把测试里的桩函数覆盖掉（桩形同虚设，门禁变假绿）。
 */
function extractHealthGate (source) {
  const lines = source.split('\n')
  const idx = marker => lines.findIndex(l => l.includes(marker))
  const probeStart = idx('PORT_TO_CHECK=')
  const curlBlock = extractIfBlock(lines, idx('if command -v curl'))
  const failBlock = extractIfBlock(lines, idx('HEALTH_OK" != "1"'))
  const setupBlock = extractIfBlock(lines, idx('SETUP_OK:-1'))
  if (probeStart < 0 || !curlBlock || !failBlock || !setupBlock) return null
  return {
    probe: lines.slice(probeStart, curlBlock.end + 1).join('\n'),
    fail: failBlock.text,
    setup: setupBlock.text
  }
}

describe('HW 健康探测按**总时长**截止（不是次数×间隔）', () => {
  it('HW-1 一直不健康时，5 秒的窗口必须自己到期（不能拖到 30 秒）', () => {
    const r = runProbe(5, { failTimes: 999, delay: 1 })
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/未通过/)
    // 至少等到了窗口长度
    expect(r.elapsedMs).toBeGreaterThanOrEqual(4000)
    // 关键：不能是"次数×间隔"的老行为（10 次 × 3 秒 = 30 秒）
    // 余量放宽到 25s（第 86 轮）：CI 高负载下进程启动/IO 会拖慢，15s 的余量偶发 flaky；
    // 关键是**不能**回到「次数×间隔 = 30s」的老行为，所以上界仍远小于 30s。
    expect(r.elapsedMs, '拖了 ' + r.elapsedMs + 'ms —— 健康门禁没按总时长截止').toBeLessThan(25000)
  }, 40000)

  it('HW-2 窗口越短，到期越快（10 秒窗口不能比 5 秒窗口还快）', () => {
    const short = runProbe(5, { failTimes: 999, delay: 1 })
    const long = runProbe(10, { failTimes: 999, delay: 1 })
    expect(short.status).toBe(1)
    expect(long.status).toBe(1)
    // 余量放宽（第 86 轮）：+2000 而不是 +3000（CI 抖动），上界 30s
    expect(long.elapsedMs).toBeGreaterThanOrEqual(short.elapsedMs + 2000)
    expect(long.elapsedMs).toBeLessThan(30000)
  }, 60000)

  it('HW-3 一开始就健康 → 立刻通过（不浪费窗口）', () => {
    const r = runProbe(30, { failTimes: 0, delay: 1 })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/健康检查通过/)
    // 严格判据是 curlCalls=1：第一次成功就返回，没有重试/等待循环。
    // elapsedMs 还包含 spawn bash + source 整个部署脚本；全量回归高负载时
    // 这部分单次可超过 3 秒（第 133 轮实测 3114ms），不是健康探测在等待。
    // 保留 20 秒上界仅用于排除"白等完 30 秒窗口"的回潮，不把宿主机调度抖动判成产品 bug。
    expect(r.curlCalls).toBe(1)
    expect(r.elapsedMs, '健康后不应等到 30 秒窗口结束').toBeLessThan(20000)
  }, 40000)
})

describe('HW 宽限窗口：宽限内恢复健康 → 不回滚', () => {
  const gate = extractHealthGate(SRC)

  /** 在沙箱里跑脚本里**原样抽出来的**健康门禁那一段 */
  function runGate ({ failTimes }) {
    const dir = fs.mkdtempSync(path.join(TMP, 'gate-'))
    const fake = makeFakeBin(path.join(dir, 'bin'), { failTimes })
    const harness = [
      'set -euo pipefail',
      'source "$DEPLOY_SCRIPT"',
      '# deploy_failed 用桩替掉：这里只关心"要不要回滚"这个决定',
      'deploy_failed () { echo "ROLLBACK_TRIGGERED"; return 0; }',
      gate.probe,
      gate.fail,
      gate.setup
    ].join('\n')

    const res = spawnSync('bash', ['-c', harness], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        DEPLOY_POLICY_ONLY: '1',
        DEPLOY_SCRIPT: SCRIPT,
        CURL_FAKE_COUNT_FILE: fake.countFile,
        CURL_FAIL_TIMES: String(failTimes),
        HEALTH_RETRIES: '0',
        HEALTH_DELAY: '1',
        HEALTH_TIMEOUT: '2',
        ROLLBACK_GRACE: '5',
        ROLLBACK_HEALTH_TIMEOUT: '2',
        PORT_TO_CHECK: '3000',
        SETUP_OK: '1',
        DEPLOY_NODE_BIN: fake.nodeBin,
        PATH: fake.bin + ':' + process.env.PATH
      }
    })
    return {
      status: res.status,
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      rollbackTriggered: /ROLLBACK_TRIGGERED/.test(String(res.stdout || '') + String(res.stderr || ''))
    }
  }

  it('HW-4 宽限窗口内恢复健康 → **不触发回滚**', () => {
    expect(gate, 'deploy-on-server.sh 里找不到健康门禁那一段 —— 脚本结构变了？').toBeTruthy()
    expect(gate.probe).toMatch(/probe_health "\$HEALTH_TIMEOUT"/)
    expect(gate.probe).toMatch(/probe_health "\$ROLLBACK_GRACE" "宽限窗口 "/)
    expect(gate.fail).toMatch(/HEALTH_OK" != "1"/)
    expect(gate.fail).toMatch(/deploy_failed/)
    // 前 3 次探测失败（第 1 轮健康探测 2 秒内会探 3 次），宽限窗口里恢复
    const r = runGate({ failTimes: 3 })
    expect(r.rollbackTriggered, '宽限窗口内已经恢复健康了，却还是回滚了').toBe(false)
    expect(r.stdout + r.stderr).toMatch(/宽限窗口/)
  }, 40000)

  it('HW-5 一直不健康 → 必须触发失败分支（走回滚）', () => {
    const r = runGate({ failTimes: 999 })
    expect(r.rollbackTriggered, '服务一直不健康，却没有走失败分支').toBe(true)
  }, 40000)

  it('HW-6 一开始就健康 → 不回滚，也不进宽限窗口', () => {
    const r = runGate({ failTimes: 0 })
    expect(r.rollbackTriggered).toBe(false)
    expect(r.stdout + r.stderr).not.toMatch(/宽限窗口/)
  }, 40000)
})
