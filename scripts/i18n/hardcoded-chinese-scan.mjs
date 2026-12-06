#!/usr/bin/env node
/**
 * 硬编码中文扫描
 *
 * ## 为什么需要它
 *
 * 第 78 轮查出：管理端的**泰文/英文语言包从来没被真正加载过** ——
 * 也就是说那些「已经翻好、只是没接上」的文案，白维护了几个月。
 *
 * 反过来还有另一半风险：**没走 i18n 的硬编码中文**。
 * 语言包再完美，界面里写死的「操作」「保存」也会在切到泰文时留在原地 ——
 * 变成"泰语界面里夹着一个中文按钮"。
 *
 * 这份扫描找的就是这些。门禁见 tests/vue/hardcodedChinese.test.js。
 *
 * ## 判据（第 8 轮扩充 · 第 86 轮再收紧）
 *
 * ### A. 模板层
 *   · **模板文本节点**（>中文<）
 *   · **静态属性值**（placeholder="中文" / title= / aria-label= / alt= …）
 *   · **动态绑定属性**里引号内的**字面量中文**（第 86 轮新增）
 *     —— 例：`:placeholder="t('referral.placeholder') || '请输入推荐码'"`
 *     `t()` 调用里的 key 不算（那是 i18n），但 `|| '请输入推荐码'` 这种
 *     **兜底字面量**算（它就是写死的文案）。
 *
 * ### B. 脚本层
 *
 *   以前脚本层只查一种形态：ElMessage('图片上传成功') —— **首参是字面量**。
 *   于是下面这些**全都漏了**：
 *
 *     ElMessage.error(t('x') + '，请重试')          ← 表达式里有中文
 *     ElMessage.error(data.message || '未知错误')     ← 兜底字面量
 *     .catch(() => ({ message: '网络错误' }))         ← 藏在对象属性里
 *     description: '多币种汇算 USD|CNY|MYR'           ← 会入库、会在列表里显示
 *
 *   现在脚本层按**上下文**判定"这段中文会不会上屏"：
 *
 *     · **用户可见的提示 API**：ElMessage / ElMessageBox / ElNotification /
 *       toast / notify / showToast / showError … —— **任意参数**里的中文都算
 *       （第 86 轮：`ElMessage('操作成功')` 这种**直接调用**也算，
 *        原来只认 `ElMessage.xxx(` 这种带方法名的写法）
 *     · **用户可见的对象属性**：message / title / description / reason /
 *       label / text / placeholder / hint / note / detail / desc
 *     · **用户可见的变量名**：const message = '…' / const errorText = '…'
 *       （第 86 轮：变量表与属性表**合并成一张** —— 原来属性表里有 `text`、
 *       变量表里却没有，`const errorText = '操作失败'` 就漏了）
 *     · **会抛给用户看的异常**：new Error('库存不足') / alert('确定要删除吗')
 *       / confirm('确定要删除吗')
 *
 *   console.* 里的中文**不算** —— 那是给开发者看的日志，不是界面文案。
 *
 * ### C. JS 模块（第 8 轮新增 · 第 86 轮扩范围）
 *
 *   src/<app>/{stores,api,router,utils,composables}/ 下的 .js 文件
 *   **以及 src/<app>/*.js 平铺文件**（第 86 轮：`src/partner/router.js`
 *   原来完全没被扫到）整体按脚本层规则扫。
 *
 * ## 排除
 *
 *   · 注释（HTML 注释与 JS 的行/块注释）
 *   · `t('...')` 调用里的 key（第 86 轮：**只**排除 t() 调用本身，
 *     表达式里其它位置的中文字面量照样算）
 *
 * ## 用法
 *
 *   node scripts/i18n/hardcoded-chinese-scan.mjs
 *   node scripts/i18n/hardcoded-chinese-scan.mjs --app admin
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const APPS = ['portal', 'partner', 'admin']

/** 会显示给用户的属性 */
export const USER_FACING_ATTRS = [
  'placeholder', 'title', 'aria-label', 'label', 'alt', 'content',
  'confirm-button-text', 'empty-text'
]

