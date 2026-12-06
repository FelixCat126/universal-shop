/**
 * 「本次新增的不可逆迁移」探测器门禁（第 86 轮）
 * =================================================
 *
 * 自动回滚只退**代码**，不退**数据库结构**。所以一旦这次发布里有
 * 「回不去」的迁移，健康检查失败后就不能自动回滚 —— 否则会留下
 * 「结构比代码新」的半拉子状态。
 *
 * 判定口径有**两份实现**，必须一模一样：
 *   scripts/deploy-on-server.sh  detect_new_irreversible_migrations  （决定能不能自动回滚）
 *   package.sh                   print_irreversible_migrations        （打包时告警）
 * 两边口径一旦分叉：打包时不告警、部署时却拒绝回滚（或者反过来）——
 * 所以这里有一条**口径漂移门禁**：同一份输入，两边必须给出**逐字相同**的清单。
 *
 * 判定规则（两边一致）：
 *   - 没有 down()
 *   - down() 是空壳、而 up() 真的改了结构
 *   - down() 里明确声明"不回退/不还原"
 */
import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/** 允许用环境变量指向别处的脚本副本（反向验证时用 /tmp 里的副本） */
const DEPLOY_SCRIPT = process.env.DEPLOY_SCRIPT_PATH || path.join(ROOT, 'scripts/deploy-on-server.sh')
const PACKAGE_SH = path.join(ROOT, 'package.sh')
const REAL_MIGRATIONS = path.join(ROOT, 'src/server/migrations')

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-irreversible-'))

afterAll(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* 临时目录 */ }
})

/** 从脚本源码里原样抽出一个顶层 bash 函数（"name () {" … "}"） */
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

/** 让数据库连接**立刻失败**：探测器会去读 schema_migrations，但读不到就当"未知" */
const FAST_FAIL_DB = {
  DATABASE_URL: 'postgres://shop:shop@127.0.0.1:1/nope',
  DATABASE_URL_TEST: 'postgres://shop:shop@127.0.0.1:1/nope'
}

/** 跑服务器端的探测器：detect_new_irreversible_migrations <新目录> <旧目录> */
function detect (newDir, prevDir = '') {
  const cmd = 'source "$DEPLOY_SCRIPT"; detect_new_irreversible_migrations "$1" "$2"'
  const res = spawnSync('bash', ['-c', cmd, '_', newDir, prevDir], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...FAST_FAIL_DB, DEPLOY_POLICY_ONLY: '1', DEPLOY_SCRIPT }
  })
  return {
    output: String(res.stdout || '').trim(),
    lines: String(res.stdout || '').trim().split('\n').filter(Boolean),
    stderr: String(res.stderr || ''),
    status: res.status
  }
}

/**
 * 用**可用的测试库**跑探测器（不注入 FAST_FAIL_DB）—— 用来验证「已应用的不算新增」。
 *
 * 为什么需要一条不注入 FAST_FAIL_DB 的：上面的 detect() 故意让数据库连不上，
 * 那样探测器走「读不到库 → 保守：全算新增」分支，**测不到**「新增」判定本身。
 */
function detectWithDb (newDir, prevDir = '') {
  const cmd = 'source "$DEPLOY_SCRIPT"; detect_new_irreversible_migrations "$1" "$2"'
  const res = spawnSync('bash', ['-c', cmd, '_', newDir, prevDir], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test', DEPLOY_POLICY_ONLY: '1', DEPLOY_SCRIPT }
  })
  return {
    output: String(res.stdout || '').trim(),
    lines: String(res.stdout || '').trim().split('\n').filter(Boolean),
    stderr: String(res.stderr || ''),
    status: res.status
  }
}

/**
 * 确保 public.schema_migrations 存在（CI 的测试库是全新的，没有这张表）。
 * 返回 { sequelize, created }；created=true 表示这张表是本次测试建的，测完要删掉。
 */
async function ensureMigrationsTable () {
  const sequelize = (await import('../../src/server/config/database.js')).default
  const [tbl] = await sequelize.query("SELECT to_regclass('public.schema_migrations') AS t")
  const exists = !!(tbl?.[0]?.t)
  if (!exists) {
    await sequelize.query('CREATE TABLE public.schema_migrations (name TEXT PRIMARY KEY)')
    return { sequelize, created: true }
  }
  return { sequelize, created: false }
}

/** 跑打包端的探测器（package.sh 里的那个函数），可以指定目录 */
function printIrreversible (dir) {
  const fn = extractFunction(fs.readFileSync(PACKAGE_SH, 'utf8'), 'print_irreversible_migrations')
  if (!fn) return { output: '', lines: [], status: 1, stderr: 'package.sh 里找不到 print_irreversible_migrations' }
  const res = spawnSync('bash', ['-c', fn + '\nprint_irreversible_migrations "$1"', '_', dir], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, PKG_SELF_DIR: ROOT }
  })
  return {
    output: String(res.stdout || '').trim(),
    lines: String(res.stdout || '').trim().split('\n').filter(Boolean),
    stderr: String(res.stderr || ''),
    status: res.status
  }
}

