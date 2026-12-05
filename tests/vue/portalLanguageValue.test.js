/**
 * 门户多语言字段取值：只允许**一份**实现（第 82 轮）
 * ==================================================
 *
 * ## 为什么要这条
 *
 * 门户取多语言字段（商品名 / 描述）统一走
 * `src/portal/utils/language.js → getCurrentLanguageValue`。
 *
 * 但 `views/cart/Cart.vue` 里**自己又写了一份**：只认泰语、不认英语、
 * 也不认 `_zh` 兜底 —— 与首页 / 详情 / 结算 / 订单**不是同一套口径**。
 *
 * 今天两者的输出恰好一样（库里没有 name_en / name_zh 列），所以**看不出问题**；
 * 一旦以后加了英文名列，购物车会**静默**继续显示中文 —— 这种"看着一样、
 * 慢慢分叉"的重复实现，必须在门禁里挡住。
 *
 * ## 用例
 *
 *   LV-1 组件里不许自造 getCurrentLanguageValue（只能 import 共用那份）
 *   LV-2 用到它的文件都真的导入了（漏导入 → 运行时 ReferenceError → 白屏）
 *   LV-3 共用实现还在，且购物车确实在用它（别让门禁"扫不到东西所以全绿"）
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parse as parseSfc, babelParse } from '@vue/compiler-sfc'

const ROOT = resolve(process.cwd())
const SHARED = 'src/portal/utils/language.js'
const NAME = 'getCurrentLanguageValue'

function walk (dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(vue|js)$/.test(e)) out.push(p)
  }
  return out
}

/**
 * 取出文件里的脚本 AST。
 *
 * 刻意用 **AST 而不是正则**：这个项目到处是解释性注释，而注释里经常出现
 * 函数名（"多语言取值走共用实现 getCurrentLanguageValue"）——
 * 正则会把注释里的字当成声明，门禁就永远绿（第 74 轮踩过这个坑）。
 */
function scriptAst (file) {
  const src = readFileSync(file, 'utf8')
  let code = src
  if (file.endsWith('.vue')) {
    const { descriptor } = parseSfc(src)
    code = [descriptor.script?.content, descriptor.scriptSetup?.content].filter(Boolean).join('\n')
  }
  if (!code.trim()) return { ast: null, error: null }
  try {
    return { ast: babelParse(code, { sourceType: 'module' }), error: null }
  } catch (e) {
    /**
     * 解析失败**不抛**、而是记成一条违规 —— 否则整份门禁会在收集阶段就崩，
     * 报出来的是"no tests"，看不出原因。
     *
     * 真实场景：有人给组件加了一份自造的 `const getCurrentLanguageValue`，
     * 而文件顶上已经 import 了同名默认导出 → **重复声明 → 语法错误**
     * → 页面运行时直接白屏。这条门禁要能指到那个文件。
     */
    return { ast: null, error: e.message }
  }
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

const files = walk(join(ROOT, 'src/portal')).map(f => {
  const { ast, error } = scriptAst(f)
  return { rel: relative(ROOT, f).replace(/\\/g, '/'), ast, parseError: error }
})

/** 每个文件：自造声明 / 调用 / 是否从共用文件导入 */
const facts = files.map(({ rel, ast, parseError }) => {
  const localDecl = []
  const calls = []
  let importedFromShared = false
  if (ast) {
    walkAst(ast, (n) => {
      if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.id.name === NAME) {
        localDecl.push(n.loc?.start?.line ?? -1)
      }
      if (n.type === 'FunctionDeclaration' && n.id?.name === NAME) {
        localDecl.push(n.loc?.start?.line ?? -1)
      }
      if (n.type === 'CallExpression' && n.callee?.type === 'Identifier' && n.callee.name === NAME) {
        calls.push(n.loc?.start?.line ?? -1)
      }
      if (
        n.type === 'ImportDeclaration' &&
        typeof n.source?.value === 'string' &&
        n.source.value.endsWith('utils/language.js') &&
        (n.specifiers || []).some(s => s.type === 'ImportDefaultSpecifier' && s.local?.name === NAME)
      ) {
        importedFromShared = true
      }
    })
  }
  return { rel, localDecl, calls, importedFromShared, parseError }
})

describe('门户：多语言字段取值单一实现', () => {
  it('LV-1 组件里不许自造 getCurrentLanguageValue', () => {
    const bad = facts
      .filter(f => f.rel !== SHARED)
      .flatMap(f => {
        const items = f.localDecl.map(line => `${f.rel} 第 ${line} 行：自己又写了一份 ${NAME}（口径会与门户其它页面分叉）`)
        if (f.parseError) items.push(`${f.rel}：脚本解析失败（常见原因=与已导入的同名声明重复 → 运行时白屏）：${f.parseError}`)
        return items
      })
    expect(bad, `这些文件违反了"多语言取值只有一份实现"：`).toEqual([])
  })

  it('LV-2 用到它的文件都真的从共用实现导入了', () => {
    const missing = facts
      .filter(f => f.rel !== SHARED && f.calls.length > 0 && !f.importedFromShared)
      .map(f => f.rel)
    expect(missing, `这些文件在调用 ${NAME} 却没 import 它（运行时 ReferenceError → 白屏）：`).toEqual([])
  })

  it('LV-3 共用实现还在，且购物车确实在用它（门禁不是空转）', () => {
    const shared = facts.find(f => f.rel === SHARED)
    expect(shared, `${SHARED} 不见了`).toBeTruthy()
    expect(shared.parseError, `${SHARED} 解析失败`).toBeNull()
    expect(shared.localDecl.length, '共用实现必须真的定义了这个函数').toBeGreaterThan(0)

    const src = readFileSync(join(ROOT, SHARED), 'utf8')
    expect(src, '共用实现必须默认导出它').toMatch(/export default getCurrentLanguageValue/)

    const cart = facts.find(f => f.rel === 'src/portal/views/cart/Cart.vue')
    expect(cart.calls.length, '购物车应该仍在用共用实现（否则这条门禁什么也没守住）').toBeGreaterThan(0)
    expect(cart.importedFromShared, '购物车必须 import 共用实现').toBe(true)
    expect(cart.localDecl.length, '购物车不该再有自造的那份').toBe(0)
  })
})
