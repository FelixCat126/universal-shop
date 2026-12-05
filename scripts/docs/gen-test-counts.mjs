#!/usr/bin/env node
/**
 * 测试用例数统计（第 73 轮加：让文档里的数字不再靠手抄）
 * =====================================================
 *
 * ## 为什么要有
 *
 * 文档里的"多少个用例"以前全是**手抄**的，而且抄的是几个月前的：
 *   - README 徽章写 `tests-259+`、正文写"约 207 / 13 / 39 用例"；
 *   - 架构文档的测试矩阵写着 207 / 13 / 39、合计 259+。
 * 实际早就不是这个数了（后端一千多条用例、前端两百多条、还有 48 个 E2E spec）。
 *
 * 数字漂移的代价不是"不好看"，而是**没人能拿它当基准**：
 * "这次改动应该影响几个用例""回归覆盖够不够"——全靠一个已经过期三个月的数字。
 *
 * ## 用法
 *
 *   # 只打印（不改文件）
 *   node scripts/docs/gen-test-counts.mjs
 *
 *   # 把 vitest / playwright 的 JSON 报告喂进来（最准），然后写进文档
 *   npx vitest run --config vitest.coverage.config.js --reporter=json --outputFile=/tmp/api.json
 *   npx vitest run --config vitest.vue.config.js  --reporter=json --outputFile=/tmp/vue.json
 *   npx playwright test --reporter=json > /tmp/e2e.json
 *   node scripts/docs/gen-test-counts.mjs \
 *     --report=api=/tmp/api.json \
 *     --report=integration=/tmp/api.json \
 *     --report=vue=/tmp/vue.json \
 *     --report=e2e=/tmp/e2e.json \
 *     --write
 *
 *   # CI 用：文档里的数字跟报告对不上就退出非 0
 *   node scripts/docs/gen-test-counts.mjs --report=api=/tmp/api.json --check
 *
 * ## 没给报告怎么办
 *
 * **不猜、不覆盖**：某一组没给报告时，沿用文档里已经记着的数字，
 * 并在表格里标注"（上次实测）"。这样"少给一份报告"不会把文档洗成 0。
 *
 * 文件数是**本地直接数**的，永远准确。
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
    note: 'Vitest + 真实 PG（vitest.config.js / vitest.coverage.config.js）'
  },
  {
    key: 'integration',
    label: '集成（并发 / 跨端）',
    dir: 'tests/integration',
    ext: '.test.js',
    note: 'Vitest + 真实 PG'
  },
  {
    key: 'vue',
    label: '前端单元',
    dir: 'tests/vue',
    ext: '.test.js',
    note: 'Vitest + happy-dom（vitest.vue.config.js）'
  },
  {
    key: 'e2e',
    label: 'E2E',
    dir: 'tests/e2e',
    ext: '.spec.js',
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

/** 数某个目录下有多少测试文件 */
function countFiles (dir, ext) {
  try {
    return fs.readdirSync(path.join(ROOT, dir)).filter(f => f.endsWith(ext)).length
  } catch {
    return 0
  }
}

/**
 * 从报告里取"用例数"。
 *   - Vitest JSON：numTotalTests
 *   - Playwright JSON：stats.expected + unexpected + skipped + flaky
 * 认不出来就返回 null（调用方据此沿用文档里的旧值）。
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

/**
 * 从文档里读出"当前记着的用例数"（沿用旧值，不猜）。
 * 表格行形如： | 接口 / 单元 | `tests/api/**` | 1446 | 202 | ... |
 */