/**
 * 会把内容弹给用户看的 API（第 86 轮：直接调用也算）。
 *
 * 原来的正则要求 `name.method(` —— `ElMessage('操作成功')` 这种
 * **直接调用**根本匹配不到（ElMessage 本身就是个函数）。
 */
export const USER_FACING_CALLS = [
  'ElMessage', 'ElMessageBox', 'ElNotification', 'ElLoading',
  'toast', 'notify', 'showToast', 'showError', 'showSuccess', 'showWarning',
  'showMessageToast', 'showInfo',
  // 第 86 轮新增：会抛给用户看 / 直接问用户的
  'Error', 'alert', 'confirm'
]

/**
 * 会显示给用户的**名字**（第 86 轮：属性表与变量表**合并成一张**）。
 *
 * 两种形态都算：
 *   · 对象属性：`message: '中文'`
 *   · 变量声明：`const message = '中文'` / `let text = '中文'`
 */
export const USER_FACING_NAMES = [
  'message', 'msg', 'errorMessage', 'warnMessage', 'successMessage',
  'infoMessage', 'title', 'label', 'placeholder', 'description', 'reason',
  'text', 'errorText', 'hint', 'note', 'detail', 'desc'
]

/** 兼容旧名字（外部可能引用） */
export const USER_FACING_PROPS = USER_FACING_NAMES
export const USER_FACING_VARS = USER_FACING_NAMES

/** JS 模块目录（第 8 轮新增） */
export const JS_MODULE_DIRS = ['stores', 'api', 'router', 'utils', 'composables']

/** 汉字 */
const HAN = '\u3400-\u9FFF'

/** 含汉字的判定 */
const hasHan = (s) => new RegExp('[' + HAN + ']').test(s)

function collectFiles (dir, acc = [], ext = /\.vue$/) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'i18n') continue
      collectFiles(full, acc, ext)
    } else if (ext.test(entry.name)) {
      acc.push(full)
    }
  }
  return acc
}

/** 去掉注释，避免把注释里的中文当成文案 */
function stripComments (src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 去掉 JS 的**整行**注释（// 开头）与注释续行 */
function stripLineComments (src) {
  return src
    .split('\n')
    .map((line) => {
      const t = line.trim()
      if (t.startsWith('//') || t.startsWith('*')) return line.replace(/[^\n]/g, ' ')
      return line
    })
    .join('\n')
}

/** 只看 <template> 段（脚本里的字符串不是"模板文案"） */
function templateOf (src) {
  const i = src.indexOf('<template>')
  if (i < 0) return ''
  const j = src.lastIndexOf('</template>')
  return src.slice(i, j > 0 ? j : src.length)
}

/** 取 <script> 段（普通 script 与 script setup 都要） */
function scriptsOf (src) {
  const out = []
  const re = /<script[^>]*>([\s\S]*?)<\/script>/g
  let m
  while ((m = re.exec(src)) !== null) out.push(m[1])
  return out.join('\n')
}

/** 从 openIdx（必须是 '('）开始取**配平**的括号内容 */
function balancedArgs (src, openIdx) {
  if (src[openIdx] !== '(') return ''
  let depth = 0
  let quote = null
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return src.slice(openIdx + 1, i)
    }
  }
  return src.slice(openIdx + 1)
}

