/**
 * 一次性改密链接：端到端（第 77 轮）
 * ======================================
 *
 * 走**真实浏览器**的完整闭环：
 *
 *   管理端「生成改密链接」→ 复制链接 → 门户打开链接 → 客户自己设新密码
 *   → 用新密码登录成功 → 旧密码登录失败
 *
 * 这条链路存在的理由：客户自助重置依赖短信通道，线上没配 → 客户永远回不来。
 * 运营唯一能做的就是"重置出临时密码、线下告知"—— 但传达密码会被转发/截图。
 * 链接里只有随机令牌，用户自己设密码。
 *
 * ## 用例
 *
 *   RS-1 管理端生成链接 → 门户打开 → 设新密码 → 新密码能登录、旧密码不能
 *   RS-2 链接用过就失效（再打开显示"已使用过"）
 */
import { test, expect } from '@playwright/test'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

/**
 * 取响应的 JSON。
 *
 * ⚠️ 不能用 `response.body()`：在这个上下文里它返回**空对象**（实测），
 * `text()` 才拿得到内容 —— 所以统一走 text() + JSON.parse。
 */
async function jsonOf (res) {
  const t = await res.text()
  try { return JSON.parse(t) } catch { return {} }
}

async function loginAdmin (page) {
  const res = await page.request.post('/api/admin/login', { data: ADMIN_USER })
  expect(res.status(), '管理员登录失败').toBe(200)
  const token = (await res.json()).data.token
  await page.addInitScript((t) => {
    localStorage.setItem('admin_token', t)
    localStorage.setItem('admin_info', JSON.stringify({ id: 1, username: 'admin', role: 'super_admin' }))
  }, token)
  return token
}

/** 在管理端用户列表里找一个可操作的账号（取第一个） */
async function firstUserId (page) {
  const res = await page.request.get('/api/admin/users?page=1&pageSize=1', {
    headers: { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('admin_token'))}` }
  })
  expect(res.status()).toBe(200)
  const rows = res.body().data?.users || res.body().data?.list || []
  expect(rows.length, '管理端应有用户').toBeGreaterThan(0)
  return rows[0].id
}

test.describe('一次性改密链接', () => {
  test.setTimeout(120_000)

  test('RS-1 生成链接 → 门户自己设密码 → 新密码能登录', async ({ page, request }) => {
    const adminToken = await loginAdmin(page)

    // 1) 造一个待改密的账号（公开注册接口：失败次数超阈值前不需要验证码）
    const suffix = Date.now().toString().slice(-8)
    const created = await request.post('/api/users/register', {
      data: {
        nickname: 'RS 测试账号',
        country_code: '+66',
        // 泰国手机号：9-10 位、以 6/8/9 开头（joi + 控制器双重校验）
        phone: `6${suffix}`,
        password: 'OldPass123',
        terms_accepted: true,
        age_confirmed: true
      }
    })
    const createdJson = await jsonOf(created)
    expect(created.status(), `造账号失败：${JSON.stringify(createdJson).slice(0, 160)}`).toBe(201)
    const username = createdJson.data?.user?.username || createdJson.data?.username
    const phone = createdJson.data?.user?.phone || createdJson.data?.phone
    expect(username, '注册应返回用户名').toBeTruthy()
    expect(phone, '注册应返回手机号').toBeTruthy()
    const userId = createdJson.data?.user?.id || createdJson.data?.id

    try {
      // 2) 管理端生成改密链接
      const linkRes = await request.post(`/api/admin/users/${userId}/password-reset-link`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      })
      expect(linkRes.status(), '生成改密链接失败').toBe(200)
      const url = (await jsonOf(linkRes)).data.url
      expect(url, '应返回链接').toContain('/portal/reset-password?token=')

      // 3) 客户在门户打开链接
      const path = new URL(url).pathname + new URL(url).search
      await page.goto(path, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(1200)

      await expect(page.getByRole('heading', { name: /设置新密码|Set a new password|ตั้งรหัสผ่านใหม่/i })).toBeVisible({ timeout: 15_000 })

      // 4) 两次输入不一致 → 提示（不提交）
      await page.locator('#new-password').fill('NewPass456')
      await page.locator('#confirm-password').fill('Different789')
      await page.getByRole('button', { name: /保存新密码|Save new password|บันทึกรหัสผ่านใหม่/i }).click()
      await page.waitForTimeout(600)
      await expect(page.locator('form')).toContainText(/不一致|do not match|ไม่ตรงกัน/i)

      // 5) 输对 → 成功 → 跳登录页
      await page.locator('#confirm-password').fill('NewPass456')
      await page.getByRole('button', { name: /保存新密码|Save new password|บันทึกรหัสผ่านใหม่/i }).click()
      await page.waitForURL(/\/portal\/login/, { timeout: 20_000 })

      // 6) 新密码能登录
      // 登录只认 email 或 country_code + phone（不认 username）
      const loginOk = await request.post('/api/users/login', {
        data: { country_code: '+66', phone, password: 'NewPass456' }
      })
      expect(loginOk.status(), '新密码应能登录').toBe(200)

      // 7) 旧密码不能登录
      const loginOld = await request.post('/api/users/login', {
        data: { country_code: '+66', phone, password: 'OldPass123' }
      })
      expect(loginOld.status(), '旧密码应失效').not.toBe(200)
    } finally {
      await request.delete(`/api/admin/users/${userId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      }).catch(() => {})
    }
  })

  test('RS-2 链接用过就失效', async ({ page, request }) => {
    const adminToken = await loginAdmin(page)
    const suffix = Date.now().toString().slice(-8)
    const created = await request.post('/api/users/register', {
      data: {
        nickname: 'RS2 测试账号',
        country_code: '+66',
        phone: `8${suffix}`,
        password: 'OldPass123',
        terms_accepted: true,
        age_confirmed: true
      }
    })
    const createdJson = await jsonOf(created)
    expect(created.status(), `造账号失败：${JSON.stringify(createdJson).slice(0, 160)}`).toBe(201)
    const userId = createdJson.data?.user?.id || createdJson.data?.id

    try {
      const linkRes = await request.post(`/api/admin/users/${userId}/password-reset-link`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      })
      const url = (await jsonOf(linkRes)).data.url
      const token = new URL(url).searchParams.get('token')

      await request.post('/api/users/password-reset-link', { data: { token, password: 'NewPass456' } })

      // 再打开同一个链接 → 应显示"已使用过/无效"
      await page.goto(new URL(url).pathname + new URL(url).search, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(1200)
      await expect(page.locator('body')).toContainText(/无效|过期|已使用|invalid|expired|used/i)
    } finally {
      await request.delete(`/api/admin/users/${userId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      }).catch(() => {})
    }
  })
})
