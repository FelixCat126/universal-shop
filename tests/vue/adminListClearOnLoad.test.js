/**
 * 管理端列表页「筛选/翻页先清空旧行 + 行级操作在 loading 时禁用」门禁（第 86 轮）
 * ===========================================================================
 *
 * 这一轮修的行为：筛选变化后旧数据仍留在表格里，而行级操作没有禁用 ——
 * 运营会对着「不在当前筛选结果里」的那一行点改状态/删除（改错行）。
 * 修法是 loader 开头先把行数组置空，并把行内操作在 loading 时禁用。
 *
 * ⚠️ 以前**没有任何门禁**覆盖它（grep tests 0 命中）—— 这条钉住：
 *   LC-1 每个把 loading 置 true 的函数，15 行内必须出现一次「行数组置空」；
 *   LC-2 有行内 el-dropdown 的页面必须写 :disabled="loading"；
 *   LC-3 命门：扫描范围不能空过。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const VIEWS_DIR = path.join(ROOT, 'src/admin/views')

const LOADING_SET = /\b(?:is)?[Ll]oading[A-Za-z]*\s*\.\s*value\s*=\s*true\b/
const CLEAR_ROWS = /\.value\s*=\s*\[\]/
const TOTAL_CLEAR = /\b(?:[A-Za-z]*[Tt]otal[A-Za-z]*|pagination\.total)\s*(?:\.value)?\s*=\s*0\b/
/** loader 里「从响应里给总数赋值」——没有就不要求清总数（响应是数组的页面） */
const TOTAL_ASSIGN = /\b(?:[A-Za-z]*[Tt]otal[A-Za-z]*|pagination\.total)\s*(?:\.value)?\s*=\s*(?!0\b)/
const ROW_DROPDOWN = /<el-dropdown\b/
const DISABLED_LOADING = /:disabled="(?:is)?[Ll]oading[A-Za-z]*"/

/**
 * 不是「行列表」的页面：它们的 loading 置位与行级操作无关，不需要清空行数组。
 * ⚠️ 每条必须写理由；并且**必须仍然存在**（见 LC-4）—— 页面改没了就要从这张表删掉。
 */
const NO_ROW_CLEAR = {
  'Dashboard.vue': '仪表盘：概览 + 趋势图，没有行级操作',
  'Login.vue': '登录页：没有列表',
  'Password.vue': '改密页：没有列表',
  'SystemConfig.vue': '系统配置：键值表单，没有行级操作'
}

describe('管理端列表页：清空旧行 + 禁用行级操作', () => {
  const files = fs.readdirSync(VIEWS_DIR).filter(f => f.endsWith('.vue'))

  it('LC-1 每个把 loading 置 true 的函数，15 行内必须先把行数组置空', () => {
    const problems = []
    for (const f of files) {
      if (NO_ROW_CLEAR[f]) continue
      const lines = fs.readFileSync(path.join(VIEWS_DIR, f), 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (!LOADING_SET.test(line)) return
        const window = lines.slice(i, i + 16).join('\n')
        if (!CLEAR_ROWS.test(window)) {
          problems.push(
            f + ':' + (i + 1) + ' 置 loading 后 15 行内没有把行数组置空 —— ' +
            '旧行会留在表格里，运营会对着上一套筛选结果点行内操作（改错行）'
          )
        }
      })
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('')
  })

  it('LC-2 有行内操作下拉的页面必须写 :disabled="loading"', () => {
    const problems = []
    for (const f of files) {
      const src = fs.readFileSync(path.join(VIEWS_DIR, f), 'utf8')
      if (!ROW_DROPDOWN.test(src)) continue
      if (!DISABLED_LOADING.test(src)) {
        problems.push(f + ' 有 el-dropdown 却没有 :disabled="loading" —— 加载中仍可点行内操作')
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('')
  })

  it('LC-5 清空行数组的同时必须把总数也清零（否则「共 N 条」短暂显示旧值）', () => {
    // 第 86 轮：loader 只清行不清总数 → 加载窗口内表格是空的、分页却还写着上一套筛选的「共 N 条」。
    const NO_TOTAL_CLEAR = {
      'AfterSales.vue': '响应是数组，没有分页总数',
      'Operators.vue': '响应是数组，没有分页总数'
    }
    const problems = []
    for (const f of files) {
      if (NO_TOTAL_CLEAR[f]) continue
      const lines = fs.readFileSync(path.join(VIEWS_DIR, f), 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (!LOADING_SET.test(line)) return
        const pre = lines.slice(i, i + 16).join('\n')
        const around = lines.slice(i, i + 40).join('\n')
        if (!CLEAR_ROWS.test(pre)) return // LC-1 已经管了
        if (!TOTAL_ASSIGN.test(around)) return // 这个 loader 根本不维护总数（响应是数组）
        if (!TOTAL_CLEAR.test(pre)) {
          problems.push(f + ':' + (i + 1) + ' 清了行却没清总数 —— 加载窗口内「共 N 条」还是上一套筛选的结果')
        }
      })
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('')
  })

  it('LC-4 白名单里的页面必须仍然存在（否则要从 NO_ROW_CLEAR 删掉）', () => {
    for (const [f, reason] of Object.entries(NO_ROW_CLEAR)) {
      const file = path.join(VIEWS_DIR, f)
      expect(fs.existsSync(file), `${f} 已不存在 —— 请把它从 NO_ROW_CLEAR 删掉（原理由：${reason}）`).toBe(true)
      const src = fs.readFileSync(file, 'utf8')
      expect(LOADING_SET.test(src), `${f} 里已经没有 loading 置位了 —— 请把它从 NO_ROW_CLEAR 删掉（原理由：${reason}）`).toBe(true)
    }
  })

  it('LC-3 命门：至少要扫到 15 个页面与 15 处 loading 置位', () => {
    expect(files.length, 'src/admin/views 下的 .vue 数量异常 —— 扫描范围可能空了').toBeGreaterThan(15)
    let setters = 0
    for (const f of files) {
      const src = fs.readFileSync(path.join(VIEWS_DIR, f), 'utf8')
      setters += (src.match(new RegExp(LOADING_SET.source, 'g')) || []).length
    }
    expect(setters, '一个 loading 置位都没扫到 —— 这条门禁等于空过').toBeGreaterThan(15)
  })
})
