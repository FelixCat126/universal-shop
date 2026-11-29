/**
 * 门户 / 合作方的图标一致性（第 74 轮）
 * ==========================================
 *
 * ## 为什么要有这条
 *
 * 用户反馈"门户的购物车图标和站内信图标太敷衍"——
 * 查下来发现：那两个是**手抄的旧版 Heroicons 路径**，
 * 而门户里其它图标用的是**新版** `@heroicons/vue/24/outline`
 * → 同一页面里两套图标（形状对不上、描边粗细不一致）→ 看着"敷衍"。
 *
 * 换掉之后，得防止以后又有人手绘（手绘是"一时快"，但会破坏整体风格）。
 *
 * ## 规则
 *
 * 门户 / 合作方里**只允许**这几种内联 `<svg>`：
 *
 *   · **品牌 logo**（门户 App.vue 的品牌标、PartnerLogo）
 *   · **favicon**
 *   · **国旗**（PhoneCountryCode，需要真实旗帜比例与颜色）
 *
 * 其余（搜索/X/下拉/加号/购物车/铃铛/券/位置/灯泡…）**一律用 Heroicons**。
 *
 * ## 用例
 *
 *   PC-1 门户/合作方里不再有"手绘标准图标"的 svg（除白名单）
 *   PC-2 白名单里的那几处确实还在（别误删 logo/国旗）
 *   PC-3 门户里用的 Heroicons 组件都真的被导入了（不能漏）
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parse } from '@vue/compiler-sfc'

const ROOT = resolve(process.cwd())

/** 允许内联 svg 的地方（按"文件 + 用途"） */
const ALLOWED = [
  'src/portal/App.vue',                       // 品牌 logo
  'src/partner/components/PartnerLogo.vue',   // 合作方 logo
  'src/partner/components/PhoneCountryCode.vue' // 国旗
]

function walk (dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.vue')) out.push(p)
  }
  return out
}

const files = [
  ...walk(join(ROOT, 'src/portal')),
  ...walk(join(ROOT, 'src/partner'))
]

describe('门户/合作方：图标一致性', () => {
  it('PC-1 只允许品牌 logo / favicon / 国旗用内联 svg', () => {
    const bad = []
    for (const f of files) {
      const rel = relative(ROOT, f).replace(/\\/g, '/')
      const src = readFileSync(f, 'utf8')
      const { descriptor } = parse(src, { filename: f })
      const tpl = descriptor.template?.content || ''
      const n = (tpl.match(/<svg[\s>]/g) || []).length
      if (n > 0 && !ALLOWED.includes(rel)) {
        bad.push(`${rel}（${n} 处内联 svg）`)
      }
    }
    expect(bad, '这些文件里有手绘 svg —— 通用图标一律用 @heroicons/vue/24/outline').toEqual([])
  })

  it('PC-2 白名单里的 logo / 国旗还在（别误删）', () => {
    for (const rel of ALLOWED) {
      const src = readFileSync(join(ROOT, rel), 'utf8')
      expect(src, `${rel} 应该还有内联 svg（logo / 国旗）`).toMatch(/<svg[\s>]/)
    }
  })

  it('PC-3 模板里用到的 Heroicons 组件都真的被导入了', () => {
    const problems = []
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      const { descriptor } = parse(src, { filename: f })
      const tpl = descriptor.template?.content || ''
      const script = (descriptor.scriptSetup?.content || '') + '\n' + (descriptor.script?.content || '')
      // 模板里 <XxxIcon /> 形式
      for (const m of tpl.matchAll(/<([A-Z][A-Za-z0-9]*Icon)\b/g)) {
        const name = m[1]
        if (!new RegExp(`import\\s*\\{[^}]*\\b${name}\\b`, 's').test(script)) {
          problems.push(`${relative(ROOT, f).replace(/\\/g, '/')} → <${name}> 没导入`)
        }
      }
    }
    expect(problems, '这些 Heroicons 组件在模板里用了但没导入 → 运行时白屏').toEqual([])
  })
})