function readCurrentCounts (file) {
  const full = path.join(ROOT, file)
  let text
  try {
    text = fs.readFileSync(full, 'utf8')
  } catch {
    return {}
  }
  const start = text.indexOf(START_MARK)
  const end = text.indexOf(END_MARK)
  if (start < 0 || end < 0 || end < start) return {}
  const block = text.slice(start, end)
  const out = {}
  for (const line of block.split('\n')) {
    const cells = line.split('|').map(c => c.trim()).filter(Boolean)
    if (cells.length < 3) continue
    const m = cells[1].match(/`(tests\/[a-z0-9]+)\/(?:\*\*|\*)/)
    if (!m) continue
    // 取开头的数字：表格里可能是 "1446"，也可能是 "1446（上次实测）"
    const nMatch = String(cells[2]).match(/^\d+/)
    if (!nMatch) continue
    const n = Number(nMatch[0])
    if (!Number.isFinite(n)) continue
    const suite = SUITES.find(s => s.dir === m[1])
    if (suite) out[suite.key] = n
  }
  return out
}

/** 生成表格 */
function buildTable (rows) {
  const lines = []
  lines.push('| 类别 | 路径 | 用例数 | 文件数 | 备注 |')
  lines.push('|---|---|---|---|---|')
  let totalCases = 0
  let totalFiles = 0
  for (const r of rows) {
    totalCases += r.cases
    totalFiles += r.files
    const mark = r.fresh ? '' : '（上次实测）'
    lines.push(`| ${r.label} | \`${r.dir}/**\` | ${r.cases}${mark} | ${r.files} | ${r.note} |`)
  }
  lines.push(`| **合计** | | **${totalCases}** | **${totalFiles}** | |`)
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

/** 生成 docs/test-counts.md（留一份机器可读的快照，方便比对） */
function writeSnapshot (rows, generatedAt) {
  const body = [
    '# 测试用例数（自动生成，勿手改）',
    '',
    '> 由 scripts/docs/gen-test-counts.mjs 生成于 ' + generatedAt + '。',
    '> 数字来自 vitest / playwright 的 JSON 报告；没给报告的分组沿用上次实测值。',
    '',
    buildTable(rows),
    '',
    '## 用例数怎么刷新',
    '',
    '```bash',
    'npx vitest run --config vitest.coverage.config.js --reporter=json --outputFile=/tmp/api.json',
    'npx vitest run --config vitest.vue.config.js --reporter=json --outputFile=/tmp/vue.json',
    'npx playwright test --reporter=json > /tmp/e2e.json',
    'node scripts/docs/gen-test-counts.mjs --report=api=/tmp/api.json --report=integration=/tmp/api.json \\',
    '  --report=vue=/tmp/vue.json --report=e2e=/tmp/e2e.json --write',
    '```',
    ''
  ].join('\n')
  fs.writeFileSync(path.join(ROOT, 'docs/test-counts.md'), body, 'utf8')
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const current = {}
for (const t of TARGETS) Object.assign(current, readCurrentCounts(t.file))

const rows = []
for (const s of SUITES) {
  const files = countFiles(s.dir, s.ext)
  let cases = null
  const reportFile = reports.get(s.key)
  if (reportFile) {
    cases = extractCases(reportFile)
    if (cases == null) {
      console.error(`⚠️ 报告解析不出来（不是 vitest/playwright 的 JSON？）：${reportFile}`)
    }
  }
  const fresh = cases != null
  if (!fresh) {
    cases = current[s.key]
    if (cases == null) {
      console.error(`❌ ${s.key} 既没有报告、文档里也没有旧值 —— 无法生成（请先跑一次该套件并给 --report）`)
      process.exit(1)
    }
  }
  rows.push({ key: s.key, label: s.label, dir: s.dir, note: s.note, files, cases, fresh })
}

const table = buildTable(rows)

console.log('📊 测试用例数')
console.log('='.repeat(60))
for (const r of rows) {
  console.log(`  ${r.label.padEnd(16, ' ')} ${String(r.cases).padStart(5)} 例 / ${String(r.files).padStart(3)} 文件${r.fresh ? '' : '（上次实测）'}`)
}
console.log('='.repeat(60))

if (write) {
  for (const t of TARGETS) {
    replaceBlock(t.file, table)
    console.log(`✏️  已更新 ${t.file}`)
  }
  writeSnapshot(rows, new Date().toISOString())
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
      console.error(`❌ ${t.file} 里的数字与报告对不上 —— 跑一次 scripts/docs/gen-test-counts.mjs --write`)
      drift = true
    }
  }
  if (drift) process.exit(1)
  console.log('✅ 文档里的测试数字与报告一致')
  process.exit(0)
}

console.log('\n（加 --write 写进文档；加 --check 在 CI 里做漂移检查）')
