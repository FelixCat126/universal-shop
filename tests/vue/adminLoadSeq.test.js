/**
 * 管理端列表页「请求序号守卫」门禁（第 8 轮 · 第 86 轮重写）
 * =========================================================
 *
 * ## 为什么要有这条
 *
 * 列表页的两种写法，差别很大：
 *
 *   · `if (loading.value) return` —— **在途就丢弃新请求**
 *     用户改了筛选条件，旧请求还在飞 → 新请求被整个丢掉 →
 *     表格显示**旧筛选结果**，而筛选器上显示的是**新条件**（对不上）。
 *
 *   · 序号守卫（`const seq = ++loadSeq` + `if (seq !== loadSeq) return`）
 *     —— **丢弃过期响应**，新请求照常发出去。
 *
 * 第 8 轮把管理端 12 个列表页统一成了后者。这条测试守住它，
 * 免得以后新写一个列表页又用回前一种。
 *
 * ## 第 86 轮为什么要重写（P9）
 *
 * 原来的两条判据都**能被空格绕过**：
 *
 *   · `/loading\.value = true|isLoading\.value = true/`
 *     → 写成 `loading.value=true`（没有空格）就**匹配不上**
 *     → `doesLoad` 为 false → **整页被跳过检查** → 门禁照样绿
 *   · `/\+\+\w*[Ss]eq/` 与 `/seq !== \w*[Ss]eq/` 同理
 *
 * 而且原来的粒度是**整页**：一个页面里只要**有**一处守卫就算过，
 * 次级 loader（弹层里的分页、详情里的子列表）没有守卫也看不出来
 * （第 86 轮 · M5 就是这种漏网）。
 *
 * 现在的判据：
 *   · **按函数**判定：脚本里每一个「会把 *loading 置 true」的函数，
 *     都必须**自己**带序号守卫
 *   · 所有正则都**允许任意空格**（\s*=\s*、\s*!==\s*）
 *   · 白名单里的页面必须**确实没有守卫**才允许豁免
 *     （补了守卫就要从白名单删掉，否则门禁红）
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const VIEWS_DIR = path.join(ROOT, 'src/admin/views')

/**
 * 允许没有序号守卫的页面（表单提交，不是列表加载）。
 *
 * 第 86 轮：白名单项必须**确实没有守卫**才允许豁免 ——
 * 补了守卫还留在白名单里 → 门禁红（别让豁免变成永久漏洞）。
 */
const NO_SEQ_GUARD = [
  'Login.vue',
  'Password.vue'
]

/** 去掉注释（注释里提到旧写法不算数） */
function stripComments (src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line) => {
      const t = line.trim()
      if (t.startsWith('//') || t.startsWith('*')) return line.replace(/[^\n]/g, ' ')
      return line
    })
    .join('\n')
}

/**
 * 会把「加载中」标志置 true 的赋值。
 *
 * 命中的名字：loading / isLoading / loadingInstances / loadingTransactions /
 * loadingAddresses …（**列表加载**类的）
 * 不命中：chartsLoading / detailLoading / imageUploading（不是列表加载）
 *
 * ⚠️ 空格**必须**容忍：`loading.value=true` 与 `loading . value = true`
 * 都要认出来，否则整页会被跳过检查。
 */
const LOADING_SET_RE = /\b((?:is)?loading[A-Za-z]*)\s*\.\s*value\s*=\s*true\b/g

/** 序号守卫：`++xxxSeq` 与 `seq !== xxxSeq`（空格容忍） */
const HAS_SEQ_BUMP = /\+\+\s*\w*[Ss]eq\w*/
const HAS_SEQ_CHECK = /\bseq\s*!==\s*\w*[Ss]eq\w*/

/**
 * 把脚本切成大括号块。
 *
 * @returns {Array<{start:number,end:number}>}
 */
