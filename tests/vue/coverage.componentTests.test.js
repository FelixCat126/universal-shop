/**
 * 组件单测覆盖缺口门禁（第 8 轮 · 第 86 轮重写）
 * ==================================================
 *
 * ## 为什么要有这条
 *
 * 「哪些组件有单测」这件事以前**没人管** → 缺口只会**静默增长**：
 * 新写一个组件、忘了写测试，没有任何东西会提醒。
 *
 * 第 8 轮体检就发现 5 个高风险组件**一个测试都没有**：
 *   · src/partner/components/PartnerOnlinePayModal.vue（支付确认，错了就是资损）
 *   · src/admin/views/Users.vue
 *   · src/portal/views/ForgotPassword.vue / ResetPassword.vue
 *   · src/portal/components/CookieBanner.vue
 *
 * ## 这条测试做什么
 *
 * 扫三端所有 .vue 组件，找出**没有任何单测真的 import 过**的那些，
 * 断言这个集合**没有超过**下面写死的「已知缺口」白名单。
 *
 * ## 第 86 轮为什么要重写（第 9 项 / P13）
 *
 * 原来判「有没有单测」用的是**子串匹配**：
 *
 *     !allTests.includes(base) && !allTests.includes(rel)
 *
 * 只要测试文件里**出现过**这个文件名就算"有单测" —— 于是：
 *
 *   · `tests/vue/portalIconConsistency.test.js` 的**注释**里有 "App.vue"
 *     → App.vue 被算成"已覆盖"
 *   · `tests/vue/components.NotFound.test.js` 断言里写了 'Home'
 *     → Home.vue 被算成"已覆盖"
 *   · `tests/vue/router.portal.test.js` 断言 `toContain('Checkout')`
 *     → Checkout.vue 被算成"已覆盖"
 *
 * 实测：真正 import 过的组件只有 16 个，其它都是**虚假覆盖**。
 *
 * 现在改成**解析测试文件里的 import 语句**：
 *
 *     import Foo from '.../Foo.vue'
 *     const Foo = await import('.../Foo.vue')
 *
 * 建立「组件 → 测试文件」映射（别名 @ / @portal / @admin / @partner 也会解析）。
 *
 * 白名单也变成**双向**的：
 *   · 白名单里的组件必须**仍然没有单测** —— 补了单测就要把它从白名单删掉
 *     （否则门禁红：别让缺口"名存实亡"）
 *   · 白名单里的文件必须**还存在**
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const APPS = ['portal', 'admin', 'partner']

/** 与 vitest.vue.config.js 保持一致的别名 */
const ALIASES = {
  '@': path.join(ROOT, 'src'),
  '@server': path.join(ROOT, 'src/server'),
  '@portal': path.join(ROOT, 'src/portal'),
  '@admin': path.join(ROOT, 'src/admin'),
  '@partner': path.join(ROOT, 'src/partner'),
  '@tests': path.join(ROOT, 'tests')
}

/** 递归收集文件 */
function collect (dir, acc = [], ext = null) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'i18n' || entry.name === 'dist') continue
      collect(full, acc, ext)
    } else if (!ext || entry.name.endsWith(ext)) {
      acc.push(full)
    }
  }
  return acc
}

/** 仓库相对路径（统一用 '/'） */
const repoRel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/')

/**
 * 把 import 里的路径解析成仓库相对路径。
 *
 * @param {string} spec import 语句里的路径
 * @param {string} fromFile 发起 import 的文件（相对路径按它解析）
 * @returns {string|null} 仓库相对路径；解析不了就返回 null
 */
function resolveImportPath (spec, fromFile) {
  if (!spec || !spec.endsWith('.vue')) return null
  let abs = null
  // 1) 别名
  for (const [alias, target] of Object.entries(ALIASES)) {
    if (spec === alias || spec.startsWith(alias + '/')) {
      abs = path.join(target, spec.slice(alias.length + 1))
      break
    }
  }
  // 2) 相对路径
  if (!abs) {
    if (!spec.startsWith('.')) return null
    abs = path.resolve(path.dirname(fromFile), spec)
  }
  return repoRel(abs)
}

/** 从一段源码里抽出所有 import 到的 .vue 组件 */
function collectImportedComponents (src, fromFile) {
  const out = new Set()
  // import X from '...vue' / import { a } from '...vue'
  const fromRe = /\bimport\s+[^'"]*?from\s*['"]([^'"]+\.vue)['"]/g
  // const X = await import('...vue')
  const dynRe = /\bimport\s*\(\s*['"]([^'"]+\.vue)['"]\s*\)/g
  let m
  while ((m = fromRe.exec(src)) !== null) {
    const rel = resolveImportPath(m[1], fromFile)
    if (rel) out.add(rel)
  }
  while ((m = dynRe.exec(src)) !== null) {
    const rel = resolveImportPath(m[1], fromFile)
    if (rel) out.add(rel)
  }
  return out
}

/**
 * 已知缺口白名单（第 8 轮）：每一个都**还没有**单测 ——
 * 补测试时**从这里删掉对应那一行**（第 86 轮：门禁会检查"补了却没删"）。
 */
