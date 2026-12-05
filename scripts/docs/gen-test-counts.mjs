#!/usr/bin/env node
/**
 * 测试用例数统计（让文档里的数字不再靠手抄）
 * =====================================================
 *
 * ## 为什么要有
 *
 * 文档里的"多少个用例"以前全是**手抄**的，而且抄的是几个月前的：
 *   - README 徽章写 `tests-259+`、正文写"约 207 / 13 / 39 用例"；
 *   - 架构文档的测试矩阵写着 207 / 13 / 39、合计 259+。
 * 实际早就不是这个数了（后端一千多条用例、前端两百多条、还有几十个 E2E spec）。
 *
 * 数字漂移的代价不是"不好看"，而是**没人能拿它当基准**：
 * "这次改动应该影响几个用例""回归覆盖够不够"——全靠一个已经过期三个月的数字。
 *
 * ## 两个口径：定义数 / 执行数（第 84 轮补）
 *
 * 以前这张表只有一列"用例数"，把两种东西混在一起，于是同一件事有三个说法：
 *   - 静态数出来的 it(/test( 次数（"定义数"）；
 *   - vitest 实际跑的次数（= 定义数，参数化未展开）；
 *   - playwright 实际跑的次数（= 定义数 × 项目数 —— 两个 project 各跑一遍）。
 * E2E 那一栏"129 vs 261"就是这么来的：一个是定义数，一个是执行数，
 * 两列都叫"用例数" → 谁也说不清自己在引用哪个。
 *
 * 现在表里明确分成两列：
 *   - **定义数**：源码里写了几条用例（静态数，永远准）；
 *   - **执行数**：这些用例实际会跑几次（vitest 1:1；playwright × 项目数）。
 *
 * ## 用法
 *
 *   # 只打印（不改文件）
 *   node scripts/docs/gen-test-counts.mjs
 *
 *   # 写进文档（README.md / docs/architecture.md 的生成块 + docs/test-counts.md）
 *   node scripts/docs/gen-test-counts.mjs --write
 *
 *   # CI 用：文档里的数字跟现在算出来的不一致就退出非 0
 *   node scripts/docs/gen-test-counts.mjs --check
 *
 *   # 可选：拿 vitest / playwright 的 JSON 报告做**交叉核对**
 *   npx vitest run --config vitest.coverage.config.js --reporter=json --outputFile=/tmp/api.json
 *   npx playwright test --reporter=json > /tmp/e2e.json
 *   node scripts/docs/gen-test-counts.mjs --report=api=/tmp/api.json --report=e2e=/tmp/e2e.json
 *
 * 报告只用来**打印实测值并提示差异**，不写进表 ——
 * 表里的数字必须是"在任何机器上都算得出来"的静态口径，
 * 否则 `--check` 在 CI（没跑报告）和本地（跑了报告）会得到两个答案。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')

const START_MARK = '<!-- test-counts:start -->'
const END_MARK = '<!-- test-counts:end -->'

/** 各测试套件的定义（路径是相对仓库根的） */
const SUITES = [
  {
    key: 'api',
    label: '接口 / 单元',
    dir: 'tests/api',
    ext: '.test.js',
    runner: 'vitest',
    note: 'Vitest + 真实 PG（vitest.config.js / vitest.coverage.config.js）'
  },
  {
    key: 'integration',
    label: '集成（并发 / 跨端）',
    dir: 'tests/integration',
    ext: '.test.js',
    runner: 'vitest',
    note: 'Vitest + 真实 PG'
  },
  {
    key: 'vue',
    label: '前端单元',
    dir: 'tests/vue',
    ext: '.test.js',
    runner: 'vitest',
    note: 'Vitest + happy-dom（vitest.vue.config.js）'
  },
  {
    key: 'e2e',
    label: 'E2E',
    dir: 'tests/e2e',
    ext: '.spec.js',
    runner: 'playwright',
    note: 'Playwright（playwright.config.js）'
  }
]

/** 要更新的文档（每个文档里有一对标记注释） */
const TARGETS = [
  { file: 'README.md', heading: '测试矩阵全景' },
  { file: 'docs/architecture.md', heading: '测试体系' }
]

const args = process.argv.slice(2)
const write = args.includes('--write')
const check = args.includes('--check')

/** --report=api=/tmp/api.json（可重复） */
const reports = new Map()
for (const a of args) {
  const m = a.match(/^--report=([a-z]+)=(.+)$/)
  if (m) reports.set(m[1], m[2])
}

/** 某个目录下的测试文件列表 */
function suiteFiles (dir, ext) {
  try {
    return fs.readdirSync(path.join(ROOT, dir)).filter(f => f.endsWith(ext))
  } catch {
    return []
  }
}

