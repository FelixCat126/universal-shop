/**
 * 组件单测覆盖缺口门禁（第 8 轮）
 * =================================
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
 * 扫三端所有 .vue 组件，找出**没有任何单测引用**的那些，
 * 断言这个集合**没有超过**下面写死的「已知缺口」白名单。
 *
 * 也就是说：
 *   · 白名单里的组件 → 已知的、暂时还没测的（允许存在，但不许变多）
 *   · 白名单外的组件 → 必须已经有单测引用
 *
 * ## 怎么算「有单测引用」
 *
 * 任一 tests/vue 下的 .test.js 源码里出现了该组件的**文件名**（不含扩展名）
 * 或它的**仓库相对路径**。粗一点，但足够挡住「悄悄新增一个没测试的组件」。
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const APPS = ['portal', 'admin', 'partner']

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

/** 已知缺口白名单（第 8 轮）：每一个都还没写单测 —— 补测试时**从这里删掉对应那一行** */
const KNOWN_UNCOVERED = [
  'src/portal/components/ThailandAddressSelector.vue',
  'src/portal/components/ui/Toast/ToastContainer.vue',
  'src/portal/components/ui/Toast/ToastItem.vue',
  'src/portal/views/LegalPage.vue',
  'src/portal/views/Notifications.vue',
  'src/admin/components/CountryFlag.vue',
  'src/admin/components/CsvImportDialog.vue',
  'src/admin/components/ExportTaskDialog.vue',
  'src/admin/views/AfterSales.vue',
  'src/admin/views/AuditLogs.vue',
  'src/admin/views/Bundles.vue',
  'src/admin/views/CouponTemplates.vue',
  'src/admin/views/OperationLogs.vue',
  'src/admin/views/PartnerOrders.vue',
  'src/admin/views/Partners.vue',
  'src/admin/views/PaymentReconciliation.vue',
  'src/admin/views/Points.vue',
  'src/admin/views/ProductCategories.vue',
  'src/admin/views/Promotions.vue',
  'src/partner/components/ThailandAddressSelector.vue',
  'src/partner/components/ToastContainer.vue',
  'src/partner/components/ToastItem.vue',
  'src/partner/views/Addresses.vue',
  'src/partner/views/Shop.vue'
];

describe('coverage.componentTests', () => {
  it('没有任何单测引用的 .vue 组件不超过已知缺口集合', () => {
    const vues = []
    for (const app of APPS) collect(path.join(ROOT, 'src', app), vues, '.vue');

    const allTests = collect(path.join(ROOT, 'tests', 'vue'), [], '.test.js')
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n');

    const uncovered = vues
      .map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
      .filter((rel) => {
        const base = path.basename(rel, '.vue');
        return !allTests.includes(base) && !allTests.includes(rel);
      });

    const allowed = new Set(KNOWN_UNCOVERED);
    const newGaps = uncovered.filter((rel) => !allowed.has(rel));

    expect(
      newGaps.join('\n'),
      '下面这些组件**没有任何单测引用**，而且不在已知缺口白名单里：\n' +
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
});
