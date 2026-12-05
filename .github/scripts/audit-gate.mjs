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

// ---------------------------------------------------------------------------
// 反向体检：白名单里登记了、但漏洞已经不存在的条目
// ---------------------------------------------------------------------------
// 为什么原来缺这一半：
//   门禁原来只查"报了漏洞的有没有登记"，**不查"登记的还在不在"**。
//   于是上游把漏洞修掉之后，那条豁免会一直躺在白名单里 ——
//   门禁看上去"还有一条已评审的豁免"，实际上早就没有豁免的必要，却没人去删。
//   更糟的是它会误导人：让人以为"这个包我们评估过、可以接受"，
//   而它完全可能因为别的原因（新的传递依赖把它带回来）再次变成真问题。
//
//   所以：**登记了但已经不需要的条目一律失败**，提示删掉。
//   白名单是"当前有效的豁免清单"，不是"历史台账"。
for (const entry of allow) {
  const v = vulns[entry.package]
  if (!v) {
    problems.push(
      entry.package + ' 的白名单条目已不再需要（audit 不再报告该包的 ' + entry.severity +
      ' 漏洞）—— 请从 audit-allowlist.json 删除它'
    )
    continue
  }
  if (v.severity !== entry.severity) {
    problems.push(
      entry.package + ' 的白名单严重级别与实际不符（登记 ' + entry.severity +
      '，实际 ' + v.severity + '）—— 请更新 audit-allowlist.json'
    )
  }
}

if (problems.length) {
  console.error('\n❌ 漏洞门禁未通过：')
  for (const p of problems) console.error('  - ' + p)
  process.exit(1)
}
console.log('\n✅ 漏洞门禁通过（high/critical 均已登记且未过期）')