/** 数某个目录下有多少测试文件 */
function countFiles (dir, ext) {
  return suiteFiles(dir, ext).length
}

/**
 * 数源码里有多少条**用例定义**。
 *
 * 只认**行首**的 it( / test( —— 行首才可能是用例定义；
 * 行中间的 it( 多半是字符串、注释或辅助函数。
 *
 * 认这些修饰符：it( / test( / it.each( / it.skip( / it.only( / it.todo( …
 * （test.describe( 是分组，不算一条用例）。
 */
function countDefinitions (dir, ext) {
  let defs = 0
  for (const f of suiteFiles(dir, ext)) {
    const src = fs.readFileSync(path.join(ROOT, dir, f), 'utf8')
    for (const line of src.split('\n')) {
      const t = line.trim()
      if (/^(it|test)(\.(each|skip|todo|only|concurrent|fails|each\.each))?\s*\(/.test(t)) defs++
    }
  }
  return defs
}

/**
 * playwright 的项目数。
 *
 * 每个 project 会把每个 spec **再跑一遍**（mobile-chrome / desktop-chrome），
 * 所以 E2E 的"执行数"= 定义数 × 项目数 —— 这就是以前 129 与 261 的差别。
 */
function playwrightProjectCount () {
  try {
    const cfg = fs.readFileSync(path.join(ROOT, 'playwright.config.js'), 'utf8')
    const m = /projects:\s*\[([\s\S]*?)\n\s*\]/.exec(cfg)
    if (!m) return 1
    const names = [...m[1].matchAll(/name:\s*['"][^'"]+['"]/g)]
    return names.length || 1
  } catch {
    return 1
  }
}

/**
 * 从报告里取"实测执行数"（只用来交叉核对，不写进表）。
 *   - Vitest JSON：numTotalTests
 *   - Playwright JSON：stats.expected + unexpected + skipped + flaky
 * 认不出来就返回 null。
 */
function extractCases (reportFile) {
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(reportFile, 'utf8'))
  } catch {
    return null
  }
  if (typeof parsed?.numTotalTests === 'number') return parsed.numTotalTests
  const st = parsed?.stats
  if (st && typeof st.expected === 'number') {
    return (st.expected || 0) + (st.unexpected || 0) + (st.skipped || 0) + (st.flaky || 0)
  }
  return null
}

/** 生成表格 */
function buildTable (rows) {
  const lines = []
  lines.push('| 类别 | 路径 | 定义数 | 执行数 | 文件数 | 备注 |')
  lines.push('|---|---|---|---|---|---|')
  let totalDefs = 0
  let totalRuns = 0
  let totalFiles = 0
  for (const r of rows) {
    totalDefs += r.defs
    totalRuns += r.runs
    totalFiles += r.files
    lines.push(`| ${r.label} | \`${r.dir}/**\` | ${r.defs} | ${r.runs} | ${r.files} | ${r.note} |`)
  }
  lines.push(`| **合计** | | **${totalDefs}** | **${totalRuns}** | **${totalFiles}** | |`)
  return lines.join('\n')
}

/** 替换文档里标记之间的内容 */
function replaceBlock (file, table) {
  const full = path.join(ROOT, file)
  const text = fs.readFileSync(full, 'utf8')
  const start = text.indexOf(START_MARK)
  const end = text.indexOf(END_MARK)
  if (start < 0 || end < 0) {
    throw new Error(`${file} 里找不到标记 ${START_MARK} / ${END_MARK}`)
  }
  const next = text.slice(0, start + START_MARK.length) + '\n' + table + '\n' + text.slice(end)
  fs.writeFileSync(full, next, 'utf8')
}

/**
 * README 顶部的 Tests 徽章也是手抄的（tests-1953+ 之类）——
 * 同样属于漂移源，跟着一起改。
 */