/** 造一份假迁移目录（结构与真实的一致：<root>/src/server/migrations） */
function makeFixture () {
  const appRoot = path.join(TMP, 'releases', 'new')
  const dir = path.join(appRoot, 'src/server/migrations')
  fs.mkdirSync(dir, { recursive: true })
  // 没有 package.json 时 .js 会被当成 CommonJS → import 失败 → 迁移被跳过 → 探测器报不出来
  fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8')

  fs.writeFileSync(path.join(dir, '900_no_down.js'), [
    'export default {',
    "  name: '900_no_down',",
    '  async up (queryInterface) {',
    "    await queryInterface.sequelize.query('ALTER TABLE demo ADD COLUMN a INT')",
    '  }',
    '}',
    ''
  ].join('\n'), 'utf8')

  fs.writeFileSync(path.join(dir, '901_empty_down.js'), [
    'export default {',
    "  name: '901_empty_down',",
    '  async up (queryInterface) {',
    "    await queryInterface.sequelize.query('ALTER TABLE demo ADD COLUMN b INT')",
    '  },',
    '  async down () {',
    '    // 空壳：什么都没做',
    '  }',
    '}',
    ''
  ].join('\n'), 'utf8')

  fs.writeFileSync(path.join(dir, '902_declines.js'), [
    'export default {',
    "  name: '902_declines',",
    '  async up (queryInterface) {',
    "    await queryInterface.sequelize.query('ALTER TABLE demo ADD COLUMN c INT')",
    '  },',
    '  async down () {',
    "    console.log('ℹ️ 不还原这一列：类型转换不可逆')",
    '  }',
    '}',
    ''
  ].join('\n'), 'utf8')

  fs.writeFileSync(path.join(dir, '903_normal.js'), [
    'export default {',
    "  name: '903_normal',",
    '  async up (queryInterface) {',
    "    await queryInterface.sequelize.query('ALTER TABLE demo ADD COLUMN d INT')",
    '  },',
    '  async down (queryInterface) {',
    "    await queryInterface.sequelize.query('ALTER TABLE demo DROP COLUMN d')",
    '  }',
    '}',
    ''
  ].join('\n'), 'utf8')

  fs.writeFileSync(path.join(dir, 'index.js'), 'export default {}\n', 'utf8')
  return dir
}

describe('IR 不可逆迁移探测器：只报前三种', () => {
  const dir = makeFixture()

  it('IR-1 没有 down() → 报「没有 down()」', () => {
    const r = detect(dir)
    expect(r.status).toBe(0)
    expect(r.lines).toContain('900_no_down|没有 down()')
  })

  it('IR-2 down() 是空壳（而 up() 真改了结构）→ 报「down() 是空壳」', () => {
    const r = detect(dir)
    expect(r.lines).toContain('901_empty_down|down() 是空壳')
  })

  it('IR-3 down() 明确声明不还原 → 报「down() 明确声明不还原」', () => {
    const r = detect(dir)
    expect(r.lines).toContain('902_declines|down() 明确声明不还原')
  })

  it('IR-4 down() 正常的迁移**不能**被报出来', () => {
    const r = detect(dir)
    expect(r.lines.filter(l => l.startsWith('903_normal'))).toEqual([])
    expect(r.output).not.toMatch(/903_normal/)
  })

  it('IR-5 index.js 不算迁移（不能被报出来）', () => {
    const r = detect(dir)
    expect(r.output).not.toMatch(/index/)
  })

  it('IR-6 完整清单就是这三条（不多不少）', () => {
    const r = detect(dir)
    expect(r.lines).toEqual([
      '900_no_down|没有 down()',
      '901_empty_down|down() 是空壳',
      '902_declines|down() 明确声明不还原'
    ])
  })
})

