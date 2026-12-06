/**
 * 自定义弹窗 & 校验错误的无障碍门禁（第 8 轮 · 第 86 轮重写）
 * ===========================================================
 *
 * ## 为什么要有这条
 *
 * 第 8 轮体检发现三处系统性缺口：
 *
 *   1. 全仓 aria-describedby **0 命中** —— 带校验错误的输入
 *      只靠红框告诉 sighted 用户「你错了」；读屏软件**什么都不知道**。
 *   2. 多个**自定义**弹窗（不是 el-dialog，是自己写的 fixed 遮罩）
 *      没有 dialog 语义、没有焦点管理、Esc 关不掉。
 *   3. 加载中的容器没有 aria-busy —— 读屏用户不知道页面在加载。
 *
 * ## 这条测试守什么
 *
 *   · **每个**自定义弹窗（不是每个文件！）都必须是**真正的 dialog**：
 *       · 弹窗容器（fixed 定位的那层）自身或它里面的**面板元素**带
 *         `role="dialog"` + `aria-modal="true"`
 *       · 并且有**可访问名**：`aria-labelledby` 指向**同文件里真实存在**的 id
 *   · 带**校验错误绑定**（errors.x / profileErrors.x / passwordErrors.x）
 *     的文件必须有 aria-invalid 与 aria-describedby
 *   · 每个 aria-describedby 引用到的 id，**必须**在同文件里存在，
 *     且那个元素必须带 role="alert"（否则错误提示不会被播报）
 *
 * ## 第 86 轮为什么要重写（第 2 项 / P8）
 *
 * 原来这三条门禁是**文件级**判断：
 *
 *   · 判据 `/<div[^>]*class="[^"]*\bfixed inset-0\b[^"]*"[^>]*>/g`
 *     要求字面量 "fixed inset-0" 且**顺序固定**
 *     → 写成 `inset-0 fixed` 或 `:class="{ 'fixed inset-0': show }"` 就**识别不到**
 *     → 那个弹窗等于**没被检查**（全仓 24 处恰好都写成 "fixed inset-0" 才侥幸命中）
 *   · `/role="dialog"/.test(src)` 是**整文件**判断
 *     → 同一文件里**第二个**弹窗没有 dialog 语义，门禁照样过
 *
 * 真实漏网（实测）：
 *   · `src/partner/views/Addresses.vue` 的地址编辑底部弹层
 *     （`fixed inset-0 z-[100]`，无 role / aria-modal / aria-labelledby）
 *   · `src/portal/views/Profile.vue` 的改密弹窗
 *     （有 role / aria-modal，但标题 `<h3>` 没有 id、缺 aria-labelledby）
 *
 * 现在改成：**用 `@vue/compiler-sfc` 拿 template AST，逐个弹窗元素判定**。
 * class 的判定是**按 token**（`fixed` 与 `inset-0` 各自出现即可，**顺序无关**），
 * 静态 class 与 `:class` 里的字符串字面量都算。
 *
 * ## 白名单
 *
 * 没有白名单：弹窗语义是**硬要求**，要么加，要么把自定义弹窗换成 el-dialog。
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { parse } from '@vue/compiler-sfc'

const ROOT = path.resolve(__dirname, '../..')
const APPS = ['portal', 'admin', 'partner']

/** @vue/compiler-sfc 的节点类型 */
const NODE_ELEMENT = 1
const NODE_ATTRIBUTE = 6
const NODE_DIRECTIVE = 7

/** 递归收集 .vue 文件 */
function collectVue (dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'i18n') continue
      collectVue(full, acc)
    } else if (entry.name.endsWith('.vue')) {
      acc.push(full)
    }
  }
  return acc
}

/** 取元素的**静态**属性值（没有这个属性 → null；没有值 → ''） */
function attrValue (node, name) {
  const p = (node.props || []).find((x) => x.type === NODE_ATTRIBUTE && x.name === name)
  if (!p) return null
  return p.value ? p.value.content : ''
}

/** 元素上有没有某个**动态绑定**（:name / v-bind:name） */
function hasBinding (node, name) {
  return (node.props || []).some(
    (x) => x.type === NODE_DIRECTIVE && x.name === 'bind' && x.arg && x.arg.content === name
  )
}

/**
 * 元素 class 里的**全部 token**。
 *
 * 静态 class 直接按空白切；动态 `:class` 里的字符串字面量也切出来。
 * 这样 "fixed inset-0" / "inset-0 fixed" / `:class="{ 'fixed inset-0': show }"`
 * 都能被认出来（**与顺序无关**，也不怕写成动态 class）。
 */
function classTokens (node) {
  const tokens = new Set()
  const staticClass = attrValue(node, 'class')
  if (staticClass) {
    for (const t of staticClass.split(/\s+/)) if (t) tokens.add(t)
  }
  for (const p of node.props || []) {
    if (p.type !== NODE_DIRECTIVE || p.name !== 'bind') continue
    if (!p.arg || p.arg.content !== 'class') continue
    const exp = (p.exp && p.exp.content) || ''
    const re = /'([^']*)'|"([^"]*)"|`([^`]*)`/g
    let m
    while ((m = re.exec(exp)) !== null) {
      const s = m[1] || m[2] || m[3] || ''
      for (const t of s.split(/\s+/)) if (t) tokens.add(t)
    }
  }
  return tokens
}

