/**
 * 工具链的"可诊断性"护栏（第 70 轮）
 * ======================================
 *
 * 这轮踩了两个**基础设施坑**，都不是业务 bug，但都能让排查成本翻几倍：
 *
 * ## 坑一：E2E 里服务端报错**一行都看不到**
 *
 * 测试环境的 logger 是 silent 的，而且**没有挂任何 transport**
 * → winston 直接把日志丢掉 → 接口返回 500，服务端日志里空无一物。
 *
 * 修法：
 *   · `LOG_VERBOSE=1` → 测试环境也挂 Console transport
 *   · `LOG_FILE=<路径>` → 额外写文件（E2E 默认开 `logs/e2e-server.log`）
 *
 * ## 坑二：不变量脚本连错库，"25 项全黄"看着像**数据崩了**
 *
 * 脚本不读 `.env`（加载 .env 的是 app.js）→ 服务器上直接跑 → 连不上 →
 * 25 项全"查询失败"，而汇总行统一写"**N 项检查未通过**"。
 *
 * 修法：
 *   · 脚本自己 `import 'dotenv/config'`
 *   · 输出把「查询失败」与「数据违规」**分开**，并用**不同的退出码**（3 vs 1）
 *
 * ## 用例
 *
 *   LG-1 测试环境 + LOG_FILE → 错误日志**落进文件**
 *   LG-2 测试环境默认 → 保持安静（不刷屏）
 *   LG-3 测试环境 + LOG_VERBOSE=1 → 错误日志**打到 stdout**
 *   IV-1 连接串不通 → 退出码 **3**（"查不了"），且**不**说"数据违规"
 *   IV-2 没给 DATABASE_URL、只给 .env → 脚本**用的是 .env 里的**连接串
 *   IV-3 正常连上 → 检查**真的跑起来了**（不是"一项都没跑"的假象）
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { TestDatabase } from '../setup/test-database.js'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(process.cwd())
const LOGGER_MODULE = path.join(ROOT, 'src/server/utils/logger.js')
const INVARIANTS_SCRIPT = path.join(ROOT, 'scripts/check-data-invariants.mjs')

const MARKER = 'E2E-LOGGER-MARKER-XYZ'

let tmpDir

/** 跑一段 node 脚本，返回 {stdout, stderr, code} */
async function runNode (script, { env = {}, cwd = ROOT } = {}) {
  const file = path.join(tmpDir, `probe-${Math.random().toString(36).slice(2)}.mjs`)
  fs.writeFileSync(file, script, 'utf8')
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [file], {
      cwd,
      env: { ...process.env, ...env },
      timeout: 60_000
    })
    return { stdout, stderr, code: 0 }
  } catch (err) {
    return { stdout: err.stdout || '', stderr: err.stderr || '', code: err.code ?? 1 }
  }
}

/** 等文件里出现标记（winston 落盘是异步的） */
async function waitForFile (file, needle, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const s = fs.readFileSync(file, 'utf8')
      if (s.includes(needle)) return true
    } catch { /* 还没建出来 */ }
    await new Promise(r => setTimeout(r, 100))
  }
  return false
}

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tooling-diag-'))
})