const KNOWN_UNCOVERED = [
  // ---- portal ----
  'src/portal/App.vue',
  'src/portal/components/SliderCaptcha.vue',
  'src/portal/components/ThailandAddressSelector.vue',
  'src/portal/components/ui/Toast/ToastContainer.vue',
  'src/portal/components/ui/Toast/ToastItem.vue',
  'src/portal/views/Home.vue',
  'src/portal/views/LegalPage.vue',
  'src/portal/views/Login.vue',
  'src/portal/views/Notifications.vue',
  'src/portal/views/Profile.vue',
  'src/portal/views/Register.vue',
  'src/portal/views/cart/Cart.vue',
  'src/portal/views/cart/Checkout.vue',
  'src/portal/views/order/OrderDetail.vue',
  'src/portal/views/product/ProductDetail.vue',
  // ---- admin ----
  'src/admin/App.vue',
  'src/admin/components/CountUp.vue',
  'src/admin/components/CountryFlag.vue',
  'src/admin/components/CsvImportDialog.vue',
  'src/admin/components/ExportTaskDialog.vue',
  'src/admin/components/SliderCaptcha.vue',
  'src/admin/views/AfterSales.vue',
  'src/admin/views/AuditLogs.vue',
  'src/admin/views/Bundles.vue',
  'src/admin/views/CouponTemplates.vue',
  'src/admin/views/Login.vue',
  'src/admin/views/NotFound.vue',
  'src/admin/views/OperationLogs.vue',
  'src/admin/views/Operators.vue',
  'src/admin/views/Orders.vue',
  'src/admin/views/PartnerOrders.vue',
  'src/admin/views/Partners.vue',
  'src/admin/views/PaymentReconciliation.vue',
  'src/admin/views/Password.vue',
  'src/admin/views/Points.vue',
  'src/admin/views/ProductCategories.vue',
  'src/admin/views/Products.vue',
  'src/admin/views/Promotions.vue',
  // ---- partner ----
  'src/partner/App.vue',
  'src/partner/components/PartnerLogo.vue',
  'src/partner/components/PhoneCountryCode.vue',
  'src/partner/components/SliderCaptcha.vue',
  'src/partner/components/ThailandAddressSelector.vue',
  'src/partner/components/ToastContainer.vue',
  'src/partner/components/ToastItem.vue',
  'src/partner/views/Addresses.vue',
  'src/partner/views/Login.vue',
  'src/partner/views/NotFound.vue',
  'src/partner/views/Orders.vue',
  'src/partner/views/Password.vue',
  'src/partner/views/Shop.vue'
]

describe('coverage.componentTests', () => {
  it('没有任何单测 import 过的 .vue 组件不超过已知缺口集合', () => {
    const vues = []
    for (const app of APPS) collect(path.join(ROOT, 'src', app), vues, '.vue')

    // 组件 → 真正 import 过它的测试文件
    const coveredBy = new Map()
    for (const testFile of collect(path.join(ROOT, 'tests', 'vue'), [], '.test.js')) {
      const src = fs.readFileSync(testFile, 'utf8')
      for (const comp of collectImportedComponents(src, testFile)) {
        if (!coveredBy.has(comp)) coveredBy.set(comp, [])
        coveredBy.get(comp).push(repoRel(testFile))
      }
    }

    const uncovered = vues
      .map((f) => repoRel(f))
      .filter((rel) => !coveredBy.has(rel))

    const allowed = new Set(KNOWN_UNCOVERED)
    const newGaps = uncovered.filter((rel) => !allowed.has(rel))

    expect(
      newGaps.join('\n'),
      '下面这些组件**没有任何单测 import 过**，而且不在已知缺口白名单里：\n' +
      newGaps.join('\n') +
      '\n\n要么给它补一个单测，要么把它加进 tests/vue/coverage.componentTests.test.js 的' +
      'KNOWN_UNCOVERED（明确承认这个缺口，别让它悄悄长出来）'
    ).toBe('')
  });

  it('已知缺口白名单里的每一项都还在（别让它变成空条目）', () => {
    const problems = []
    for (const rel of KNOWN_UNCOVERED) {
      if (!fs.existsSync(path.join(ROOT, rel))) {
        problems.push(rel + '：文件已经不存在了 —— 把它从 KNOWN_UNCOVERED 删掉');
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('')
  });

  it('补了单测的组件必须从已知缺口白名单里删掉（第 86 轮 · P13）', () => {
    const vues = []
    for (const app of APPS) collect(path.join(ROOT, 'src', app), vues, '.vue')

    const covered = new Set()
    for (const testFile of collect(path.join(ROOT, 'tests', 'vue'), [], '.test.js')) {
      const src = fs.readFileSync(testFile, 'utf8')
      for (const comp of collectImportedComponents(src, testFile)) covered.add(comp)
    }

    const stale = KNOWN_UNCOVERED.filter((rel) => covered.has(rel))
    expect(
      stale.join('\n'),
      '下面这些组件**已经有单测 import 它们了**，却还留在已知缺口白名单里 —— ' +
      '把它们从 KNOWN_UNCOVERED 删掉（缺口名存实亡 = 门禁失去意义）：\n' +
      stale.join('\n')
    ).toBe('')
  });
});