/** 段里的中文字符串字面量 */
function chineseLiterals (text) {
  const out = []
  const re = /(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g
  let m
  while ((m = re.exec(text)) !== null) {
    const value = m[2]
    if (hasHan(value)) out.push({ text: value.trim(), index: m.index })
  }
  return out
}

/** console.* 调用里的内容不算（开发者日志，不是界面文案） */
function consoleRanges (script) {
  const ranges = []
  const re = /\bconsole\s*\.\s*\w+\s*\(/g
  let m
  while ((m = re.exec(script)) !== null) {
    const openIdx = script.indexOf('(', m.index)
    const args = balancedArgs(script, openIdx)
    ranges.push([m.index, m.index + args.length + 2])
  }
  return ranges
}

const inRanges = (ranges, index) => ranges.some(([a, b]) => index >= a && index <= b)

/**
 * 扫一段脚本，返回"可能上屏"的中文硬编码
 * @param {string} script 已去注释的脚本文本
 * @returns {Array<{kind:string,text:string}>}
 */
export function scanScriptChinese (script) {
  const hits = []
  const logs = consoleRanges(script)

  // 1) 用户可见的提示 API —— **任意参数**里的中文
  //    第 86 轮：`ElMessage('…')` 这种直接调用也要算
  for (const name of USER_FACING_CALLS) {
    const re = new RegExp('\\b' + name + '(?:\\s*\\.\\s*\\w+)?\\s*\\(', 'g')
    let m
    while ((m = re.exec(script)) !== null) {
      const openIdx = script.indexOf('(', m.index)
      if (inRanges(logs, openIdx)) continue
      const args = balancedArgs(script, openIdx)
      for (const lit of chineseLiterals(args)) {
        hits.push({ kind: '提示', text: lit.text.slice(0, 60) })
      }
    }
  }

  // 2) 用户可见的对象属性：message: '中文'
  //    与 3) 用户可见的变量名：const message = '中文' —— 同一张表（第 86 轮）
  for (const name of USER_FACING_NAMES) {
    const propRe = new RegExp("(?<![\\w$])" + name + "\\s*:\\s*(['`])", 'g')
    let m
    while ((m = propRe.exec(script)) !== null) {
      const quote = m[1]
      const start = m.index + m[0].length
      const end = script.indexOf(quote, start)
      if (end < 0) continue
      const value = script.slice(start, end)
      if (!hasHan(value)) continue
      if (inRanges(logs, m.index)) continue
      hits.push({ kind: '文案', text: value.trim().slice(0, 60) })
    }

    const varRe = new RegExp("\\b(?:const|let|var)\\s+" + name + "\\s*=\\s*(['`])", 'g')
    while ((m = varRe.exec(script)) !== null) {
      const quote = m[1]
      const start = m.index + m[0].length
      const end = script.indexOf(quote, start)
      if (end < 0) continue
      const value = script.slice(start, end)
      if (!hasHan(value)) continue
      if (inRanges(logs, m.index)) continue
      hits.push({ kind: '文案', text: value.trim().slice(0, 60) })
    }
  }

  return hits
}

/**
 * 扫一段模板里的**动态绑定属性**，找出引号内的字面量中文。
 *
 * `:placeholder="t('x')"` → t() 里的 key 是 i18n，不算；
 * `:placeholder="t('x') || '请输入推荐码'"` → 那个 `'请输入推荐码'` 算
 * （它就是写死的兜底文案）。
 *
 * @param {string} tpl 已去注释的模板文本
 * @returns {Array<{kind:string,text:string}>}
 */
export function scanTemplateBindings (tpl) {
  const hits = []
  const attrRe = /(?<![\w-])(?::|v-bind:)([a-zA-Z][\w-]*)\s*=\s*"([^"]*)"/g
  let m
  while ((m = attrRe.exec(tpl)) !== null) {
    const attr = m[1]
    const expr = m[2]
    if (!hasHan(expr)) continue
    // 把 t(...) 调用整段去掉 —— 里面的 key 是 i18n，不算硬编码
    const withoutT = expr.replace(/\bt\s*\([^()]*\)/g, ' ')
    for (const lit of chineseLiterals(withoutT)) {
      hits.push({ kind: '绑定:' + attr, text: lit.text.slice(0, 60) })
    }
  }
  return hits
}

/**
 * 扫一个端，返回硬编码中文的清单。
 * @param {string} app portal / partner / admin
 * @returns {Array<{file:string,kind:string,text:string}>}
 */