afterAll(() => {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

describe('坑一：E2E 里服务端报错要看得见', () => {
  it('LG-1 测试环境 + LOG_FILE → 错误日志落进文件', async () => {
    const logFile = path.join(tmpDir, 'e2e-server.log')
    const res = await runNode(
      `process.env.NODE_ENV = 'test'
       process.env.LOG_FILE = ${JSON.stringify(logFile)}
       const { logger } = await import(${JSON.stringify(LOGGER_MODULE)})
       logger.error(${JSON.stringify(MARKER)}, { probe: true })
       await new Promise(r => setTimeout(r, 800))
      `
    )
    expect(res.code, `子进程失败：${res.stderr}`).toBe(0)
    expect(
      await waitForFile(logFile, MARKER),
      '错误日志必须落进 LOG_FILE 指定的文件（否则 E2E 失败现场无从查起）'
    ).toBe(true)
  })

  it('LG-2 测试环境默认保持安静（不刷屏）', async () => {
    const res = await runNode(
      `process.env.NODE_ENV = 'test'
       delete process.env.LOG_FILE
       delete process.env.LOG_VERBOSE
       const { logger } = await import(${JSON.stringify(LOGGER_MODULE)})
       logger.error(${JSON.stringify(MARKER)}, { probe: true })
       await new Promise(r => setTimeout(r, 500))
      `
    )
    expect(res.code, `子进程失败：${res.stderr}`).toBe(0)
    expect(
      `${res.stdout}${res.stderr}`,
      '默认不该往 stdout 打日志（vitest 输出会被日志淹掉）'
    ).not.toContain(MARKER)
  })

  it('LG-3 测试环境 + LOG_VERBOSE=1 → 错误日志打到 stdout', async () => {
    const res = await runNode(
      `process.env.NODE_ENV = 'test'
       delete process.env.LOG_FILE
       process.env.LOG_VERBOSE = '1'
       const { logger } = await import(${JSON.stringify(LOGGER_MODULE)})
       logger.error(${JSON.stringify(MARKER)}, { probe: true })
       await new Promise(r => setTimeout(r, 800))
      `
    )
    expect(res.code, `子进程失败：${res.stderr}`).toBe(0)
    const out = `${res.stdout}${res.stderr}`
    expect(
      out,
      'LOG_VERBOSE=1 时日志必须出现在 stdout（配合 DEBUG=pw:webserver 就能看到）'
    ).toContain(MARKER)
    /**
     * ⚠️ 这条断言是**关键**，别删。
     *
     * winston 在**没有 transport** 时会打一句
     * "Attempt to write logs with no transports"，
     * 而那句警告里**带着日志内容**（`{"message":"…MARKER…"}`）
     * → 只断言"stdout 里有 MARKER"的话，
     * **日志其实被丢掉了，断言照样绿**（实测：撤掉 Console transport 它仍然绿）。
     *
     * 所以要额外断言"没有这句警告" —— 那才是"日志真的被输出"的证据。
     */
    expect(
      out,
      '不该出现 winston 的「没有 transport」警告 —— 那说明日志其实被丢掉了'
    ).not.toContain('no transports')
  })
})

describe('坑二：不变量脚本要连对库、且说清"查不了"还是"数据坏"', () => {
  it('IV-1 连不上库 → 退出码 3，且**不**说"数据违规"', async () => {
    const res = await runNode(
      `process.env.NODE_ENV = 'production'
       process.env.DATABASE_URL = 'postgres://nobody:nobody@127.0.0.1:1/nodb'
       // 生产库有硬闸：不带 --allow-production 会直接退出 2（"没跑"）
       process.argv = [process.argv[0], ${JSON.stringify(INVARIANTS_SCRIPT)}, '--allow-production']
       await import(${JSON.stringify(INVARIANTS_SCRIPT)})
      `,
      { env: { DATABASE_URL: 'postgres://nobody:nobody@127.0.0.1:1/nodb' } }
    )
    const out = `${res.stdout}${res.stderr}`
    expect(res.code, '连不上库要用**独立退出码 3**，与"数据违规"(1) 区分开').toBe(3)
    expect(out, '应明确说"这不是数据有问题"').toContain('不是数据有问题')
    expect(out, '不该出现"数据违规"的措辞').not.toContain('项检查有数据违规')
  })

  it('IV-2 没给 DATABASE_URL 时用 .env 里的（服务器上的真实场景）', async () => {
    const envDir = fs.mkdtempSync(path.join(tmpDir, 'env-'))
    const envPort = 2345
    fs.writeFileSync(
      path.join(envDir, '.env'),
      `DATABASE_URL=postgres://nobody:nobody@127.0.0.1:${envPort}/from_dotenv\n`,
      'utf8'
    )
    const res = await runNode(
      `process.env.NODE_ENV = 'production'
       delete process.env.DATABASE_URL
       process.argv = [process.argv[0], ${JSON.stringify(INVARIANTS_SCRIPT)}, '--allow-production']
       await import(${JSON.stringify(INVARIANTS_SCRIPT)})
      `,
      { cwd: envDir, env: { DATABASE_URL: '' } }
    )
    const out = `${res.stdout}${res.stderr}`
    expect(res.code).toBe(3)
    expect(
      out,
      `应连 .env 里的端口 ${envPort}（说明 .env 被读到了），而不是别的`
    ).toContain(`127.0.0.1:${envPort}`)
  })

  it('IV-3 连得上 → 检查真的跑起来了（不是"一项都没跑"的假象）', async () => {
    const sequelize = TestDatabase.getSequelize()
    const [rows] = await sequelize.query('SELECT current_schema() AS s')
    const schema = rows[0].s
    const dbUrl = process.env.DATABASE_URL_TEST ||
      'postgres://shop:shop@127.0.0.1:5432/shop_test'

    const res = await runNode(
      `process.env.NODE_ENV = 'test'
       process.env.DATABASE_URL_TEST = ${JSON.stringify(dbUrl)}
       await import(${JSON.stringify(INVARIANTS_SCRIPT)})
      `,
      { env: { DATABASE_URL_TEST: dbUrl } }
    )
    const out = `${res.stdout}${res.stderr}`
    // 参数：--schema 决定查哪个 schema（测试库每个文件一个 schema）
    const withSchema = await runNode(
      `process.env.NODE_ENV = 'test'
       process.env.DATABASE_URL_TEST = ${JSON.stringify(dbUrl)}
       const { runMigrations } = await import(${JSON.stringify(path.join(ROOT, 'src/server/migrations/index.js'))})
       const { default: sequelize } = await import(${JSON.stringify(path.join(ROOT, 'src/server/config/database.js'))})
       await sequelize.query('SET search_path TO "${schema}"')
       await runMigrations({ sequelize })
       await sequelize.close()
      `,
      { env: { DATABASE_URL_TEST: dbUrl } }
    )
    expect(withSchema.code, `建表失败：${withSchema.stderr}`).toBe(0)

    const res2 = await runNode(
      `process.env.NODE_ENV = 'test'
       process.env.DATABASE_URL_TEST = ${JSON.stringify(dbUrl)}
       await import(${JSON.stringify(INVARIANTS_SCRIPT)})
      `,
      { env: { DATABASE_URL_TEST: dbUrl } }
    )
    const out2 = `${res2.stdout}${res2.stderr}`
    expect(
      out2,
      '连得上库时不该出现"没有任何一项检查真正跑起来"'
    ).not.toContain('没有任何一项检查真正跑起来')
    expect(res2.code, '退出码应是 0（通过）或 1（有违规），不是 3（查不了）').not.toBe(3)
  })
})
