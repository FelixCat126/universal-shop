/**
 * 管理端商品页：写操作之后必须刷新「内容完整度汇总」（第 82 轮）
 * ==============================================================
 *
 * ## 为什么要这条
 *
 * 汇总条是**全量口径**（不受分页/筛选影响），单独一个接口。
 * 以前只有「批量补泰文名」和进页面时会重新拉它 —— 单条保存、删除、恢复、
 * CSV 导入之后**数字不动**：运营刚补完一个泰文描述，汇总条还写着
 * 「缺泰文描述 17」，他会以为没保存上（或者再补一遍）。
 *
 * 第 82 轮把这些写路径统一改成走 `reloadAfterWrite()`（列表 + 汇总一起刷）。
 * 这条门禁防止以后有人"顺手"又只写 `loadProducts()`。
 *
 * ## 为什么用 AST
 *
 * "这个函数里调了谁"用正则判断会被注释、嵌套括号、字符串里的括号骗到。
 * `@vue/compiler-sfc` 自带 `babelParse`，不引入新依赖。
 *
 * ## 用例
 *
 *   WR-1 reloadAfterWrite 存在，且同时刷列表与汇总
 *   WR-2 四个写路径都走 reloadAfterWrite，且不再直接调 loadProducts / loadContentSummary
 *   WR-3 只读路径（翻页 / 搜索 / 点汇总数字）仍然**只**刷列表（证明分类器在工作）
 *   WR-4 CSV 导入完成绑的是 reloadAfterWrite
 *   WR-5 reloadAfterWrite 从 setup() 返回了（模板要用）
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse as parseSfc, babelParse } from '@vue/compiler-sfc'

const ROOT = resolve(process.cwd())
const FILE = 'src/admin/views/Products.vue'

/**
 * 写路径：商品集合或内容会变 → 必须刷汇总。
 *
 * `bulkUpdate` 名字看着像"只上下架"，但 `bulkDelete` 确认后调的就是
 * `bulkUpdate('delete')`（软删）→ 会改变汇总的 total，所以它也算写路径。
 */
const WRITE_PATHS = ['saveProduct', 'deleteProduct', 'restoreProduct', 'saveBulkContent', 'bulkUpdate']
const READ_PATHS = ['toggleContentFilter', 'handleSearch', 'resetSearch', 'handleSizeChange', 'handleCurrentChange']

const src = readFileSync(resolve(ROOT, FILE), 'utf8')
const { descriptor } = parseSfc(src)
const script = descriptor.script?.content || descriptor.scriptSetup?.content || ''

/**
 * 解析失败**不抛**（第 83 轮）：以前这里直接 `babelParse`，语法错误会让整份门禁
 * 在**收集阶段**就崩掉，报出来的是 "no tests"，看不出原因。
 * 现在记下来，由每个用例开头的 `requireParsed()` 明确报出。
 */
let ast = null
let parseError = null
try {
  ast = babelParse(script, { sourceType: 'module' })
} catch (e) {
  parseError = e.message
}

function requireParsed () {
  expect(parseError, `${FILE} 脚本解析失败（门禁无法判定）：`).toBeNull()
}

function walkAst (node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    node.forEach(n => walkAst(n, visit))
    return
  }
  if (typeof node.type === 'string') visit(node)
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue
    const child = node[key]
    if (child && typeof child === 'object') walkAst(child, visit)
  }
}

/** setup() 的函数体 */
function findSetupBody () {
  let body = null
  if (!ast) return body
  walkAst(ast, (n) => {
    if (n.type === 'ObjectMethod' && n.key?.name === 'setup') body = n.body
    if (n.type === 'Property' && n.key?.name === 'setup' && n.value?.type === 'FunctionExpression') body = n.value.body
  })
  return body
}

const setupBody = findSetupBody()

/** setup() 里 `const xxx = () => {…}` 的函数体 */
function collectFunctions () {
  const fns = {}
  if (!setupBody) return fns
  walkAst(setupBody, (n) => {
    if (
      n.type === 'VariableDeclarator' &&
      n.id?.type === 'Identifier' &&
      (n.init?.type === 'ArrowFunctionExpression' || n.init?.type === 'FunctionExpression')
    ) {
      fns[n.id.name] = n.init.body
    }
  })
  return fns
}

const fns = collectFunctions()