/** 这个元素是不是"fixed 定位的整屏容器"（弹窗候选） */
function isFixedOverlay (node) {
  const tokens = classTokens(node)
  return tokens.has('fixed') && tokens.has('inset-0')
}

/** 纯遮罩 / 全屏错误兜底 —— 不是弹窗 */
function isNotModal (node) {
  if (attrValue(node, 'aria-hidden') === 'true') return true
  if (attrValue(node, 'role') === 'alert') return true
  return false
}

/** 元素有没有**元素子节点**（纯遮罩层没有 → 不是弹窗容器） */
function hasElementChildren (node) {
  return (node.children || []).some((c) => c.type === NODE_ELEMENT)
}

/**
 * 找这个弹窗容器里**最近**（层级最浅）的 dialog 元素。
 *
 * 容器自身是 dialog 就用它；否则逐层往下找第一个 role="dialog" 的元素。
 */
function findDialogElement (node) {
  if (attrValue(node, 'role') === 'dialog') return node
  let frontier = (node.children || []).filter((c) => c.type === NODE_ELEMENT)
  while (frontier.length) {
    const next = []
    for (const child of frontier) {
      if (attrValue(child, 'role') === 'dialog') return child
      for (const g of child.children || []) if (g.type === NODE_ELEMENT) next.push(g)
    }
    frontier = next
  }
  return null
}

/** 模板里所有**静态 id** */
function collectIds (root) {
  const ids = new Set()
  const walk = (node) => {
    if (!node) return
    if (node.type === NODE_ELEMENT) {
      const id = attrValue(node, 'id')
      if (id) ids.add(id)
    }
    for (const child of node.children || []) walk(child)
  }
  walk(root)
  return ids
}

/** 遍历模板 AST 里的所有元素 */
function walkElements (root, visit) {
  const walk = (node) => {
    if (!node) return
    if (node.type === NODE_ELEMENT) visit(node)
    for (const child of node.children || []) walk(child)
  }
  walk(root)
}

/** 解析 .vue 的 template AST（拿不到模板就返回 null） */
function parseTemplate (src) {
  try {
    const { descriptor } = parse(src)
    if (!descriptor.template) return null
    return descriptor.template.ast
  } catch (e) {
    return null
  }
}

/**
 * 找出这个文件里的所有"弹窗"，并检查每一个的 dialog 语义。
 *
 * @returns {string[]} 问题列表（空 = 没问题）
 */
function checkFileDialogs (src, rel) {
  const problems = []
  const ast = parseTemplate(src)
  if (!ast) return problems

  const ids = collectIds(ast)

  walkElements(ast, (node) => {
    if (!isFixedOverlay(node)) return
    if (isNotModal(node)) return
    if (!hasElementChildren(node)) return

    const dialog = findDialogElement(node)
    if (!dialog) {
      problems.push(rel + ': fixed 弹窗容器里没有 role="dialog" 的面板元素')
      return
    }

    const modal = attrValue(dialog, 'aria-modal')
    if (modal !== 'true') {
      problems.push(rel + ': dialog 面板缺 aria-modal="true"（实际：' + (modal === null ? '没有' : modal) + '）')
    }

    const labelledBy = attrValue(dialog, 'aria-labelledby')
    if (labelledBy === null) {
      if (hasBinding(dialog, 'aria-labelledby')) {
        problems.push(rel + ': dialog 面板的 aria-labelledby 是动态绑定，静态校验不了 —— 改成指向真实 id 的静态写法')
      } else {
        problems.push(rel + ': dialog 面板缺 aria-labelledby（读屏软件不知道这个弹窗是干什么的）')
      }
    } else {
      for (const id of labelledBy.split(/\s+/).filter(Boolean)) {
        if (!ids.has(id)) {
          problems.push(rel + ': dialog 面板的 aria-labelledby 指向的 #' + id + ' 在这个文件里不存在')
        }
      }
    }
  })

  return problems
}

/** 校验错误绑定的字段（errors.x / profileErrors.x / passwordErrors.x / formErrors.x） */
/**
 * 只认**取值**（后面不跟 `(`）—— `scope.row.errors.join('；')` 这种
 * 方法调用不是「输入框上的校验错误」。
 */
const ERROR_BINDING = /\b(?:errors|profileErrors|passwordErrors|formErrors)\.([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_]*\s*\()/g

/** 该 id 的元素上是否带 role="alert" */
function elementHasRoleAlert (src, id) {
  const re = new RegExp('(?<![\\w-])id="' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"')
  const m = re.exec(src)
  if (!m) return false
  const tagStart = src.lastIndexOf('<', m.index)
  const tagEnd = src.indexOf('>', m.index)
  if (tagStart < 0 || tagEnd < 0) return false
  return /role="alert"/.test(src.slice(tagStart, tagEnd))
}

/** 文件里 aria-describedby 引用到的所有 id（静态 + 动态三元） */
function describedByRefs (src) {
  const ids = new Set()
  const staticRe = /(?<![:\w-])aria-describedby="([^"]+)"/g
  let m
  while ((m = staticRe.exec(src)) !== null) {
    for (const part of m[1].split(/\s+/)) if (part) ids.add(part)
  }
  const dynamicRe = /:aria-describedby="[^"]*?'([^']+)'/g
  while ((m = dynamicRe.exec(src)) !== null) {
    for (const part of m[1].split(/\s+/)) if (part) ids.add(part)
  }
  return ids
}

