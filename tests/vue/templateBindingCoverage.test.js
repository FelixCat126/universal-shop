/**
 * 模板里用到的名字必须有来源（第 83 轮）
 * ======================================
 *
 * 这个项目两种写法混用，两类都会"静默少一块信息"（页面不报错、不白屏）：
 *
 *   · 普通 <script> + setup()：模板用到的 setup 顶层声明必须写进 return
 *     （第 83 轮实测：Products.vue 里第 67 轮的四个 computed 与第 46 轮的 viewOnly
 *      都没 return → 明细链接没有数字、「查看详情」可编辑可保存）
 *   · <script setup>：模板用到的名字必须在脚本里声明
 *     （import / const / 函数 / defineProps 的 prop 名 / 普通 script 的选项键）
 *
 * ## 覆盖范围（如实说明）
 *
 * 实测（2026-12-04）：三端 67 个 .vue 里 65 个是 <script setup>、1 个没有 setup()、
 * 只有 Products.vue 一个是普通 script + setup()。
 * 第 83 轮之前这条门禁只覆盖后者（1 个文件），现在两类都覆盖。
 *
 * ## 判定（刻意收窄，避免误报）
 *
 *   · 模板表达式用 @vue/compiler-dom 解析成 AST，表达式用 babelParse 解析 ——
 *     **不用正则**（字符串 / 数字 / 属性名 / 正则字面量 / 模板字符串都不会误判）
 *   · 局部绑定（v-for / v-slot 的别名、表达式内部的函数参数与变量声明）算局部，不算引用
 *   · 允许：脚本里声明的、defineProps 的 prop 名、普通 script 的选项键、
 *     全局对象白名单、$ 前缀（Vue 模板内建：$t / $attrs / $event …）
 *   · defineProps 用了类型参数（TS）的文件跳过 —— prop 名静态判定不了
 *   · 脚本 / 表达式解析失败**不抛**，记成违规（否则整份门禁崩成 "no tests"）
 *
 * ## 用例
 *
 *   SR-1 普通 setup()：模板引用的顶层声明都在 return 里
 *   SR-2 点名那四个明细计数确实已 return
 *   SR-3 分析器没有静默漏扫（含表达式解析失败）
 *   SS-1 script setup：模板引用的名字都有声明
 *   SS-2 script setup 的覆盖不是空转
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parse as parseSfc, babelParse } from '@vue/compiler-sfc'
import { parse as parseTemplate } from '@vue/compiler-dom'

const ROOT = resolve(process.cwd())
const DIRS = ['src/portal', 'src/admin', 'src/partner']

/** 模板里可以直接用的全局对象（JS 标准 + 浏览器） */
const GLOBALS = new Set([
  'Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'JSON', 'Date', 'RegExp',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Symbol', 'BigInt', 'Error', 'TypeError',
  'RangeError', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'atob', 'btoa',
  'console', 'window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'location',
  'history', 'fetch', 'XMLHttpRequest', 'setTimeout', 'clearTimeout', 'setInterval',
  'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'queueMicrotask', 'structuredClone', 'URL', 'URLSearchParams', 'FormData', 'Blob', 'File',
  'FileReader', 'Headers', 'Request', 'Response', 'AbortController', 'CustomEvent', 'Event',
  'EventTarget', 'IntersectionObserver', 'ResizeObserver', 'MutationObserver',
  'PerformanceObserver', 'performance', 'crypto', 'Intl', 'Reflect', 'Proxy', 'WeakRef',
  'globalThis', 'alert', 'confirm', 'prompt', 'print', 'scrollTo', 'open', 'close', 'focus',
  'blur', 'matchMedia', 'getComputedStyle', 'Image', 'Audio', 'HTMLElement', 'Element',
  'Node', 'NodeList', 'SVGElement', 'TextEncoder', 'TextDecoder'
])

const KEYWORDS = new Set([
  'true', 'false', 'null', 'undefined', 'typeof', 'instanceof', 'in', 'of', 'new', 'return',
  'void', 'delete', 'await', 'async', 'function', 'if', 'else', 'this', 'let', 'const', 'var'
])