/** 某个函数体里直接调用的标识符名（含 productAPI.xxx） */
function calledNames (body) {
  const names = new Set()
  if (!body) return names
  walkAst(body, (n) => {
    if (n.type !== 'CallExpression') return
    if (n.callee?.type === 'Identifier') names.add(n.callee.name)
    if (n.callee?.type === 'MemberExpression' && n.callee.object?.name === 'productAPI') {
      names.add(`productAPI.${n.callee.property?.name}`)
    }
  })
  return names
}

/** setup() 返回的对象里有没有某个键 */
function returnedKeys () {
  const keys = new Set()
  if (!setupBody) return keys
  walkAst(setupBody, (n) => {
    if (n.type === 'ReturnStatement' && n.argument?.type === 'ObjectExpression') {
      for (const prop of n.argument.properties) {
        if (prop.key?.name) keys.add(prop.key.name)
      }
    }
  })
  return keys
}

describe('管理端商品页：写操作后刷新内容完整度汇总', () => {
  it('WR-1 reloadAfterWrite 存在，且同时刷列表与汇总', () => {
    expect(fns.reloadAfterWrite, '找不到 reloadAfterWrite（写路径就没有统一入口了）').toBeTruthy()
    const calls = calledNames(fns.reloadAfterWrite)
    expect(calls.has('loadProducts'), 'reloadAfterWrite 必须刷列表').toBe(true)
    expect(calls.has('loadContentSummary'), 'reloadAfterWrite 必须刷汇总').toBe(true)
  })

  it('WR-2 写路径都走 reloadAfterWrite，且不再直接调 loadProducts / loadContentSummary', () => {
    const problems = []
    for (const name of WRITE_PATHS) {
      if (!fns[name]) {
        problems.push(`${name}：函数不存在（门禁需要跟着改名）`)
        continue
      }
      const calls = calledNames(fns[name])
      if (!calls.has('reloadAfterWrite')) problems.push(`${name}：没走 reloadAfterWrite`)
      if (calls.has('loadProducts')) problems.push(`${name}：还在直接调 loadProducts（汇总会过期）`)
      if (calls.has('loadContentSummary')) problems.push(`${name}：自己拼了 loadContentSummary（应统一走 reloadAfterWrite）`)
    }
    expect(problems, '写操作之后汇总条的数字必须立刻变：').toEqual([])
  })

  it('WR-2b 批量删除必须委托给批量操作（不能自己再写一条绕过刷新的删除）', () => {
    expect(fns.bulkDelete, '找不到 bulkDelete（批量删除入口改名了？门禁要跟着改）').toBeTruthy()
    const calls = calledNames(fns.bulkDelete)
    expect(calls.has('bulkUpdate'), '批量删除应走 bulkUpdate（那里统一刷新汇总）').toBe(true)
    expect(calls.has('loadProducts'), '批量删除不该自己刷列表（会漏掉汇总）').toBe(false)
    expect(calls.has('loadContentSummary'), '批量删除不该自己拼汇总刷新（应统一走 reloadAfterWrite）').toBe(false)
  })

  it('WR-3 只读路径仍然只刷列表（证明分类器真的在分类）', () => {
    const problems = []
    for (const name of READ_PATHS) {
      if (!fns[name]) {
        problems.push(`${name}：函数不存在（门禁需要跟着改名）`)
        continue
      }
      const calls = calledNames(fns[name])
      if (!calls.has('loadProducts')) problems.push(`${name}：应该刷列表`)
      if (calls.has('reloadAfterWrite')) problems.push(`${name}：翻页/搜索不该重拉汇总（多一次请求）`)
    }
    expect(problems, '只读路径的行为不应被第 82 轮改掉：').toEqual([])
  })

  it('WR-4 CSV 导入完成绑的是 reloadAfterWrite', () => {
    const tpl = descriptor.template?.content || ''
    expect(tpl, 'CSV 导入完成必须刷新汇总（导入会新建/改写商品内容）').toMatch(/@imported="reloadAfterWrite"/)
    expect(tpl, '不能再只绑 loadProducts').not.toMatch(/@imported="loadProducts"/)
  })

  it('WR-5 reloadAfterWrite 从 setup() 返回了（模板要用）', () => {
    expect(returnedKeys().has('reloadAfterWrite'), '模板里用了却没 return → 运行时 undefined').toBe(true)
  })
})
