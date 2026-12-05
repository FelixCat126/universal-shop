#!/usr/bin/env node

/**
 * 生产依赖漏洞门禁（第 83 轮）
 * ============================
 *
 * ## 为什么不用 \`npm audit --audit-level=high\` 直接当门禁
 *
 * 1. 默认 registry（国内镜像）**不实现** audit 接口：\`npm audit\` 直接 404 报错，
 *    门禁形同虚设（旧 CI 里那条命令其实一直没真跑过）。所以这里**固定官方源**。
 * 2. 有些 high 来自**只在安装期使用**的传递依赖（例如 bcrypt → @mapbox/node-pre-gyp → tar），
 *    彻底消除需要换密码库的工具链 —— 那是高风险改动，不该由一个门禁偷偷决定。
 *
 * 所以：high / critical **必须**在 \`audit-allowlist.json\` 里显式登记（写清原因 + 复查期限），
 * 过期即失败。没登记的一律拦。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const REGISTRY = 'https://registry.npmjs.org'
const ALLOWLIST = new URL('./audit-allowlist.json', import.meta.url)

function runAudit () {
  try {
    return execFileSync('npm', ['audit', '--omit=dev', '--json', '--registry=' + REGISTRY], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024
    })
  } catch (e) {
    // 有漏洞时 npm audit 退出码非 0，报告仍在 stdout
    if (e.stdout) return e.stdout
    throw new Error('npm audit 执行失败：' + (e.stderr || e.message))
  }
}

function loadAllowlist () {
  const raw = JSON.parse(readFileSync(ALLOWLIST, 'utf8'))
  return Array.isArray(raw.allow) ? raw.allow : []
}

const report = JSON.parse(runAudit())
const vulns = report.vulnerabilities || {}
const allow = loadAllowlist()
const now = new Date()
const problems = []
const blocked = Object.entries(vulns).filter(([, v]) => v.severity === 'high' || v.severity === 'critical')

for (const [name, v] of blocked) {
  const entry = allow.find(a => a.package === name && a.severity === v.severity)
  if (!entry) {
    const via = (v.via || []).map(x => (typeof x === 'string' ? x : x.title)).slice(0, 2).join(' / ')
    problems.push(name + '（' + v.severity + '）未登记在白名单：' + via)
    continue
  }
  if (!entry.reviewBy || new Date(entry.reviewBy) < now) {
    problems.push(name + ' 的白名单已过期（reviewBy=' + entry.reviewBy + '）—— 必须重新评估')
  }
}

const meta = report.metadata?.vulnerabilities || {}
console.log('生产依赖漏洞统计：' + JSON.stringify(meta))
if (blocked.length) {
  console.log('high/critical 共 ' + blocked.length + ' 个：' + blocked.map(([n, v]) => n + '(' + v.severity + ')').join(', '))
}

if (problems.length) {
  console.error('\n❌ 漏洞门禁未通过：')
  for (const p of problems) console.error('  - ' + p)
  process.exit(1)
}
console.log('\n✅ 漏洞门禁通过（high/critical 均已登记且未过期）')