function walk (dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (e.endsWith('.vue')) out.push(p)
  }
  return out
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

/** 声明里绑定的名字（支持解构） */
function boundNames (id, acc = []) {
  if (!id) return acc
  if (id.type === 'Identifier') acc.push(id.name)
  else if (id.type === 'ObjectPattern') (id.properties || []).forEach(p => boundNames(p.value || p.argument, acc))
  else if (id.type === 'ArrayPattern') (id.elements || []).forEach(e => boundNames(e, acc))
  else if (id.type === 'AssignmentPattern') boundNames(id.left, acc)
  else if (id.type === 'RestElement') boundNames(id.argument, acc)
  return acc
}

function safeParse (code) {
  try {
    return { ast: babelParse(code, { sourceType: 'module' }), error: null }
  } catch (e) {
    return { ast: null, error: e.message }
  }
}

/** 模块顶层声明（import / const / let / function / class / export） */
function collectTopLevel (ast) {
  const declared = new Set()
  for (const stmt of ast?.program?.body || []) {
    if (stmt.type === 'ImportDeclaration') {
      for (const s of stmt.specifiers || []) if (s.local?.name) declared.add(s.local.name)
    } else if (stmt.type === 'VariableDeclaration') {
      for (const d of stmt.declarations) boundNames(d.id).forEach(n => declared.add(n))
    } else if ((stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') && stmt.id?.name) {
      declared.add(stmt.id.name)
    } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) {
      const d = stmt.declaration
      if (d.type === 'VariableDeclaration') {
        for (const dd of d.declarations) boundNames(dd.id).forEach(n => declared.add(n))
      } else if (d.id?.name) {
        declared.add(d.id.name)
      }
    }
  }
  return declared
}

/** defineProps 的 prop 名；用了类型参数（TS）就返回 null（静态判定不了） */
function collectPropNames (ast) {
  const names = new Set()
  let typeOnly = false
  walkAst(ast, (n) => {
    if (n.type !== 'CallExpression') return
    const callee = n.callee?.type === 'Identifier' ? n.callee.name : null
    if (callee !== 'defineProps' && callee !== 'withDefaults') return
    if (n.typeParameters || n.typeArguments) typeOnly = true
    const arg = n.arguments?.[0]
    if (!arg) return
    if (arg.type === 'ObjectExpression') {
      for (const p of arg.properties || []) {
        if (p.type !== 'ObjectProperty' && p.type !== 'Property') continue
        const key = p.key?.name ?? p.key?.value
        if (typeof key === 'string') names.add(key)
      }
    } else if (arg.type === 'ArrayExpression') {
      for (const el of arg.elements || []) if (el && typeof el.value === 'string') names.add(el.value)
    }
  })
  return typeOnly ? null : names
}

/** 普通 script 的 export default 选项键（props / computed / methods / data） */
function collectOptionKeys (ast) {
  const keys = new Set()
  walkAst(ast, (n) => {
    if (n.type !== 'ExportDefaultDeclaration') return
    const obj = n.declaration
    if (obj?.type !== 'ObjectExpression') return
    for (const p of obj.properties || []) {
      const name = p.key?.name ?? p.key?.value
      if (!['props', 'computed', 'methods', 'data'].includes(name)) continue
      const value = p.value
      if (value?.type === 'ObjectExpression') {
        for (const q of value.properties || []) {
          const k = q.key?.name ?? q.key?.value
          if (typeof k === 'string') keys.add(k)
        }
      } else if (value?.type === 'ArrayExpression') {
        for (const el of value.elements || []) if (el && typeof el.value === 'string') keys.add(el.value)
      }
    }
  })
  return keys
}

const FUNCTION_LIKE = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod'])

