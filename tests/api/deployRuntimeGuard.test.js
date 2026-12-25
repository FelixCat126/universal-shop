import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync, spawnSync } from 'node:child_process'
import { TestDatabase } from '../setup/test-database.js'

const ROOT = path.resolve(process.cwd())
const require = createRequire(import.meta.url)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-runtime-guard-'))
const SCRIPT = path.join(ROOT, 'scripts/deploy-on-server.sh')

afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true })
})

function makeFakeNode (version) {
  const file = path.join(TMP, `fake-node-${version.replace(/\W/g, '')}.sh`)
  fs.writeFileSync(file, `#!/bin/sh\nif [ "$1" = "-p" ]; then echo "${version}"; exit 0; fi\nexec /usr/bin/env node "$@"\n`, { mode: 0o755 })
  return file
}

function makeFakeCurl (body, code = '200') {
  const binDir = path.join(TMP, `curl-bin-${Math.random().toString(36).slice(2)}`)
  fs.mkdirSync(binDir, { recursive: true })
  const file = path.join(binDir, 'curl')
  fs.writeFileSync(file, `#!/bin/sh\nprintf '%s\\n${code}' '${body}'\n`, { mode: 0o755 })
  return binDir
}

function runBash (script, env = {}) {
  return spawnSync('bash', ['-c', `source "${SCRIPT}"; ` + script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, DEPLOY_POLICY_ONLY: '1', ...env }
  })
}

