/**
 * 管理后台移动端可用性（R190）
 *
 * 不只检查"页面能打开"，而是把第 188~189 轮的真实错位固化成布局断言：
 *   AML-1 320/360/390px KPI 两列、金额完整、标签不逐字竖排、无页面溢出
 *   AML-2 详情长单号完整、描述不竖排、时间线可横滑、底部操作可达
 *   AML-3 管理端核心页面在三种宽度下均无页面级横向溢出
 */
import { test, expect } from '@playwright/test'

const WIDTHS = [320, 360, 390]

async function loginAdmin (page) {
  await page.goto('/admin/login')
  await page.waitForLoadState('domcontentloaded')
  await page.getByPlaceholder(/用户名|账号|username/i).fill('e2e_admin')
  await page.getByPlaceholder(/密码|password/i).fill('E2eAdmin#2026')
  await page.getByRole('button', { name: /登录|登 录|立即登录/ }).click()
  await page.waitForURL(/\/dashboard/, { timeout: 30_000 })
}

async function expectNoPageOverflow (page, label) {
  const m = await page.evaluate(() => ({
    visible: Math.round(window.visualViewport?.width || window.innerWidth),
    scroll: document.documentElement.scrollWidth
  }))
  expect(m.scroll, `${label} 页面级横向溢出：${m.scroll} > ${m.visible}`).toBeLessThanOrEqual(m.visible + 1)
}

test.describe('管理后台移动端布局', () => {
  test.beforeEach(async ({ page }) => {
    await loginAdmin(page)
  })

  test('AML-1 订单 KPI 在 320/360/390px 不截数字、不逐字竖排', async ({ page }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 780 })
      await page.goto('/admin/orders')
      const grid = page.locator('.order-stats-grid')
      await expect(grid).toBeVisible({ timeout: 15_000 })

      const layout = await grid.evaluate(el => {
        const style = getComputedStyle(el)
        return { display: style.display, columns: style.gridTemplateColumns.split(' ').length }
      })
      expect(layout.display, `${width}px KPI 应使用 grid`).toBe('grid')
      expect(layout.columns, `${width}px KPI 应为两列`).toBe(2)

      const cards = await grid.locator('.stats-card').evaluateAll(els => els.map(el => {
        const value = el.querySelector('.stats-value')
        const label = el.querySelector('.stats-label')
        const icon = el.querySelector('.stats-icon')
        return {
          valueText: value?.textContent?.trim() || '',
          valueOverflow: value ? value.scrollWidth - value.clientWidth : 0,
          valueWhiteSpace: value ? getComputedStyle(value).whiteSpace : '',
          labelWidth: label?.getBoundingClientRect().width || 0,
          labelHeight: label?.getBoundingClientRect().height || 0,
          iconPosition: icon ? getComputedStyle(icon).position : ''
        }
      }))
      expect(cards.length).toBe(4)
      for (const card of cards) {
        expect(card.valueText, `${width}px 金额/数字必须完整`).not.toMatch(/…|\.\.\.$/)
        expect(card.valueOverflow, `${width}px 数字被裁切：${card.valueText}`).toBeLessThanOrEqual(1)
        expect(card.valueWhiteSpace).toBe('normal')
        expect(card.labelWidth, `${width}px 标签被挤成窄列`).toBeGreaterThan(30)
        expect(card.labelHeight, `${width}px 标签疑似逐字竖排`).toBeLessThan(70)
        expect(card.iconPosition, `${width}px 图标不应绝对定位压字`).toBe('static')
      }
      await expectNoPageOverflow(page, `订单 KPI ${width}px`)
    }
  })

  test('AML-2 详情弹窗在 320/360/390px 可读且可操作', async ({ page }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 780 })
      await page.goto('/admin/orders')
      const row = page.locator('.order-table .el-table__row').filter({ hasText: 'E2E-FULFILL-' }).first()
      await expect(row).toBeVisible({ timeout: 15_000 })
      const orderNo = (await row.locator('.order-no').innerText()).trim()
      await row.getByRole('button', { name: '操作', exact: true }).click()
      await page.getByRole('menuitem', { name: '查看详情', exact: true }).click()

      const dialog = page.locator('.order-detail-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('.order-detail-container')).toContainText(orderNo)

      const labels = await dialog.locator('.el-descriptions__label').evaluateAll(els => els.map(el => ({
        width: el.getBoundingClientRect().width,
        height: el.getBoundingClientRect().height
      })))
      expect(labels.length).toBeGreaterThan(0)
      for (const label of labels) {
        expect(label.width, `${width}px 描述 label 被挤成窄列`).toBeGreaterThan(30)
        expect(label.height, `${width}px 描述 label 疑似逐字竖排`).toBeLessThan(70)
      }

      const timeline = dialog.locator('.order-timeline-scroll')
      await expect(timeline).toBeVisible()
      expect(await timeline.evaluate(el => getComputedStyle(el).overflowX)).toBe('auto')

      await dialog.locator('.el-dialog__footer .el-select').click()
      await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').first().click()

      const save = dialog.locator('.el-dialog__footer .el-button')
      await expect(save).toBeVisible()
      await expect(save).toBeEnabled()
      const rect = await save.boundingBox()
      expect(rect.height, `${width}px 保存按钮热区不足`).toBeGreaterThanOrEqual(36)
      expect(rect.x, `${width}px 保存按钮左边界越界`).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.width, `${width}px 保存按钮右边界越界`).toBeLessThanOrEqual(width + 1)
      await expectNoPageOverflow(page, `订单详情 ${width}px`)

      await save.press('Escape')
      await expect(dialog).toBeHidden()
    }
  })

  test('AML-3 管理端核心页面在 320/360/390px 无页面级横向溢出', async ({ page }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 780 })
      for (const path of ['/admin/dashboard', '/admin/products', '/admin/orders', '/admin/users', '/admin/partners']) {
        await page.goto(path)
        await page.waitForLoadState('domcontentloaded')
        await page.waitForTimeout(400)
        await expectNoPageOverflow(page, `${path} ${width}px`)
      }
    }
  })
})