function replaceBadge (file, totalDefs) {
  const full = path.join(ROOT, file)
  const text = fs.readFileSync(full, 'utf8')
  const next = text.replace(/tests-\d+%2B/, `tests-${totalDefs}%2B`)
  if (next !== text) {
    fs.writeFileSync(full, next, 'utf8')
    console.log(`✏️  已更新 ${file} 的 Tests 徽章`)
  }
}
/** 生成 docs/test-counts.md（机器可读的快照，方便比对） */
function writeSnapshot (rows, generatedAt, projects) {
  const body = [
    '# 测试用例数（自动生成，勿手改）',
    '',
    '> 由 scripts/docs/gen-test-counts.mjs 生成于 ' + generatedAt + '。',
    '> 数字是**静态口径**（源码里的用例定义），任何机器上跑都一样。',
    '',
    buildTable(rows),
    '',
    '## 两个口径（别再混着引用）',
    '',
    '| 口径 | 含义 | 怎么来的 |',
    '|---|---|---|',
    '| **定义数** | 源码里写了几条用例 | 静态数 `it(` / `test(`（参数化 `it.each` 未展开） |',
    '| **执行数** | 这些用例实际会跑几次 | vitest = 定义数（1:1）；Playwright = 定义数 × 项目数 |',
    '',
    `本仓库的 Playwright 有 **${projects} 个 project**（mobile-chrome / desktop-chrome），`,
    '所以 E2E 的执行数是定义数的 ' + projects + ' 倍 —— 以前把这两个数都叫"用例数"，',
    '于是同一件事出现了 129 / 261 两种说法。',
    '',
    '## 怎么刷新 / 怎么校验',
    '',
    '```bash',
    'node scripts/docs/gen-test-counts.mjs --write   # 写进 README.md / docs/architecture.md / 本文件',
    'node scripts/docs/gen-test-counts.mjs --check   # CI 用：对不上就退出非 0',
    '```',
    '',
    '想拿实测值交叉核对（不写进表）：',
    '',
    '```bash',
    'npx vitest run --config vitest.coverage.config.js --reporter=json --outputFile=/tmp/api.json',
    'npx playwright test --reporter=json > /tmp/e2e.json',
    'node scripts/docs/gen-test-counts.mjs --report=api=/tmp/api.json --report=e2e=/tmp/e2e.json',
    '```',
    '',
    '实测数与静态口径不一致时脚本会打印提示（常见原因：`it.each` 参数化展开、',
    '被 `it.skip` 掉的用例、环境变量导致整段跳过）。',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(ROOT, 'docs/test-counts.md'), body, 'utf8')
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const projects = playwrightProjectCount()

const rows = []
for (const s of SUITES) {
  const files = countFiles(s.dir, s.ext)
  const defs = countDefinitions(s.dir, s.ext)
  // vitest：一条定义跑一次；playwright：每个 project 再跑一遍
  const runs = s.runner === 'playwright' ? defs * projects : defs
  rows.push({
    key: s.key,
    label: s.label,
    dir: s.dir,
    note: s.note + (s.runner === 'playwright' ? `（**${projects} 个 project**，执行数 = 定义数 × ${projects}）` : ''),
    files,
    defs,
    runs
  })
}

const table = buildTable(rows)

console.log('📊 测试用例数（定义数 / 执行数）')
console.log('='.repeat(64))
for (const r of rows) {
  console.log(`  ${r.label.padEnd(16, ' ')} 定义 ${String(r.defs).padStart(5)} · 执行 ${String(r.runs).padStart(5)} · ${String(r.files).padStart(3)} 文件`)
}
console.log('='.repeat(64))

// 交叉核对（可选）：实测数与静态口径不一致时提示，但不写进表
for (const [key, reportFile] of reports) {
  const measured = extractCases(reportFile)
  if (measured == null) {
    console.error(`⚠️ 报告解析不出来（不是 vitest/playwright 的 JSON？）：${reportFile}`)
    continue
  }
  const row = rows.find(r => r.key === key)
  if (!row) continue
  const diff = measured - row.runs
  if (diff !== 0) {
    console.warn(`⚠️ ${key}：报告实测 ${measured}，静态口径推导 ${row.runs}（差 ${diff}）—— 参数化展开/skip/整段跳过都可能造成差异`)
  } else {
    console.log(`✅ ${key}：报告实测 ${measured}，与静态口径一致`)
  }
}

if (write) {
  for (const t of TARGETS) {
    replaceBlock(t.file, table)
    console.log(`✏️  已更新 ${t.file}`)
  }
  // 徽章（README 顶部那个 tests-N+）也一起改
  const totalDefs = rows.reduce((sum, r) => sum + r.defs, 0)
  replaceBadge('README.md', totalDefs)
  writeSnapshot(rows, new Date().toISOString(), projects)
  console.log('✏️  已更新 docs/test-counts.md')
  process.exit(0)
}

if (check) {
  let drift = false
  for (const t of TARGETS) {
    const full = path.join(ROOT, t.file)
    const text = fs.readFileSync(full, 'utf8')
    const start = text.indexOf(START_MARK)
    const end = text.indexOf(END_MARK)
    const block = start >= 0 && end > start ? text.slice(start + START_MARK.length, end).trim() : ''
    if (block !== table.trim()) {
      console.error(`❌ ${t.file} 里的数字与现在算出来的不一致 —— 跑一次 scripts/docs/gen-test-counts.mjs --write`)
      drift = true
    }
  }
  if (drift) process.exit(1)
  console.log('✅ 文档里的测试数字与现在的一致')
  process.exit(0)
}

console.log('\n（加 --write 写进文档；加 --check 在 CI 里做漂移检查）')