/** 表达式里"引用"的名字与"局部绑定"的名字 */
function walkExpression (node, refs, locals) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    node.forEach(n => walkExpression(n, refs, locals))
    return
  }
  const t = node.type
  if (typeof t !== 'string') return

  if (FUNCTION_LIKE.has(t)) {
    if (node.id?.name) locals.add(node.id.name)
    for (const p of node.params || []) boundNames(p).forEach(n => locals.add(n))
  }
  if (t === 'VariableDeclarator') boundNames(node.id).forEach(n => locals.add(n))
  if (t === 'CatchClause' && node.param) boundNames(node.param).forEach(n => locals.add(n))

  if (t === 'Identifier') {
    refs.add(node.name)
    return
  }

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue
    const child = node[key]
    if (!child || typeof child !== 'object') continue
    // 可选链（a?.b）的节点类型是 OptionalMemberExpression，漏了它就会把属性名当引用
    if ((t === 'MemberExpression' || t === 'OptionalMemberExpression') && key === 'property' && !node.computed) continue
    if ((t === 'ObjectProperty' || t === 'ObjectMethod' || t === 'Property' || t === 'MethodDefinition') && key === 'key' && !node.computed) continue
    if ((t === 'LabeledStatement' || t === 'BreakStatement' || t === 'ContinueStatement') && key === 'label') continue
    if ((t === 'FunctionDeclaration' || t === 'FunctionExpression' || t === 'ClassDeclaration' || t === 'ClassExpression' || t === 'ObjectMethod') && key === 'id') continue
    if (FUNCTION_LIKE.has(t) && key === 'params') continue
    if (t === 'VariableDeclarator' && key === 'id') continue
    walkExpression(child, refs, locals)
  }
}

/** 解析一个模板表达式：先按表达式，失败再按语句（@click="a = 1; b()"） */
function collectExpression (expr) {
  const refs = new Set()
  const locals = new Set()
  let parsed = safeParse('(' + expr + ')')
  if (!parsed.ast) parsed = safeParse('function __rv(){' + expr + '}')
  if (!parsed.ast) return { refs, locals, error: '表达式解析失败：' + expr.slice(0, 60) }
  walkExpression(parsed.ast.program, refs, locals)
  return { refs, locals, error: null }
}

/** 把 v-for / v-slot 的别名部分当函数参数解析出绑定名 */
function collectAliases (aliasExpr) {
  const locals = new Set()
  // 别名部分常常自带括号（"(item, index)"）——再套一层会变成
  // "((item, index)) => {}"，babel 判为非法的"括号赋值模式"，静默返回空集
  const params = aliasExpr.startsWith('(') ? aliasExpr : '(' + aliasExpr + ')'
  const parsed = safeParse(params + ' => {}')
  if (!parsed.ast) return locals
  walkAst(parsed.ast, (n) => {
    if (FUNCTION_LIKE.has(n.type)) for (const p of n.params || []) boundNames(p).forEach(x => locals.add(x))
  })
  return locals
}

/** 模板里引用的名字 + 模板局部别名 + 解析失败的表达式 */
function analyseTemplate (tpl) {
  const refs = new Set()
  const locals = new Set()
  const errors = []

  const addExpr = (expr) => {
    const r = collectExpression(expr)
    r.refs.forEach(n => refs.add(n))
    r.locals.forEach(n => locals.add(n))
    if (r.error) errors.push(r.error)
  }

  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    // 插值 {{ ... }}
    if (node.type === 5 && node.content?.content) addExpr(node.content.content)
    // 复合表达式
    if (node.type === 8 && Array.isArray(node.children)) {
      for (const c of node.children) if (c?.type === 5 && c.content?.content) addExpr(c.content.content)
    }
    for (const prop of node.props || []) {
      if (prop.type !== 7) continue // 只看指令（静态属性不是表达式）
      // 动态参数 :[key]="v" —— key 本身也是引用
      if (prop.arg && prop.arg.isStatic === false && prop.arg.content) addExpr(prop.arg.content)
      const exp = prop.exp?.content
      if (!exp) continue
      if (prop.name === 'for') {
        const inIdx = exp.indexOf(' in ')
        const ofIdx = exp.indexOf(' of ')
        const cut = inIdx === -1 ? ofIdx : (ofIdx === -1 ? inIdx : Math.min(inIdx, ofIdx))
        if (cut === -1) {
          addExpr(exp)
        } else {
          collectAliases(exp.slice(0, cut).trim()).forEach(n => locals.add(n))
          addExpr(exp.slice(cut + 4).trim())
        }
      } else if (prop.name === 'slot') {
        collectAliases(exp).forEach(n => locals.add(n))
      } else {
        addExpr(exp)
      }
    }
    for (const child of node.children || []) visit(child)
  }

  try {
    visit(parseTemplate(tpl))
  } catch (e) {
    errors.push('模板解析失败：' + e.message)
  }
  return { refs, locals, errors }
}

