/**
 * 管理端图标的护栏（第 74 轮）
 * =============================
 *
 * 换图标（Element Plus → Heroicons）时踩了三个坑，
 * 而且**每一个都不会在构建时报错**，只在浏览器里炸：
 *
 * 1. **普通 `<script>` + `setup()` 的文件**：组件必须在 `components: {}` 里注册。
 *    我删了 Element Plus 的 import，却忘了 `components` 里还挂着那些名字
 *    → 模块一求值就 ReferenceError → **整页路由加载失败（白屏）**。
 * 2. **`:size="22"` 被替换脚本截成 `: :size="22"`** → 模板编译错误 → 构建失败。
 * 3. **语义名映射表漏了某个名字** → 图标**静默不渲染**（不报错，只是少个图标）。
 *
 * 所以这三条都要有护栏。
 *
 * ⚠️ 判定"这个文件是不是 `<script setup>`"**不能靠正则**：
 * 文件里的**注释**就写着"这个文件用的是普通 <script>（不是 <script setup>）"
 * → 正则会把注释里的字当成标签，判反（实测踩过）。
 * 所以这里用 **@vue/compiler-sfc 真正解析 SFC**。
 *
 * ## 用例
 *
 *   IC-1 模板里用到的组件都"可见"（setup 文件=已导入；普通 script=已注册）
 *   IC-2 AppIcon 的语义名映射表覆盖所有实际用到的 name
 *   IC-3 AppIcon 渲染出来确实是 svg
 *   IC-4 未知 name → 安静降级（不渲染、不报错）
 *   IC-5 size / color 落到 svg 上
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import AppIcon from '../../src/admin/components/AppIcon.vue'

const ROOT = resolve(process.cwd())
const ADMIN = join(ROOT, 'src/admin')

function walk (dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.vue')) out.push(p)
  }
  return out
}

const adminFiles = walk(ADMIN)

/** Element Plus 与原生标签：全局注册，不算"悬空引用" */
const GLOBAL_OK = /^(el-|i$|div$|span$|template$|component$|Transition$|KeepAlive$|Teleport$|Suspense$|Router)/

/**
 * 剥掉注释。
 *
 * 为什么必须剥：这个项目里到处是**解释性注释**，而且注释里**经常出现组件名**
 * （例如"图标统一到 AppIcon（Heroicons）"）。
 * 不剥的话，注释里的 "AppIcon" 会被当成"已注册" → 护栏**永远绿** → 白屏也抓不到。
 */
function stripComments (code) {
  return String(code)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')   // 块注释
    .replace(/^\s*\/\/.*$/gm, ' ')            // 行注释
}

describe('管理端图标：悬空组件引用', () => {
  it('IC-1 模板里用到的组件都可见（setup 文件=已导入；普通 script=已注册）', () => {
    const problems = []
    for (const file of adminFiles) {
      const src = readFileSync(file, 'utf8')
      const { descriptor, errors } = parse(src, { filename: file })
      if (errors.length) continue
      const tpl = descriptor.template?.content || ''
      const setupBlock = descriptor.scriptSetup?.content || ''
      const plainBlock = descriptor.script?.content || ''
      const isSetup = !!descriptor.scriptSetup

      // 已导入的名字（**先剥注释** —— 注释里常出现组件名）
      const imported = new Set()
      for (const block of [stripComments(setupBlock), stripComments(plainBlock)]) {
        for (const m of block.matchAll(/import\s+([A-Za-z0-9_$]+)\s+from/g)) imported.add(m[1])
        for (const m of block.matchAll(/import\s*\{([^}]*)\}/g)) {
          for (const n of m[1].split(',')) {
            const nm = n.split(/\s+as\s+/).pop().trim()
            if (nm) imported.add(nm)
          }
        }
      }
      // 本地定义
      const defined = new Set()
      for (const block of [stripComments(setupBlock), stripComments(plainBlock)]) {
        for (const m of block.matchAll(/(?:const|let|function)\s+([A-Za-z0-9_$]+)/g)) defined.add(m[1])
      }
      // 普通 script 里 components: {} 注册的
      const registered = new Set()
      const cb = stripComments(plainBlock).match(/components\s*:\s*\{([\s\S]*?)\n\s*\}/)
      if (cb) for (const m of cb[1].matchAll(/([A-Za-z0-9_$]+)\s*,?/g)) registered.add(m[1])

      // 反过来也要查：**components: {} 里注册的每个名字都必须可见**。
      // 否则模块一求值就 ReferenceError → 整页路由加载失败（白屏）——
      // 而**构建不报错**，只有浏览器里才看得见（第 74 轮真踩过）。
      const plainStripped = stripComments(plainBlock)
      const cb2 = plainStripped.match(/components\s*:\s*\{([\s\S]*?)\n\s*\}/)
      if (cb2) {
        for (const m of cb2[1].matchAll(/([A-Za-z0-9_$]+)\s*,?/g)) {
          const name = m[1]
          if (imported.has(name) || defined.has(name)) continue
          if (GLOBAL_OK.test(name)) continue
          problems.push(`${relative(ROOT, file)} → components 里注册了未导入的「${name}」（模块求值就抛 → 白屏）`)
        }
      }

      for (const m of tpl.matchAll(/<([A-Z][A-Za-z0-9]*)\b/g)) {
        const name = m[1]
        if (GLOBAL_OK.test(name)) continue
        if (isSetup) {
          // <script setup>：导入即可用
          if (imported.has(name) || defined.has(name)) continue
        } else {
          // 普通 <script>：**必须注册进 components**（光 import 不够）
          if (registered.has(name) || defined.has(name)) continue
        }
        problems.push(`${relative(ROOT, file)} → <${name}>（${isSetup ? 'script setup' : '普通 script'}）`)
      }
    }
    expect(problems, '这些组件在模板里被用到，但没导入/没注册 → 运行时白屏或图标不显示').toEqual([])
  })

  it('IC-2 AppIcon 的映射表覆盖所有实际用到的 name', () => {
    const used = new Set()
    for (const file of adminFiles) {
      const src = readFileSync(file, 'utf8')
      for (const m of src.matchAll(/<AppIcon\s+name="([^"]+)"/g)) used.add(m[1])
    }
    expect(used.size, '管理端应该真的在用 AppIcon').toBeGreaterThan(0)

    const iconSrc = readFileSync(join(ADMIN, 'components/AppIcon.vue'), 'utf8')
    // 剥注释（注释里提到过图标名）+ 逗号可有可无（映射表最后一项常常没逗号）
    const mapped = new Set([...stripComments(iconSrc).matchAll(/^\s{2}(\w+):\s*[A-Z]\w+Icon,?\s*$/gm)].map(m => m[1]))
    const missing = [...used].filter(n => !mapped.has(n))
    expect(missing, '这些 name 在映射表里没有 → 图标会静默不渲染').toEqual([])
  })

  it('IC-3 AppIcon 渲染出的是 svg（不是空）', async () => {
    const w = mount(AppIcon, { props: { name: 'refresh' } })
    expect(w.find('svg').exists()).toBe(true)
    expect(w.html()).toContain('svg')
  })

  it('IC-4 未知 name → 不渲染，也不报错（安静降级）', async () => {
    const w = mount(AppIcon, { props: { name: '不存在的图标名' } })
    expect(w.find('svg').exists()).toBe(false)
  })

  it('IC-5 size / color 落到 svg 上', async () => {
    const w = mount(AppIcon, { props: { name: 'money', size: 32, color: '#409EFF' } })
    const style = w.find('svg').attributes('style') || ''
    expect(style).toContain('32px')
    expect(style).toContain('#409EFF')
  })
})
