/**
 * 门户 Cookie 横幅：不能吃掉首屏（第 75 轮）
 * =================================================
 *
 * ## 问题
 *
 * 手机上首次打开商城，横幅是"标题+正文+链接"一块、按钮再单独一行 →
 * 横幅占掉约 1/3 屏，**商品列表被压在下面** ——
 * 首次访客第一眼看到的是"声明"，不是货。
 *
 * ## 现在的口径
 *
 *   · 标题与按钮**同一行**，正文另起一行（省一整行 ≈ 48px）
 *   · 横幅高度 ≤ **视口的 22%**
 *   · 横幅出现时，**第一张商品卡必须仍然可见**（不被完全挡住）
 *
 * ## 用例
 *
 *   CB-1 手机上横幅高度 ≤ 22% 视口
 *   CB-2 横幅出现时第一张商品卡仍可见
 *   CB-3 「我知道了」按钮 ≥ 44px（可点）
 *   CB-4 点了之后横幅消失，且**不再出现**（同意状态已记）
 */
import { test, expect, devices } from '@playwright/test'

// 设备配置必须放在**顶层**（放进 describe 会强制新 worker，Playwright 直接报错）
test.use({ ...devices['Pixel 5'] })

test.describe('门户 Cookie 横幅', () => {
  const banner = (page) => page.locator('[role="region"][aria-label]').first()

  test('CB-1/CB-2/CB-3 横幅不吃掉首屏', async ({ page }) => {
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(1500)

    const b = banner(page)
    await expect(b, '首次访问应显示 Cookie 横幅').toBeVisible({ timeout: 10_000 })

    const ratio = await b.evaluate((el) => el.getBoundingClientRect().height / window.innerHeight)
    expect(ratio, `Cookie 横幅占了视口 ${(ratio * 100).toFixed(1)}%（上限 22%）—— 首屏商品被挡住了`).toBeLessThanOrEqual(0.22)

    // 第一张商品卡仍然可见（不被横幅完全遮住）
    const visible = await page.evaluate(() => {
      const card = document.querySelector('a[href*="/portal/products/"]')
      const b = document.querySelector('[role="region"][aria-label]')
      if (!card || !b) return false
      return card.getBoundingClientRect().bottom > b.getBoundingClientRect().top
    })
    expect(visible, '横幅出现时，第一张商品卡仍应看得见').toBe(true)

    // 按钮够大（可点）
    const btn = b.getByRole('button').first()
    const h = await btn.evaluate((el) => el.getBoundingClientRect().height)
    expect(h, `「我知道了」按钮只有 ${Math.round(h)}px（需 ≥44px）`).toBeGreaterThanOrEqual(44)
  })

  test('CB-4 点了之后横幅消失，且不再出现', async ({ page }) => {
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(1200)

    const b = banner(page)
    await expect(b).toBeVisible({ timeout: 10_000 })
    await b.getByRole('button').first().click()
    await page.waitForTimeout(500)
    await expect(b, '点过之后横幅应消失').toHaveCount(0)

    // 刷新后也不该再出现
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(1200)
    await expect(banner(page), '同意状态应已记住，刷新后不再弹').toHaveCount(0)
  })
})
