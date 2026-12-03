/**
 * 复选框交互契约（第 74 轮）
 * ============================
 *
 * 用户要求（适用于**所有**复选框）：
 *   1. 点击复选框时**不得出现边框**（focus ring / outline）
 *   2. **只有复选框组件本身可点击**，不是整个内容区域
 *
 * 第 2 条原来被两处结构破坏：
 *   - 注册/结算页的同意勾选：整块内容（含**条款链接**）包在 <label> 里
 *     → 点任何文字都切换勾选，点「条款」链接会**顺手勾上同意框**（一次点击两个动作）
 *   - 登录页/筛选器：文字通过 label 关联 → 点文字切换勾选
 *
 * 修法：44px 热区**只包住勾选框本身**，文字移出 label（加 aria-label 补无障碍）。
 *
 * ## 用例
 *
 *   CK-1 结构：勾选框的 label 不含链接、只包住勾选框（宽 ≤ 60px）
 *   CK-2 行为：点文字**不**切换勾选；点勾选框本身切换
 *   CK-3 样式：点击后 computed box-shadow === 'none'（无 focus ring）
 *   CK-4 管理端 el-checkbox：点文字不切换、点框切换、无 box-shadow
 *   CK-5 **键盘导航时焦点必须可见**（第 74 轮自己踩的坑）
 */
import { test, expect } from '@playwright/test'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

test.describe('复选框交互契约', () => {
  test('CK-1/CK-2/CK-3 注册页：热区只包住勾选框 + 点文字不切换 + 无边框', async ({ page }) => {
    await page.goto('/portal/register')
    await page.waitForLoadState('domcontentloaded')

    // 注册页有 2 个同意勾选框（年龄 + 条款）
    const boxes = page.locator('input[type="checkbox"]')
    await expect(boxes.first()).toBeVisible({ timeout: 15_000 })
    const count = await boxes.count()
    expect(count).toBeGreaterThanOrEqual(2)

    for (let i = 0; i < count; i++) {
      const box = boxes.nth(i)

      // CK-1 结构：label 只包住勾选框（不含链接、宽度≈44px 热区）
      const structure = await box.evaluate((el) => {
        const lab = el.closest('label')
        if (!lab) return { ok: false, why: '没有 label 包裹（热区不达标）' }
        if (lab.querySelector('a')) return { ok: false, why: 'label 里含链接（点链接会切换勾选）' }
        const w = lab.getBoundingClientRect().width
        if (w > 60) return { ok: false, why: `label 宽 ${Math.round(w)}px（把文字区域也包进去了）` }
        return { ok: true, width: Math.round(w) }
      })
      expect(structure.ok, `第 ${i + 1} 个勾选框：${structure.why}`).toBe(true)

      // CK-2 行为：点击旁边的文字（label 之外的兄弟节点）不切换
      const before = await box.isChecked()
      await box.evaluate((el) => {
        const row = el.closest('label').parentElement
        const textEl = [...row.children].find((c) => c !== el.closest('label'))
        if (textEl) textEl.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await page.waitForTimeout(300)
      expect(await box.isChecked(), `第 ${i + 1} 个勾选框：点文字不应切换勾选`).toBe(before)

      // 点勾选框本身 → 切换
      await box.click()
      await page.waitForTimeout(200)
      expect(await box.isChecked(), `第 ${i + 1} 个勾选框：点勾选框本身应切换`).toBe(!before)

      // CK-3 样式：点击后无边框环
      const style = await box.evaluate((el) => {
        const cs = getComputedStyle(el)
        return { shadow: cs.boxShadow, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth }
      })
      expect(
        style.shadow === 'none' || style.shadow === '',
        `第 ${i + 1} 个勾选框：点击后不该有 box-shadow（focus ring）`
      ).toBe(true)
      expect(
        style.outlineStyle === 'none' || style.outlineWidth === '0px',
        `第 ${i + 1} 个勾选框：点击后不该有 outline`
      ).toBe(true)
    }
  })

  test('CK-5 键盘 Tab 导航时焦点必须可见（不能一刀切清 focus 环）', async ({ page }) => {
    await page.goto('/portal/register')
    await page.waitForLoadState('domcontentloaded')

    const box = page.locator('input[type="checkbox"]').first()
    await expect(box).toBeVisible({ timeout: 15_000 })

    // 用**键盘**到达（el.focus() 在无鼠标上下文时也会匹配 :focus-visible，
    // 测不出区别 → 后面再按 Tab/Shift+Tab 制造真实键盘上下文）
    await box.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await page.waitForTimeout(300)

    const focusState = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el.type !== 'checkbox') return { onCheckbox: false }
      const cs = getComputedStyle(el)
      return {
        onCheckbox: true,
        focusVisible: el.matches(':focus-visible'),
        boxShadow: cs.boxShadow,
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth
      }
    })

    expect(focusState.onCheckbox, '焦点应落在复选框上').toBe(true)
    expect(focusState.focusVisible, '键盘操作时应匹配 :focus-visible').toBe(true)

    const hasIndicator =
      (focusState.boxShadow && focusState.boxShadow !== 'none') ||
      (focusState.outlineStyle !== 'none' && focusState.outlineWidth !== '0px')
    expect(
      hasIndicator,
      `键盘导航到复选框时必须有焦点指示（box-shadow=${focusState.boxShadow} outline=${focusState.outlineStyle} ${focusState.outlineWidth}）—— ` +
      '不能为了"点击不出现边框"把键盘焦点也一起清掉'
    ).toBe(true)
  })

  test('CK-4 管理端 el-checkbox：文字区不可点、点框切换、无 box-shadow', async ({ page }) => {
    await page.goto('/admin/login')
    await page.waitForLoadState('domcontentloaded')

    const cb = page.locator('.el-checkbox').first()
    await expect(cb).toBeVisible({ timeout: 15_000 })
    const input = cb.locator('input.el-checkbox__original')

    // 文字区（el-checkbox__label）被全局 CSS 置为 pointer-events: none
    const pe = await cb.locator('.el-checkbox__label').evaluate((el) => getComputedStyle(el).pointerEvents)
    expect(pe, '文字区应不可响应指针（pointer-events: none）').toBe('none')

    // 真实指针点文字 → **必须被 hit-test 拒绝**（Playwright 的可点性检查会超时）
    let rejected = false
    try {
      await cb.locator('.el-checkbox__label').click({ timeout: 1500 })
    } catch {
      rejected = true
    }
    expect(rejected, '真实点击文字应被拒绝（说明文字区真的不可点）').toBe(true)
    expect(await input.isChecked(), '点文字不应切换勾选').toBe(false)

    // 点勾选框本体（el-checkbox__inner）→ 切换
    await cb.locator('.el-checkbox__inner').click()
    await page.waitForTimeout(300)
    expect(await input.isChecked(), '点勾选框本体应切换').toBe(true)

    // 无 box-shadow（is-focus 环已被全局覆盖杀掉）
    const shadow = await cb.locator('.el-checkbox__inner').evaluate((el) => getComputedStyle(el).boxShadow)
    expect(shadow === 'none' || shadow === '', '勾选框点击后不该有 box-shadow').toBe(true)
  })
})