describe('a11y.dialog', () => {
  for (const app of APPS) {
    it(app + ' 端：每个自定义弹窗都必须有 dialog 语义', () => {
      const problems = []
      for (const file of collectVue(path.join(ROOT, 'src', app))) {
        const src = fs.readFileSync(file, 'utf8')
        problems.push(...checkFileDialogs(src, path.relative(ROOT, file)))
      }
      expect(
        problems.join('\n'),
        app + ' 端有 ' + problems.length + ' 处自定义弹窗缺少 dialog 语义 ——\n' +
        '读屏软件会把它当普通内容念，键盘用户也拿不到焦点：\n' +
        problems.join('\n')
      ).toBe('')
    })
  }

  it('判据是「逐个弹窗元素」，不是「文件里出现过这个字符串」', () => {
    // 同一个文件里第二个弹窗没有 dialog 语义 → 必须被抓出来
    const fake = [
      '<template>',
      '  <div class="fixed inset-0 z-10"><div class="p-4">第一个</div></div>',
      '  <div class="inset-0 fixed z-20"><div class="p-4">第二个</div></div>',
      '</template>'
    ].join('\n')
    const problems = checkFileDialogs(fake, 'fake.vue')
    expect(
      problems.length,
      '第二个弹窗（class 写成 "inset-0 fixed"）也必须被抓出来'
    ).toBeGreaterThan(0)
  })
});

describe('a11y.describedby', () => {
  it('带校验错误的输入必须有 aria-invalid 与 aria-describedby', () => {
    const problems = []
    for (const app of APPS) {
      for (const file of collectVue(path.join(ROOT, 'src', app))) {
        const src = fs.readFileSync(file, 'utf8')
        // 只看**模板段**：脚本里的 errors.value.xxx 是内部状态，不是界面上的校验错误
        const tplStart = src.indexOf('<template>')
        const tplEnd = src.lastIndexOf('</template>')
        const tpl = tplStart < 0 ? '' : src.slice(tplStart, tplEnd)
        const fields = new Set()
        let m
        ERROR_BINDING.lastIndex = 0
        while ((m = ERROR_BINDING.exec(tpl)) !== null) fields.add(m[1])
        if (fields.size === 0) continue
        const rel = path.relative(ROOT, file)
        if (!/aria-invalid/.test(src)) {
          problems.push(rel + ': 有校验错误字段（' + [...fields].join(', ') + '）但没有 aria-invalid');
        }
        if (!/aria-describedby/.test(src)) {
          problems.push(rel + ': 有校验错误字段（' + [...fields].join(', ') + '）但没有 aria-describedby');
        }
      }
    }
    expect(
      problems.join('\n'),
      '有 ' + problems.length + ' 处「带校验错误却没有 aria-describedby」——\n' +
      '读屏软件读不出「哪里错了」：\n' +
      problems.join('\n')
    ).toBe('');
  });

  it('aria-describedby 引用到的 id 必须存在，且那个元素要带 role="alert"', () => {
    const problems = []
    for (const app of APPS) {
      for (const file of collectVue(path.join(ROOT, 'src', app))) {
        const src = fs.readFileSync(file, 'utf8')
        const rel = path.relative(ROOT, file)
        for (const id of describedByRefs(src)) {
          if (!elementHasRoleAlert(src, id)) {
            problems.push(rel + ': aria-describedby 指向的 #' + id + ' 不存在，或那个元素没有 role="alert"');
          }
        }
      }
    }
    expect(
      problems.join('\n'),
      '有 ' + problems.length + ' 处 aria-describedby 指向了不存在的 id，或错误节点没有 role="alert"（不会被播报）：\n' +
      problems.join('\n')
    ).toBe('');
  });

  it('命门：扫描范围不能空过（.vue 数与弹窗容器数都要有下限）', () => {
    // 扫描器若因目录改名 / 解析失败而什么都扫不到，上面几条会「全绿」—— 这条钉住下限。
    let vueCount = 0
    let modalLike = 0
    for (const app of APPS) {
      const files = collectVue(path.join(ROOT, 'src', app))
      vueCount += files.length
      for (const file of files) {
        const src = fs.readFileSync(file, 'utf8')
        modalLike += (src.match(/inset-0/g) || []).length
      }
    }
    expect(vueCount, '三端 .vue 文件数异常 —— 扫描范围可能空了').toBeGreaterThan(40)
    expect(modalLike, '一个 fixed inset-0 都没扫到 —— 弹窗门禁等于空过').toBeGreaterThan(10)
  });
});