// ---------- 普通 <script> + setup() ----------
function findSetupBody (ast) {
  let body = null
  walkAst(ast, (n) => {
    if (n.type === 'ObjectMethod' && n.key?.name === 'setup') body = n.body
    if (n.type === 'Property' && n.key?.name === 'setup' && n.value?.type === 'FunctionExpression') body = n.value.body
  })
  return body
}

function analyseSetupReturn (descriptor) {
  const parsed = safeParse(descriptor.script.content)
  if (!parsed.ast) return { skip: '脚本解析失败：' + parsed.error }
  const setupBody = findSetupBody(parsed.ast)
  if (!setupBody) return { skip: '没有 setup()' }

  const declared = new Set()
  const returnedKeys = new Set()
  let hasSpread = false
  let hasObjectReturn = false
  for (const stmt of setupBody.body || []) {
    if (stmt.type === 'VariableDeclaration') {
      for (const d of stmt.declarations) boundNames(d.id).forEach(n => declared.add(n))
    } else if (stmt.type === 'FunctionDeclaration' && stmt.id?.name) {
      declared.add(stmt.id.name)
    } else if (stmt.type === 'ReturnStatement' && stmt.argument?.type === 'ObjectExpression') {
      hasObjectReturn = true
      for (const prop of stmt.argument.properties) {
        if (prop.type === 'SpreadElement') hasSpread = true
        else if (prop.key?.name) returnedKeys.add(prop.key.name)
        else if (prop.key?.value) returnedKeys.add(prop.key.value)
      }
    }
  }
  if (!hasObjectReturn) return { skip: 'setup() 没有返回对象（返回渲染函数等）' }
  if (hasSpread) return { skip: 'return 里有 ...spread（静态判定不了，不猜）' }

  const tpl = analyseTemplate(descriptor.template?.content || '')
  const missing = [...declared].filter(n => tpl.refs.has(n) && !tpl.locals.has(n) && !returnedKeys.has(n))
  return { missing, templateErrors: tpl.errors }
}

// ---------- <script setup> ----------
function analyseScriptSetup (descriptor) {
  const parsed = safeParse(descriptor.scriptSetup.content)
  if (!parsed.ast) return { skip: '脚本解析失败：' + parsed.error }

  const declared = collectTopLevel(parsed.ast)
  const propNames = collectPropNames(parsed.ast)
  if (propNames === null) return { skip: 'defineProps 用了类型参数（TS），prop 名静态判定不了' }
  propNames.forEach(n => declared.add(n))

  if (descriptor.script?.content) {
    const other = safeParse(descriptor.script.content)
    if (other.ast) {
      collectTopLevel(other.ast).forEach(n => declared.add(n))
      collectOptionKeys(other.ast).forEach(n => declared.add(n))
    }
  }

  const tpl = analyseTemplate(descriptor.template?.content || '')
  const undeclared = [...tpl.refs].filter(n =>
    !tpl.locals.has(n) &&
    !declared.has(n) &&
    !GLOBALS.has(n) &&
    !KEYWORDS.has(n) &&
    !n.startsWith('$')
  )
  return { undeclared, declaredCount: declared.size, refCount: tpl.refs.size, templateErrors: tpl.errors }
}