function findBlocks (src) {
  const blocks = []
  const stack = []
  let i = 0
  let quote = null
  while (i < src.length) {
    const ch = src[i]
    if (quote) {
      if (ch === '\\') { i += 2; continue }
      if (ch === quote) quote = null
      i++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; i++; continue }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (ch === '{') { stack.push(i); i++; continue }
    if (ch === '}') {
      const start = stack.pop()
      if (start !== undefined) blocks.push({ start, end: i })
      i++
      continue
    }
    i++
  }
  return blocks
}

/** 这段大括号是不是某个**函数**的函数体（`=> {` / `function xxx () {`） */
function isFunctionBody (src, braceIndex) {
  const before = src.slice(Math.max(0, braceIndex - 160), braceIndex)
  return /(?:=>|\bfunction\b[^(]*\([^)]*\))\s*$/.test(before)
}

/**
 * 找出所有「置 loading」的语句，以及它们各自所在的**函数**。
 *
 * @returns {Array<{name:string,pos:number,fnStart:number,fnEnd:number|null,fnText:string}>}
 */
function findLoadingSetters (src) {
  const blocks = findBlocks(src)
  const out = []
  LOADING_SET_RE.lastIndex = 0
  let m
  while ((m = LOADING_SET_RE.exec(src)) !== null) {
    const pos = m.index
    // 找**最内层**的、属于函数的、包含这个位置的块
    let best = null
    for (const b of blocks) {
      if (b.start < pos && pos < b.end && isFunctionBody(src, b.start)) {
        if (!best || b.start > best.start) best = b
      }
    }
    out.push({
      name: m[1],
      pos,
      fnStart: best ? best.start : -1,
      fnEnd: best ? best.end : null,
      fnText: best ? src.slice(best.start, best.end + 1) : ''
    })
  }
  return out
}

/** 这个文件的脚本段（去掉 template / style） */
function scriptOf (src) {
  const parts = []
  const re = /<script[^>]*>([\s\S]*?)<\/script>/g
  let m
  while ((m = re.exec(src)) !== null) parts.push(m[1])
  return stripComments(parts.join('\n'))
}