describe('IR 口径漂移门禁：两处实现必须给出同一份清单', () => {
  it('IR-7 同一份假数据上，package.sh 与部署脚本的判定逐字相同', () => {
    const dir = makeFixture()
    const a = detect(dir)
    const b = printIrreversible(dir)
    expect(b.status, b.stderr).toBe(0)
    expect(b.lines.length).toBeGreaterThan(0)
    expect(
      a.output,
      '两份实现的判定口径已经分叉了：\n部署脚本：\n' + a.output + '\n打包脚本：\n' + b.output
    ).toBe(b.output)
  })

  it('IR-8 仓库真实迁移上，bash package.sh --print-irreversible-migrations 与部署脚本一致', () => {
    const cli = spawnSync('bash', [PACKAGE_SH, '--print-irreversible-migrations'], {
      cwd: ROOT,
      encoding: 'utf8'
    })
    const cliOut = String(cli.stdout || '').trim()
    expect(cli.status, String(cli.stderr || '')).toBe(0)
    expect(cliOut.length, 'package.sh 没报出任何不可逆迁移 —— 真实的 014 迁移就是不可逆的').toBeGreaterThan(0)
    expect(cliOut).toMatch(/014_orders_shipped_at_timestamptz\|down\(\) 明确声明不还原/)

    const d = detect(REAL_MIGRATIONS)
    expect(
      d.output,
      '两份实现的判定口径已经分叉了：\npackage.sh：\n' + cliOut + '\n部署脚本：\n' + d.output
    ).toBe(cliOut)
  })

  it('IR-10 真实迁移在**已应用**的库里不得被报成新增（014 早已上线）', async () => {
    // ⚠️ 门禁必须**自建前置条件**（第 86 轮修）：
    //   CI 的测试库是全新的，public schema 里**没有** schema_migrations → 探测器读不到 →
    //   appliedSet=null → 保守地把全部算新增 → 这条门禁在 CI 上必红；
    //   而本地因为库里有 21 行历史记录恰好绿 —— 一份不可复现的本地状态。
    //   这里：表不存在就建、014 不存在就插，测完**还原**（本机已有的数据不动）。
    const { sequelize, created } = await ensureMigrationsTable()
    let inserted = false
    try {
      const [rows] = await sequelize.query(
        "SELECT 1 FROM public.schema_migrations WHERE name = '014_orders_shipped_at_timestamptz' LIMIT 1"
      )
      if (!Array.isArray(rows) || rows.length === 0) {
        await sequelize.query(
          "INSERT INTO public.schema_migrations (name) VALUES ('014_orders_shipped_at_timestamptz')"
        )
        inserted = true
      }

      const d = detectWithDb(REAL_MIGRATIONS)
      expect(d.status, d.stderr).toBe(0)
      expect(
        d.output,
        '014 已在 schema_migrations 里，不该被当成新增 —— 首次迁到 releases/ 结构时 prevDir 为空，' +
        '旧口径（文件层面新增）会把它误判成新增并**中止部署**（第 86 轮在生产上就是这么被拦的）'
      ).not.toMatch(/014_orders_shipped_at_timestamptz/)
    } finally {
      if (inserted) {
        await sequelize.query(
          "DELETE FROM public.schema_migrations WHERE name = '014_orders_shipped_at_timestamptz'"
        ).catch(() => {})
      }
      if (created) await sequelize.query('DROP TABLE IF EXISTS public.schema_migrations').catch(() => {})
    }
  }, 30_000)

  it('IR-11 库里没有记录的不可逆迁移仍然要报（读到了库不等于全放行）', async () => {
    const appRoot = path.join(TMP, 'releases', 'withdb')
    const dir = path.join(appRoot, 'src/server/migrations')
    fs.mkdirSync(dir, { recursive: true })
    fs.mkdirSync(path.join(appRoot, 'src/server/config'), { recursive: true })
    fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8')
    // 让探测器真的能连上库：转出去用仓库自己的 database.js
    fs.writeFileSync(
      path.join(appRoot, 'src/server/config/database.js'),
      'export { default } from ' + JSON.stringify(pathToFileURL(path.join(ROOT, 'src/server/config/database.js')).href) + '\n',
      'utf8'
    )
    fs.writeFileSync(path.join(dir, '900_no_down.js'), [
      'export default {',
      "  name: '900_no_down',",
      '  async up (queryInterface) {',
      "    await queryInterface.sequelize.query('ALTER TABLE demo ADD COLUMN a INT')",
      '  }',
      '}',
      ''
    ].join('\n'), 'utf8')

    // 同样自建前置条件：保证「读得到库 + 这条没应用过 ⇒ 必须报出来」在 CI 上也成立
    // （否则 CI 走的是「读不到库 → 保守全报」分支，这条断言就名不副实了）
    const { sequelize, created } = await ensureMigrationsTable()
    try {
      const d = detectWithDb(dir)
      expect(d.lines, d.stderr).toContain('900_no_down|没有 down()')
    } finally {
      if (created) await sequelize.query('DROP TABLE IF EXISTS public.schema_migrations').catch(() => {})
    }
  }, 30_000)

  it('IR-9 口径的**文字**也不能各说各话（原因短语必须一致）', () => {
    const dir = makeFixture()
    const reasons = new Set()
    for (const line of detect(dir).lines) reasons.add(line.split('|')[1])
    const pkgReasons = new Set()
    for (const line of printIrreversible(dir).lines) pkgReasons.add(line.split('|')[1])
    expect([...pkgReasons].sort()).toEqual([...reasons].sort())
    expect([...reasons].sort()).toEqual([
      'down() 明确声明不还原',
      'down() 是空壳',
      '没有 down()'
    ])
  })
})
