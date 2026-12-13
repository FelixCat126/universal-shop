/**
 * R168 门户品牌头部展示契约。
 * 使用 SFC 编译 + 静态结构断言，避免为纯视觉改造引入完整 App 的接口与浏览器依赖。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileTemplate, parse } from '@vue/compiler-sfc'

const filename = resolve(process.cwd(), 'src/portal/App.vue')
const source = readFileSync(filename, 'utf8')
const { descriptor } = parse(source, { filename })
const template = descriptor.template?.content || ''
const script = descriptor.scriptSetup?.content || ''

describe('portal.App R168 storefront header', () => {
  it('头部 SFC 可编译，采用 sticky 轻玻璃与统一页面底色', () => {
    const result = compileTemplate({ source: template, filename, id: 'portal-storefront-header' })
    expect(result.errors).toEqual([])
    expect(template).toMatch(/<header[\s\S]*?class="sticky top-0[^"]*bg-white\/80[^"]*backdrop-blur-xl/)
    expect(template).toContain('class="min-h-screen bg-[#f6f8fb] text-slate-900"')
  })

  it('品牌使用 Heroicons ShoppingBag，保留原品牌 testid 与首页路由', () => {
    expect(script).toMatch(/import\s*\{[^}]*ShoppingBagIcon[^}]*\}\s*from\s*'@heroicons\/vue\/24\/outline'/)
    expect(template).toContain('data-testid="brand"')
    expect(template).toContain(':to="{ name: \'Home\' }"')
    expect(template).toContain('<ShoppingBagIcon')
    expect(template).toContain('{{ SITE.name }}')
  })

  it('登录/注册/购物车入口与 badge 数据保持不变，主操作层级清晰', () => {
    expect(template).toContain('to="/login"')
    expect(template).toContain('to="/register"')
    expect(template).toContain('to="/cart"')
    expect(template).toContain('v-if="cartStore.itemCount > 0"')
    expect(template).toContain('{{ cartStore.itemCount }}')
    expect(template).toContain('min-w-[1.25rem]')
    expect(template).toMatch(/to="\/register"[\s\S]*?class="[^"]*bg-blue-600[^"]*font-semibold/)
  })
})