const files = DIRS.flatMap(d => walk(join(ROOT, d))).map(f => {
  const rel = relative(ROOT, f).replace(/\\/g, '/')
  const src = readFileSync(f, 'utf8')
  const { descriptor } = parseSfc(src)
  if (descriptor.scriptSetup) {
    return { rel, kind: 'script-setup', ...analyseScriptSetup(descriptor) }
  }
  if (!descriptor.script?.content) return { rel, kind: 'none', skip: '无脚本' }
  return { rel, kind: 'setup-return', ...analyseSetupReturn(descriptor) }
})

describe('普通 setup()：模板用到的顶层声明必须 return', () => {
  it('SR-1 模板引用的 setup 顶层声明都出现在 return 里', () => {
    const bad = files
      .filter(f => f.kind === 'setup-return')
      .flatMap(f => {
        const items = (f.missing || []).map(n => f.rel + '：' + n + '（模板用了但没 return）')
        if (f.skip && f.skip.startsWith('脚本解析失败')) items.push(f.rel + '：' + f.skip)
        return items
      })
    expect(bad, '这些名字在模板里被用到，却没从 setup() 返回（模板里是 undefined → 静默少一块信息）：').toEqual([])
  })

  it('SR-2 第 83 轮修的四个明细计数确实被 return 了（门禁不是空转）', () => {
    const page = files.find(f => f.rel === 'src/admin/views/Products.vue')
    expect(page, '找不到 src/admin/views/Products.vue').toBeTruthy()
    expect(page.kind).toBe('setup-return')
    expect(page.skip).toBeUndefined()
    expect(page.missing, '这四个计数必须已经 return').toEqual([])
  })

  it('SR-3 分析器没有静默漏扫（脚本 / 表达式解析失败都要报出来）', () => {
    const ALLOWED_SKIPS = new Set([
      '无脚本',
      '没有 setup()',
      'setup() 没有返回对象（返回渲染函数等）',
      'return 里有 ...spread（静态判定不了，不猜）',
      'defineProps 用了类型参数（TS），prop 名静态判定不了'
    ])
    const unexpected = files
      .filter(f => f.skip && !ALLOWED_SKIPS.has(f.skip) && !f.skip.startsWith('脚本解析失败'))
      .map(f => f.rel + '：' + f.skip)
    expect(unexpected, '这些文件被跳过但理由不在白名单里：').toEqual([])

    const parseFailures = files
      .filter(f => f.skip && f.skip.startsWith('脚本解析失败'))
      .map(f => f.rel + '：' + f.skip)
    expect(parseFailures, '脚本解析失败 = 门禁在偷偷漏掉文件（多半是重复声明之类的语法错误）：').toEqual([])

    const templateErrors = files
      .flatMap(f => (f.templateErrors || []).map(e => f.rel + '：' + e))
    expect(templateErrors, '模板 / 表达式解析失败 = 这条门禁对那个文件失效了：').toEqual([])

    expect(files.length, '三端 .vue 文件总数').toBeGreaterThan(50)
    const analysed = files.filter(f => !f.skip).map(f => f.rel)
    expect(analysed).toContain('src/admin/views/Products.vue')
  })
})

describe('script setup：模板引用的名字必须有声明', () => {
  it('SS-1 模板里引用的名字都在脚本里声明了（或在白名单里）', () => {
    const bad = files
      .filter(f => f.kind === 'script-setup' && f.undeclared && f.undeclared.length > 0)
      .map(f => f.rel + '：' + f.undeclared.join('、'))
    expect(bad, '这些名字在模板里被引用，脚本里却没有任何声明（undefined → 静默少一块信息 / 报错）：').toEqual([])
  })

  it('SS-2 覆盖不是空转（真的扫到了几十个 script setup 文件）', () => {
    const setups = files.filter(f => f.kind === 'script-setup')
    expect(setups.length, 'script setup 文件数').toBeGreaterThan(50)
    const analysed = setups.filter(f => !f.skip)
    expect(analysed.length, '被实际分析的 script setup 文件数').toBeGreaterThan(40)
  })
})
