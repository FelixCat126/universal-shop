/**
 * 管理端「查看详情」必须是**只读**的（第 82 轮修的旧 bug）
 * ======================================================
 *
 * ## 这个 bug 是什么
 *
 * \`Products.vue\` 里 \`viewOnly\`（\`ref(false)\`，点「查看详情」时置 true）
 * **从来没从 setup() 返回** → 模板里恒为 undefined（假）。后果：
 *
 *   · 弹窗标题永远不是「查看详情」
 *   · \`:disabled="viewOnly"\` 恒为 false → 表单**可编辑**（只读失效）
 *   · \`v-if="viewOnly"\` 恒为 false → 底部仍然是「取消 + 保存」
 *
 * 也就是：运营点「查看详情」，看到的是一个**可编辑、可保存**的弹窗 —— 有误改商品的风险。
 * 从第 46 轮引入起一直是坏的，页面不报错、不白屏，所以没人发现。
 *
 * ## 用例
 *
 *   VM-1 点「查看详情」→ 标题是「查看详情」、表单被禁用、底部只有「关闭」
 */
import { test, expect } from '@playwright/test'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

async function loginAdmin (page) {
  const res = await page.request.post('/api/admin/login', { data: ADMIN_USER })
  expect(res.status(), '管理员登录失败').toBe(200)
  const token = (await res.json()).data.token
  await page.addInitScript((t) => {
    localStorage.setItem('admin_token', t)
    localStorage.setItem('admin_info', JSON.stringify({ id: 1, username: 'admin', role: 'super_admin' }))
  }, token)
}

test.describe('管理端「查看详情」只读', () => {
  test('VM-1 点「查看详情」→ 标题是查看详情、表单禁用、底部只有「关闭」', async ({ page }) => {
    await loginAdmin(page)
    await page.goto('/admin/products')

    const rows = page.locator('.el-table__body-wrapper .el-table__row')
    await expect(rows.first(), '列表应至少有一行').toBeVisible({ timeout: 20_000 })

    // 打开第一行「操作」下拉 → 点「查看详情」
    await rows.first().locator('.el-dropdown button').first().click()

    /**
     * 每行的下拉菜单**都**渲染在 DOM 里（只是隐藏）→ 必须收窄到"可见的那个"，
     * 否则 strict mode 会因为命中 6 个「查看详情」而失败。
     */
    const viewItem = page.locator('.el-dropdown-menu__item:visible').filter({ hasText: '查看详情' })
    await expect(viewItem, '下拉里应有「查看详情」（且只有打开的那一个可见）').toBeVisible({ timeout: 10_000 })
    await viewItem.click()

    const dialog = page.locator('.el-dialog:visible').first()

    // 标题
    await expect(dialog.locator('.el-dialog__title'), '弹窗标题应是「查看详情」（坏的时候显示的是「编辑 商品名称」）')
      .toContainText('查看详情', { timeout: 10_000 })

    // 表单被禁用（坏的时候可编辑）
    await expect(dialog.locator('input').first(), '只读弹窗里的输入框必须被禁用').toBeDisabled()

    // 底部只有「关闭」（坏的时候是「取消 + 保存」→ 有误提交入口）
    const footerButtons = dialog.locator('.dialog-footer button')
    await expect(footerButtons, '只读弹窗底部只应有 1 个按钮').toHaveCount(1)
    await expect(footerButtons.first(), '那个按钮应是「关闭」').toContainText('关闭')
  })
})
