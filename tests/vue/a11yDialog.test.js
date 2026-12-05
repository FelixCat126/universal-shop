/**
 * 自定义弹窗 & 校验错误的无障碍门禁（第 8 轮）
 * ================================================
 *
 * ## 为什么要有这条
 *
 * 第 8 轮体检发现三处系统性缺口：
 *
 *   1. 全仓 aria-describedby **0 命中** —— 带校验错误的输入
 *      只靠红框告诉 sighted 用户「你错了」；读屏软件**什么都不知道**。
 *   2. 7 个**自定义**弹窗（不是 el-dialog，是自己写的 fixed 遮罩）
 *      没有 dialog 语义、没有焦点管理、Esc 关不掉。
 *   3. 加载中的容器没有 aria-busy —— 读屏用户不知道页面在加载。
 *
 * ## 这条测试守什么
 *
 *   · **自定义弹窗**（遮罩用 fixed inset-0）所在文件必须出现
 *     role="dialog" 与 aria-modal="true"
 *   · 带**校验错误绑定**（errors.x / profileErrors.x / passwordErrors.x）
 *     的文件必须有 aria-invalid 与 aria-describedby
 *   · 每个 aria-describedby 引用到的 id，**必须**在同文件里存在，
 *     且那个元素必须带 role="alert"（否则错误提示不会被播报）
 *
 * ## 白名单
 *
 * 没有白名单：弹窗语义是**硬要求**，要么加，要么把自定义弹窗换成 el-dialog。
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const APPS = ['portal', 'admin', 'partner']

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

/**
 * 自定义弹窗的判据：
 *
 * 遮罩层用 `fixed inset-0` 的**容器元素**（el-dialog 不是这个写法）。
 * 排除两类不是弹窗的 fixed 容器：
 *   · `aria-hidden="true"` —— 纯遮罩（点空白关闭用的那层）
 *   · `role="alert"` —— 全屏错误兜底（fatalError 覆盖层）
 */
const MODAL_MARKER = /<div[^>]*class="[^"]*\bfixed inset-0\b[^"]*"[^>]*>/g

/** 这个文件里有没有「自定义弹窗」 */
function hasCustomModal (src) {
  const re = new RegExp(MODAL_MARKER.source, 'g')
  let m
  while ((m = re.exec(src)) !== null) {
    const tag = m[0]
    if (/aria-hidden="true"/.test(tag)) continue
    if (/role="alert"/.test(tag)) continue
    return true
  }
  return false
}

/** 校验错误绑定的字段（errors.x / profileErrors.x / passwordErrors.x / formErrors.x） */
/**
 * 校验错误绑定的字段（errors.x / profileErrors.x / passwordErrors.x / formErrors.x）
 *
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
    it(app + ' 端：自定义弹窗必须有 dialog 语义', () => {
      const problems = []
      for (const file of collectVue(path.join(ROOT, 'src', app))) {
        const src = fs.readFileSync(file, 'utf8')
        if (!hasCustomModal(src)) continue
        const rel = path.relative(ROOT, file)
        if (!/role="dialog"/.test(src)) {
          problems.push(rel + ': 自定义弹窗缺 role="dialog"');
        }
        if (!/aria-modal="true"/.test(src)) {
          problems.push(rel + ': 自定义弹窗缺 aria-modal="true"');
        }
      }
      expect(
        problems.join('\n'),
        app + ' 端有 ' + problems.length + ' 处自定义弹窗缺少 dialog 语义 ——\n' +
        '读屏软件会把它当普通内容念，键盘用户也拿不到焦点：\n' +
        problems.join('\n')
      ).toBe('')
    })
  }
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
    ).toBe('')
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
    ).toBe('')
  });
});