describe('部署运行时与 PM2 模式门禁', () => {
  it('DG-1 package.sh 生成的 ecosystem 配置为 fork 模式、超时安全且不与 Winston 抢日志文件', () => {
    const pkg = fs.readFileSync(path.join(ROOT, 'package.sh'), 'utf8')
    const marker = 'cat > "${PACKAGE_DIR}/ecosystem.config.cjs" << \'EOF\'\n'
    const start = pkg.indexOf(marker) + marker.length
    const end = pkg.indexOf('\nEOF', start)
    expect(start).toBeGreaterThan(marker.length)
    expect(end).toBeGreaterThan(start)
    const file = path.join(TMP, 'ecosystem.config.cjs')
    fs.writeFileSync(file, pkg.slice(start, end), 'utf8')

    process.env.DEPLOY_NODE_BIN = '/usr/local/bin/node'
    delete require.cache[require.resolve(file)]
    const cfg = require(file)
    delete process.env.DEPLOY_NODE_BIN
    const app = cfg.apps[0]
    expect(app.exec_mode).toBe('fork')
    expect(app.instances).toBe(1)
    expect(app.interpreter).toBe('/usr/local/bin/node')
    expect(app.kill_timeout).toBeGreaterThan(15000)
    expect(app.log_file, '禁止让 PM2 merged log_file 与 Winston combined.log 抢同一个文件').toBeUndefined()
    expect(app.out_file).not.toBe('./logs/combined.log')
    expect(app.error_file).not.toBe('./logs/error.log')
  })

  it('DG-2 runtime_node_matches 对版本一致放行，对 Node 18 / 缺字段 / 解释器缺失全部拒绝', () => {
    const node22 = makeFakeNode('v22.23.5')
    const check = (body, bin = node22) => runBash(`runtime_node_matches '${body}'`, {
      DEPLOY_NODE_BIN: bin
    })
    expect(check('{"ready":true,"node":"v22.23.5"}').status).toBe(0)
    expect(check('{"ready":true,"node":"v18.20.8"}').status).not.toBe(0)
    expect(check('{"ready":true}').status).not.toBe(0)
    expect(check('{"ready":true,"node":"v22.23.5"}', path.join(TMP, 'nonexistent-node')).status).not.toBe(0)
  })

  it('DG-3 probe_health strict_runtime=1 时拒绝 200 ready:true 但 Node 版本错误的实例', () => {
    const node22 = makeFakeNode('v22.23.5')
    const wrongCurlBin = makeFakeCurl('{"ready":true,"node":"v18.20.8"}')
    const bad = runBash('HEALTH_RETRIES=0; HEALTH_DELAY=0.2; PORT_TO_CHECK=39999; probe_health 1 "" "1"', {
      DEPLOY_NODE_BIN: node22,
      PATH: `${wrongCurlBin}:${process.env.PATH}`
    })
    expect(bad.status, 'Node 版本错误必须让健康门禁失败').not.toBe(0)
    expect(bad.stdout).toContain('Node 版本与期望解释器不一致')

    const rightCurlBin = makeFakeCurl('{"ready":true,"node":"v22.23.5"}')
    const ok = runBash('HEALTH_RETRIES=0; HEALTH_DELAY=0.2; PORT_TO_CHECK=39999; probe_health 3 "" "1"', {
      DEPLOY_NODE_BIN: node22,
      PATH: `${rightCurlBin}:${process.env.PATH}`
    })
    expect(ok.status, ok.stdout + ok.stderr).toBe(0)

    // 对照：回滚到无 node 字段旧版本时 strict_runtime=0 仍可通过
    const legacyCurlBin = makeFakeCurl('{"ready":true}')
    const legacy = runBash('HEALTH_RETRIES=0; HEALTH_DELAY=0.2; PORT_TO_CHECK=39999; probe_health 3 "" "0"', {
      DEPLOY_NODE_BIN: node22,
      PATH: `${legacyCurlBin}:${process.env.PATH}`
    })
    expect(legacy.status, '回滚旧版本未输出 node 字段时不应误杀').toBe(0)
  })

  it('DG-4 deploy-on-server.sh 前向部署启用严格运行时检查，且 PM2 不依赖已移除的 --fork 参数', () => {
    const src = fs.readFileSync(SCRIPT, 'utf8')
    expect(src).toContain('exec_mode')
    expect(src).toContain('exec_interpreter')
    expect(src).toContain('PM2_MODE_OK')
    expect(src).toContain('PM2_INTERP_OK')
    expect(src).toContain('probe_health "$HEALTH_TIMEOUT" "" "1"')
    expect(src).toContain('probe_health "$ROLLBACK_GRACE" "宽限窗口 " "1"')
    expect(src, 'PM2 6 已移除 --fork CLI 参数，任何 pm2 start/reload 都不能再带 --fork').not.toMatch(/pm2\s+(start|reload)\b[^\n]*--fork/)
    // 函数必须先定义后调用（前移到第 8 节之前），且启动/重载失败都路由到 deploy_failed
    expect(src.indexOf('deploy_failed () {')).toBeLessThan(src.indexOf('# 8. 切换 current + PM2 启动/重启'))
    expect(src).toContain('pm2 start ecosystem.config.cjs --interpreter "${DEPLOY_NODE_BIN}" || deploy_failed')
    expect(src).toContain('pm2 reload ecosystem.config.cjs --update-env || deploy_failed')
    execFileSync('bash', ['-n', SCRIPT])
  })

  it('DG-8 前向 PM2 start/reload 失败时自动回滚旧版本并保持 fork（含前向成功正对照）', () => {
    const src = fs.readFileSync(SCRIPT, 'utf8')
    const extractFn = (name) => {
      const re = new RegExp(`${name} \\(\\) \\{[\\s\\S]*?\\n\\}`)
      const m = src.match(re)
      expect(m, `未找到函数 ${name}`).toBeTruthy()
      return m[0]
    }
    const switchStart = src.indexOf('echo "🚀 切换 current 并 PM2 启动/重启..."')
    const switchEnd = src.indexOf('if [[ "$IS_FIRST" == "1" ]]; then', switchStart)
    expect(switchStart).toBeGreaterThan(0)
    expect(switchEnd).toBeGreaterThan(switchStart)
    const switchBlock = src.slice(switchStart, switchEnd)

    const runScenario = ({ liveExecMode, failForwardCmd }) => {
      const base = fs.mkdtempSync(path.join(TMP, 'dg8-'))
      const prevRel = path.join(base, 'releases', 'old-sha')
      const newRel = path.join(base, 'releases', 'new-sha')
      for (const dir of [prevRel, newRel]) {
        fs.mkdirSync(path.join(dir, 'src/server'), { recursive: true })
        fs.writeFileSync(path.join(dir, 'src/server/index.js'), '// dummy entry\n')
      }
      // 新版本：合规 fork ecosystem；旧版本：故意放"有 instances:1 但没有 exec_mode"的旧 ecosystem 陷阱
      fs.writeFileSync(path.join(newRel, 'ecosystem.config.cjs'),
        `module.exports = { apps: [{ name: 'universal-shop', script: 'src/server/index.js', exec_mode: 'fork', instances: 1, interpreter: '/usr/local/bin/node' }] }\n`)
      fs.writeFileSync(path.join(prevRel, 'ecosystem.config.cjs'),
        `module.exports = { apps: [{ name: 'universal-shop', script: 'src/server/index.js', instances: 1, interpreter: '/usr/local/bin/node' }] }\n`)

      const currentLink = path.join(base, 'current')
      fs.symlinkSync(path.join('releases', 'old-sha'), currentLink)
      const pm2Log = path.join(base, 'pm2.log')
      fs.writeFileSync(pm2Log, '')
      const newRelPhysical = fs.realpathSync(newRel)

      const binDir = path.join(base, 'bin')
      fs.mkdirSync(binDir)
      fs.writeFileSync(path.join(binDir, 'pm2'), `#!/bin/sh
echo "ARGS:$* CWD=$(pwd -P)" >> "${pm2Log}"
for a in "$@"; do
  if [ "$a" = "--fork" ]; then echo "error: unknown option '--fork'"; exit 1; fi
done
if [ "$1" = "describe" ]; then exit 0; fi
if [ "$1" = "jlist" ]; then
  echo '[{"name":"universal-shop","pm_id":1,"pm2_env":{"pm_exec_path":"${base}/current/src/server/index.js","pm_cwd":"${base}/current","exec_mode":"${liveExecMode}","exec_interpreter":"/usr/local/bin/node","restart_time":0}}]'
  exit 0
fi
if [ "$1" = "${failForwardCmd}" ]; then
  if [ "$(pwd -P)" = "${newRelPhysical}" ]; then
    echo "Simulated PM2 ${failForwardCmd} failure on forward release" >&2
    exit 1
  fi
fi
exit 0
`, { mode: 0o755 })

      const harness = `
set -euo pipefail
decide_rollback_action() { printf 'ROLLBACK\\n'; }
print_recovery_hints() { :; }
probe_health() { return 0; }
write_deploy_outcome() { echo "OUTCOME:$1" >> "${pm2Log}"; }
write_pm2_restart_baseline() { :; }
export NODE_ENV=production
DEPLOY_PATH='${base}'
RELEASE_DIR='${newRel}'
RELEASE_ID='new-sha'
PREV_RELEASE='${prevRel}'
CURRENT_LINK='${currentLink}'
IS_FIRST=0
ROLLBACK_ON_FAILURE=1
PREV_EXISTS=1
IRREVERSIBLE_MIGRATIONS=''
SNAPSHOT_USABLE=0
SNAPSHOT_FILE=''
ROLLBACK_HEALTH_TIMEOUT=5
export DEPLOY_NODE_BIN=/usr/local/bin/node
${extractFn('rollback_to_previous')}
${extractFn('deploy_failed')}
(${switchBlock})
echo "UNEXPECTED_BLOCK_COMPLETED"
`
      const r = spawnSync('bash', ['-c', harness], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
        timeout: 30_000
      })
      return {
        status: r.status,
        linkTarget: fs.readlinkSync(currentLink),
        log: fs.readFileSync(pm2Log, 'utf8'),
        out: r.stdout + r.stderr,
        base,
        prevRel,
        newRel
      }
    }

    // 场景 A：线上原为 cluster_mode（触发 delete + start ecosystem），前向 pm2 start 失败 → 必须自动回滚
    const a = runScenario({ liveExecMode: 'cluster_mode', failForwardCmd: 'start' })
    expect(a.log).toContain(`ARGS:start ecosystem.config.cjs --interpreter /usr/local/bin/node CWD=${fs.realpathSync(a.newRel)}`)
    expect(a.status, '前向 ecosystem start 失败后必须自动回滚并以 10（回滚后健康）退出\n' + a.out).toBe(10)
    expect(a.linkTarget).toBe(path.join('releases', 'old-sha'))
    expect(a.out).not.toContain('UNEXPECTED_BLOCK_COMPLETED')
    expect(a.log).not.toContain('--fork')
    const prevPhysical = fs.realpathSync(a.prevRel)
    expect(a.log).toContain(`ARGS:start src/server/index.js --name universal-shop --interpreter /usr/local/bin/node CWD=${prevPhysical}`)
    expect(a.log).not.toContain(`ecosystem.config.cjs --interpreter /usr/local/bin/node CWD=${prevPhysical}`)
    expect(a.log).toContain('OUTCOME:10')

    // 场景 B：线上已是 fork_mode（走 reload 分支），前向 pm2 reload 失败 → 同样必须自动回滚
    const b = runScenario({ liveExecMode: 'fork_mode', failForwardCmd: 'reload' })
    expect(b.log).toContain(`ARGS:reload ecosystem.config.cjs --update-env CWD=${fs.realpathSync(b.newRel)}`)
    expect(b.status, '前向 reload 失败后同样必须自动回滚\n' + b.out).toBe(10)
    expect(b.linkTarget).toBe(path.join('releases', 'old-sha'))
    expect(b.log).toContain('OUTCOME:10')

    // 场景 C（正对照）：前向启动成功时绝不能触发回滚 —— 证明 A/B 变绿不是"脚本永远回滚"
    const c = runScenario({ liveExecMode: 'fork_mode', failForwardCmd: 'never-fails' })
    expect(c.status, '前向正常执行必须成功完成\n' + c.out).toBe(0)
    expect(c.out).toContain('UNEXPECTED_BLOCK_COMPLETED')
    expect(c.linkTarget).toBe(path.join('releases', 'new-sha'))
    expect(c.log).not.toContain('OUTCOME:')
  })

  it('DG-5 迁移 025 把 500 列放宽为 TEXT 且不触发不可逆迁移门禁', async () => {
    const sequelize = TestDatabase.getSequelize()
    const migration = (await import('@server/migrations/025_payment_reconciliation_snapshot_text.js')).default
    const columnType = async () => {
      const [rows] = await sequelize.query(
        "SELECT column_name, data_type, character_maximum_length FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='payment_reconciliation_records' AND column_name IN ('delivery_address','notes') ORDER BY column_name"
      )
      return rows
    }

    // 模拟生产 017 旧结构（VARCHAR(500)）
    await sequelize.query('ALTER TABLE payment_reconciliation_records ALTER COLUMN delivery_address TYPE VARCHAR(500), ALTER COLUMN notes TYPE VARCHAR(500)')
    expect((await columnType()).every(r => r.data_type === 'character varying' && r.character_maximum_length === 500)).toBe(true)

    await migration.up(sequelize.getQueryInterface(), sequelize)
    expect((await columnType()).every(r => r.data_type === 'text')).toBe(true)

    await migration.down(sequelize.getQueryInterface(), sequelize)
    expect((await columnType()).every(r => r.data_type === 'character varying')).toBe(true)

    await migration.up(sequelize.getQueryInterface(), sequelize)
    await migration.up(sequelize.getQueryInterface(), sequelize)

    const out = execFileSync('bash', [path.join(ROOT, 'package.sh'), '--print-irreversible-migrations'], {
      cwd: ROOT, encoding: 'utf8'
    })
    expect(out, '025 有真实可执行 down()，不能被判为不可逆迁移').not.toContain('025_payment_reconciliation_snapshot_text')
  })

  // 在 PATH 最前面放假的 pm2 / ps / readlink，让 check-runtime-compat.mjs 看到指定的线上实例状态
  function runRuntimeCompat (cfg, live = {}) {
    const dir = fs.mkdtempSync(path.join(TMP, 'rc-case-'))
    const relDir = path.join(dir, 'release')
    fs.mkdirSync(relDir, { recursive: true })
    fs.writeFileSync(path.join(relDir, 'ecosystem.config.cjs'), `module.exports = ${JSON.stringify({ apps: [cfg] })}\n`)
    const actualVersion = live.actualVersion || process.version
    const fakeNode = path.join(dir, 'fake-live-node')
    fs.writeFileSync(fakeNode, `#!/bin/sh\necho "${actualVersion}"\n`, { mode: 0o755 })
    const envObj = {
      exec_mode: live.execMode || 'fork_mode',
      exec_interpreter: live.execInterpreter || process.execPath
    }
    const pm2Json = JSON.stringify([{ name: 'universal-shop', pid: 4321, pm2_env: envObj }])
    fs.writeFileSync(path.join(dir, 'pm2'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "5.4.0"; exit 0; fi\nif [ "$1" = "jlist" ]; then printf '%s' '${pm2Json}'; exit 0; fi\nexit 1\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(dir, 'readlink'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    fs.writeFileSync(path.join(dir, 'ps'), `#!/bin/sh\necho "${fakeNode}"\n`, { mode: 0o755 })

    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-runtime-compat.mjs')], {
      cwd: relDir,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      timeout: 90_000
    })
    return { status: r.status, out: r.stdout || '', err: r.stderr || '' }
  }

  it('DG-6 check-runtime-compat.mjs 硬拦非 fork 的 ecosystem 配置与过小的 kill_timeout，放行合规配置', () => {
    const baseCfg = { name: 'universal-shop', script: 'src/server/index.js', interpreter: process.execPath, exec_mode: 'fork', kill_timeout: 20000 }

    const ok = runRuntimeCompat(baseCfg)
    expect(ok.status, ok.out + ok.err).toBe(0)
    expect(ok.err, '合规配置且线上也是 fork 同版本时不应产生运行时告警').not.toContain('运行时提醒')

    const clusterCfg = runRuntimeCompat({ ...baseCfg, exec_mode: 'cluster' })
    expect(clusterCfg.status, 'interpreter 正确但 exec_mode=cluster 也必须拒绝（cluster 忽略 interpreter）').not.toBe(0)
    expect(clusterCfg.err).toContain('exec_mode')

    const missingMode = runRuntimeCompat({ ...baseCfg, exec_mode: undefined })
    expect(missingMode.status, '缺省 exec_mode 会让 PM2 落到默认 cluster 模式，同样拒绝').not.toBe(0)

    const smallKill = runRuntimeCompat({ ...baseCfg, kill_timeout: 15000 })
    expect(smallKill.status, 'kill_timeout 不大于优雅停机上限必须拒绝').not.toBe(0)
    expect(smallKill.err).toContain('kill_timeout')
  })

  it('DG-7 check-runtime-compat.mjs 对线上 cluster+Node18 如实报实际进程版本告警但不阻断修复部署', () => {
    const cfg = { name: 'universal-shop', script: 'src/server/index.js', interpreter: process.execPath, exec_mode: 'fork', kill_timeout: 20000 }
    // 线上 exec_interpreter 显示当前 Node 22，但真实进程是 v18.20.8 —— 复刻本轮生产实测假象
    const r = runRuntimeCompat(cfg, { execMode: 'cluster_mode', actualVersion: 'v18.20.8' })
    expect(r.status, '线上旧状态只告警不硬拦，否则唯一修得好它的部署会被拦死').toBe(0)
    expect(r.err).toContain('cluster_mode')
    expect(r.err).toContain('v18.20.8')
    expect(r.err).toContain('典型假象')
    expect(r.err, 'reload 改不了 cluster_mode，不能再承诺 reload 会纠正').not.toContain('reload 会按 ecosystem.config.cjs 纠正')
  })
})
