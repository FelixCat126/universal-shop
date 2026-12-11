/** 临时：管理端新功能走查（滞销分析/订单时间线/授信字段） */
import { chromium } from '@playwright/test'
import fs from 'node:fs'
const OUT = '/tmp/uishots'
fs.mkdirSync(OUT, { recursive: true })
const BASE = 'https://eshop.cider-bar.com'
const token = process.env.SHOT_ADMIN_TOKEN
const b = await chromium.launch()
const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } })
const page = await ctx.newPage()
const bad = []
page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url().replace(BASE, '').slice(0, 60)) })
await page.addInitScript(t => {
  localStorage.setItem('admin_token', t)
  localStorage.setItem('admin_info', JSON.stringify({ id: 1, username: 'admin', role: 'super_admin' }))
  localStorage.setItem('admin-language', 'zh-CN')
}, token)

// 仪表盘（滞销分析在 actionable 卡里）
await page.goto(BASE + '/admin/dashboard', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3500)
await page.screenshot({ path: `${OUT}/admin-dash-new.png`, fullPage: true })
const dash = await page.evaluate(() => {
  const t = document.body.innerText || ''
  return {
    hasStagnant: /滞销/.test(t),
    stagnantLine: (t.match(/[^\n]*滞销[^\n]*/) || [''])[0].slice(0, 80)
  }
})
console.log('dashboard: ' + JSON.stringify(dash))

// 订单列表（时间线入口）
await page.goto(BASE + '/admin/orders', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3000)
await page.screenshot({ path: `${OUT}/admin-orders-new.png` })
const orders = await page.evaluate(() => {
  const t = document.body.innerText || ''
  return { hasTimelineWord: /时间线|timeline/i.test(t), rows: document.querySelectorAll('.el-table__row').length }
})
console.log('orders: ' + JSON.stringify(orders))

// 打开第一个订单的详情（找时间线）
const detailBtn = page.locator('.el-table__row').first().getByRole('button', { name: /详情|查看/i }).first()
if (await detailBtn.count()) {
  await detailBtn.click().catch(() => {})
  await page.waitForTimeout(1500)
  const tl = await page.evaluate(() => {
    const t = document.querySelector('.el-dialog, [role="dialog"]')?.innerText || ''
    return { dialogHasTimeline: /时间线|timeline/i.test(t), dialogSample: t.slice(0, 200) }
  })
  console.log('order detail: ' + JSON.stringify(tl).slice(0, 300))
  await page.screenshot({ path: `${OUT}/admin-order-detail.png` })
}

// 合作方管理（授信字段）
await page.goto(BASE + '/admin/partners', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3000)
const partners = await page.evaluate(() => {
  const t = document.body.innerText || ''
  return { hasCredit: /授信|额度/i.test(t), sample: t.slice(0, 120) }
})
console.log('partners: ' + JSON.stringify(partners))
await page.screenshot({ path: `${OUT}/admin-partners.png` })

console.log('BAD=' + JSON.stringify(bad.slice(0, 8)))
await b.close()