describe('admin.loadSeq', () => {
  it('列表页不能「在途就丢弃新请求」', () => {
    const problems = []
    for (const file of fs.readdirSync(VIEWS_DIR).filter((f) => f.endsWith('.vue'))) {
      const src = stripComments(fs.readFileSync(path.join(VIEWS_DIR, file), 'utf8'))
      if (/if\s*\(\s*loading\s*\.\s*value\s*\)\s*return/.test(src)) {
        problems.push(file + ': 出现了「在途就丢弃新请求」（if (loading.value) return）—— ' +
          '新筛选条件会被整个丢掉，表格与筛选器对不上。要改成序号守卫');
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('');
  });

  it('每个会把 loading 置 true 的函数都必须有请求序号守卫', () => {
    const problems = []
    for (const file of fs.readdirSync(VIEWS_DIR).filter((f) => f.endsWith('.vue'))) {
      if (NO_SEQ_GUARD.includes(file)) continue
      const src = scriptOf(fs.readFileSync(path.join(VIEWS_DIR, file), 'utf8'))
      for (const setter of findLoadingSetters(src)) {
        if (setter.fnStart < 0) {
          problems.push(file + ': 找不到「' + setter.name + '.value = true」所属的函数 —— ' +
            '请把它挪进一个函数里，并给这个函数加请求序号守卫');
          continue
        }
        const hasGuard = HAS_SEQ_BUMP.test(setter.fnText) && HAS_SEQ_CHECK.test(setter.fnText)
        if (!hasGuard) {
          problems.push(file + ': 设置 ' + setter.name + ' 的那个函数没有请求序号守卫 —— ' +
            '连续筛选/翻页时慢响应会覆盖新结果');
        }
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('');
  });

  it('白名单里的页面都还在，且**确实没有**序号守卫', () => {
    const problems = []
    for (const f of NO_SEQ_GUARD) {
      const file = path.join(VIEWS_DIR, f)
      if (!fs.existsSync(file)) {
        problems.push(f + '：文件已经不存在了 —— 把它从 NO_SEQ_GUARD 删掉');
        continue
      }
      const src = scriptOf(fs.readFileSync(file, 'utf8'))
      // 白名单豁免的前提：整个文件里一个序号守卫都没有
      if (HAS_SEQ_BUMP.test(src) || HAS_SEQ_CHECK.test(src)) {
        problems.push(f + '：已经加了请求序号守卫 —— 把它从 NO_SEQ_GUARD 删掉' +
          '（豁免只给"确实没有守卫"的页面，别让它变成永久漏洞）');
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('');
  });

  it('判据不被空格绕过（loading.value=true 也要被抓出来）', () => {
    // 造一个"没有守卫"的 loader：无论写成 `loading.value = true` 还是
    // `loading.value=true`，都必须被判成"要置 loading" → 没有守卫就该报出来
    const fake = 'const f = async () => {\n  loading.value=true\n  try {\n    await api.get()\n  } finally {\n    loading.value = false\n  }\n}\n'
    const setters = findLoadingSetters(fake)
    expect(setters.length, 'loading.value=true 也必须被认出来').toBe(1)
    expect(HAS_SEQ_BUMP.test(setters[0].fnText), '没有守卫就不该通过').toBe(false)
  });

  it('带序号守卫的 loader，错误分支（catch / else）也必须先判 seq（过期请求不该弹提示）', () => {
    // 第 86 轮：Orders.vue 的 !ok 分支与 catch 都没有 seq 守卫 —— 慢的旧请求回来还会弹「加载失败」。
    const problems = []
    for (const file of fs.readdirSync(VIEWS_DIR).filter(f => f.endsWith('.vue'))) {
      if (NO_SEQ_GUARD.includes(file)) continue
      const src = scriptOf(fs.readFileSync(path.join(VIEWS_DIR, file), 'utf8'))
      for (const setter of findLoadingSetters(src)) {
        const fn = setter.fnText || ''
        if (!/\+\+\s*\w*[Ss]eq\w*/.test(fn)) continue
        const branches = [
          ...fn.matchAll(/\}\s*catch\s*\([^)]*\)\s*\{([\s\S]{0,260})/g),
          ...fn.matchAll(/\}\s*else\s*\{([\s\S]{0,260})/g)
        ]
        for (const m of branches) {
          const body = m[1]
          const head = body.split('\n').slice(0, 4).join('\n')
          // 只管**会弹提示**的分支（console.error 只是日志噪声），并且只管**会清行**的列表 loader ——
          // 那是运营真正会看到「过期提示」的地方（第 86 轮）。
          const showsToast = /ElMessage\.(error|warning)/.test(body)
          const clearsRows = /\.value\s*=\s*\[\]/.test(fn)
          if (showsToast && clearsRows && !/seq\s*!==/.test(head)) {
            const seqVar = (fn.match(/const\s+seq\s*=\s*\+\+(\w+)/) || [])[1] || '?'
            const kind = /catch/.test(m[0]) ? 'catch' : 'else'
            const bodyLines = body.split('\n').filter(l => l.trim())
            problems.push(
              'GATE_ITEM::' + file + '::' + kind + '::' + seqVar + '::' +
              JSON.stringify(m[0]) + '::' + JSON.stringify(bodyLines[0] || '') + '::' + JSON.stringify(bodyLines[1] || '')
            )
          }
        }
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('')
  })

  it('命门：扫描范围不能空过（列表页数与 loading 置位数都要有下限）', () => {
    const files = fs.readdirSync(VIEWS_DIR).filter(f => f.endsWith('.vue'))
    expect(files.length, 'src/admin/views 下的 .vue 数量异常 —— 扫描范围可能空了').toBeGreaterThan(15)
    let setters = 0
    for (const f of files) {
      const src = scriptOf(fs.readFileSync(path.join(VIEWS_DIR, f), 'utf8'))
      setters += findLoadingSetters(src).length
    }
    expect(setters, '一个 loading 置位都没扫到 —— 序号门禁等于空过').toBeGreaterThan(15)
  });
});