export function scanHardcodedChinese (app) {
  const srcRoot = path.join(ROOT, 'src', app)
  const files = [
    ...collectFiles(path.join(srcRoot, 'views')),
    ...collectFiles(path.join(srcRoot, 'components')),
    // 根目录的 .vue（App.vue）也要扫（第 86 轮）：以前只扫 views/components，
    // 于是 App.vue 里的硬编码中文永远看不见。
    ...fs.readdirSync(srcRoot, { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith('.vue'))
      .map(e => path.join(srcRoot, e.name))
  ]

  const hits = []
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8')
    const tpl = stripComments(templateOf(raw))

    // 1) 模板文本节点：>中文<
    const textRe = new RegExp('>([^<>{}]*[' + HAN + '][^<>{}]*)<', 'g')
    let m
    while ((m = textRe.exec(tpl)) !== null) {
      hits.push({
        file: path.relative(ROOT, file),
        kind: '文本',
        text: m[1].trim().slice(0, 60)
      })
    }

    // 2) 面向用户的**静态**属性
    for (const attr of USER_FACING_ATTRS) {
      const re = new RegExp('(?<![:\\w-])' + attr + '\\s*=\\s*"([^"]*[' + HAN + '][^"]*)"', 'g')
      while ((m = re.exec(tpl)) !== null) {
        hits.push({
          file: path.relative(ROOT, file),
          kind: attr,
          text: m[1].trim().slice(0, 60)
        })
      }
    }

    // 3) **动态绑定属性**里的字面量中文（第 86 轮新增）
    for (const h of scanTemplateBindings(tpl)) {
      hits.push({
        file: path.relative(ROOT, file),
        kind: h.kind,
        text: h.text
      })
    }

    // 4) 脚本段里"可能上屏"的中文（第 8 轮：从"首参字面量"扩到上下文判定）
    const script = stripLineComments(stripComments(scriptsOf(raw)))
    for (const h of scanScriptChinese(script)) {
      hits.push({
        file: path.relative(ROOT, file),
        kind: h.kind,
        text: h.text
      })
    }
  }

  // 5) JS 模块目录（第 8 轮新增）
  for (const dirName of JS_MODULE_DIRS) {
    const jsFiles = collectFiles(path.join(srcRoot, dirName), [], /\.js$/)
    for (const file of jsFiles) {
      const raw = fs.readFileSync(file, 'utf8')
      const script = stripLineComments(stripComments(raw))
      for (const h of scanScriptChinese(script)) {
        hits.push({
          file: path.relative(ROOT, file),
          kind: h.kind,
          text: h.text
        })
      }
    }
  }

  // 6) **平铺**的 JS 文件（第 86 轮新增）
  //    src/partner/router.js、src/admin/main.js 之类原来完全没被扫到
  const flatJs = fs.existsSync(srcRoot)
    ? fs.readdirSync(srcRoot, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.js'))
      .map((e) => path.join(srcRoot, e.name))
    : []
  for (const file of flatJs) {
    const raw = fs.readFileSync(file, 'utf8')
    const script = stripLineComments(stripComments(raw))
    for (const h of scanScriptChinese(script)) {
      hits.push({
        file: path.relative(ROOT, file),
        kind: h.kind,
        text: h.text
      })
    }
  }

  return hits
}

/* ---------------- CLI ---------------- */
const isCli = process.argv[1] && process.argv[1].endsWith('hardcoded-chinese-scan.mjs')
if (isCli) {
  const args = process.argv.slice(2)
  const appArg = args.includes('--app') ? args[args.indexOf('--app') + 1] : null
  const apps = appArg ? [appArg] : APPS

  let total = 0
  for (const app of apps) {
    const hits = scanHardcodedChinese(app)
    total += hits.length
    console.log('\n===== ' + app + ' =====')
    console.log('硬编码中文 ' + hits.length + ' 处')
    const byFile = new Map()
    for (const h of hits) {
      if (!byFile.has(h.file)) byFile.set(h.file, [])
      byFile.get(h.file).push(h)
    }
    for (const [file, list] of byFile) {
      console.log('  ' + file)
      for (const h of list) console.log('      [' + h.kind + '] ' + h.text)
    }
  }
  console.log('\n合计：' + total + ' 处')
}
