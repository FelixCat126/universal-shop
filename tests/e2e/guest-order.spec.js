import { test, expect } from '@playwright/test'
import { Client } from 'pg'
import { acceptConsent } from './helpers/consent.js'

/**
 * 幂等去重的**数据库层兜底**：生产库有部分唯一索引
 * `uniq_orders_user_client_key ON orders (user_id, client_order_key) WHERE client_order_key IS NOT NULL`
 * （由 schemaEnsures 启动链创建 —— 模型故意不声明，避免与手工 DDL 重名双建）。
 *
 * 测试库由 sequelize.sync 建表 → **不含这个索引** ——
 * 于是「同键重复提交」在测试里不会撞 23505、不会走去重分支，
 * 与生产的真实语义分叉（第 107 轮实测：重试建出两份订单）。
 *
 * 本 spec 依赖这个兜底（它测的就是「失败重试只建一单」），
 * 所以 beforeAll 按生产的定义在测试库补建，afterAll 清掉还原环境。
 */
async function withTestDb (fn) {
  const client = new Client({
    connectionString:
      process.env.DATABASE_URL_TEST || 'postgres://shop:shop@127.0.0.1:5432/shop_test'
  })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

test.beforeAll(async () => {
  await withTestDb((c) =>
    c.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_orders_user_client_key_test
        ON orders (user_id, client_order_key)
        WHERE client_order_key IS NOT NULL
    `)
  )
})

test.afterAll(async () => {
  await withTestDb((c) =>
    c.query('DROP INDEX IF EXISTS uniq_orders_user_client_key_test')
  )
})

test.beforeEach(async ({ page }) => {
  if (process.env.E2E_DEBUG) {
    page.on('console', (msg) => console.log('[browser]', msg.type(), msg.text()))
    page.on('response', (res) => {
      if (res.url().includes('/api/orders')) console.log('[orders-response]', res.status(), res.url())
    })
  }
})

function uniqueThaiPhone () {
  return `8${String(Date.now()).slice(-8)}`
}

async function openCheckout (page) {
  await page.goto('/portal/')
  await expect(page.getByText('E2E 测试商品').first()).toBeVisible()
  await page.getByText('E2E 测试商品').first().click()
  await expect(page).toHaveURL(/\/products\/\d+/)
  // 用 data-testid 精确定位**主商品**的按钮：
  // 详情页底部还有「相关推荐」，每个推荐也带一个同名按钮 → 按名字找会命中多个
  await page.getByTestId('product-buy-now').filter({ visible: true }).click()
  await expect(page).toHaveURL(/\/checkout/)
}

async function fillGuestForm (page, phone) {
  await page.getByPlaceholder('请输入联系人姓名').fill('E2E 用户')
  await page.getByPlaceholder('请输入手机号').fill(phone)

  const province = page.locator('.thailand-address-selector select').nth(0)
  const district = page.locator('.thailand-address-selector select').nth(1)
  const subDistrict = page.locator('.thailand-address-selector select').nth(2)

  await expect(province.locator('option').nth(1)).toBeAttached()
  await province.selectOption({ label: 'Bangkok' })
  await expect(district.locator('option').nth(1)).toBeAttached()
  await district.selectOption({ label: 'Pathum Wan' })
  await expect(subDistrict.locator('option').nth(1)).toBeAttached()
  await subDistrict.selectOption({ label: 'Pathum Wan-1' })

  await page.getByPlaceholder(/请输入详细地址/).fill('E2E Test Road 123')
}

async function submitAndExpectProfile (page) {
  // 第 54 轮：结算页新增「条款 + 年龄」确认（服务端强制；游客也必须勾）
  await acceptConsent(page)
  await page.getByRole('button', { name: '提交订单' }).click()
  await page.waitForURL(/\/profile\?tab=orders/, { timeout: 30_000 })
  await expect(page.getByText('个人中心').first()).toBeVisible()
}

test.describe('游客下单真实浏览器 E2E', () => {
  test('移动端/桌面端：游客浏览 → 立即购买 → 填地址 → COD 下单 → 订单中心', async ({ page }) => {
    await openCheckout(page)
    await fillGuestForm(page, uniqueThaiPhone())
    await submitAndExpectProfile(page)

    const token = await page.evaluate(() => localStorage.getItem('token'))
    expect(token).toBeTruthy()
    const response = await page.request.get('http://127.0.0.1:3000/api/orders', {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(response.ok()).toBeTruthy()
    const body = await response.json()
    expect(body.data.orders.length).toBe(1)
    expect(body.data.orders[0].status).toBe('shipping')
  })

  test('首次提交网络失败 → 重试成功，幂等键保证只创建一单', async ({ page, request }) => {
    const phone = uniqueThaiPhone()
    // 模拟「首次提交网络失败」。
    //
    // ⚠️ addInitScript 必须在**任何导航之前**注册（它只对之后的导航生效）
    //    —— 第一版放在 openCheckout 之后注册，提交时补丁根本没装上，
    //    首次提交直接成功，两个浏览器上都假红（第 107 轮实测）。
    //
    // 第 107 轮还改掉了 page.route(...abort)：Playwright 在 WebKit 里的网络拦截
    // 走本地代理实现，而 WebKit 对 localhost/127.0.0.1 的请求绕过代理
    // （已知局限）→ 拦截根本不生效。
    //
    // 改成浏览器无关的模拟：给 XMLHttpRequest 打补丁，把第一次
    // POST /api/orders 真发出去后立刻 abort —— XHR 以 readyState=4 /
    // status=0 结束，对 axios 等价于一次真实的网络错误（axios 进 catch
    // 分支）；第二次起正常发送。幂等键在请求体里、由客户端持有，
    // abort 不影响它。
    await page.addInitScript(() => {
      window.__orderAttempts = 0
      const origOpen = XMLHttpRequest.prototype.open
      const origSend = XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        this.__benchMethod = method
        this.__benchUrl = url
        return origOpen.call(this, method, url, ...rest)
      }
      XMLHttpRequest.prototype.send = function (...args) {
        const isOrderPost =
          String(this.__benchMethod).toUpperCase() === 'POST' &&
          // ⚠️ 必须 endsWith：/api/orders/quote（下单前询价）也包含这个子串。
          //    用 includes 会把询价当成「第 1 次下单」abort 掉（询价静默失败），
          //    真正的下单请求反而成了第 2 次 → 直接成功 → 失败 toast 永不出现
          //    （第 107 轮在 WebKit 上实测，attempts=2 与 URL=profile 是铁证）。
          String(this.__benchUrl).endsWith('/api/orders')
        if (isOrderPost) {
          window.__orderAttempts += 1
          if (window.__orderAttempts === 1) {
            // 真发出请求后**异步** abort → XHR 以 readyState=4 / status=0 结束，
            // 对 axios 等价于一次真实的网络错误（与 route.abort 同语义）。
            // 两个引擎细节（都实测过）：
            //   · 不能在 send 里重复 open() —— WebKit 会弄坏所有请求
            //   · 不能同步 abort() —— WebKit 内部 fetch 尚未起航，abort 是空操作，
            //     请求反而成功；setTimeout(0) 保证此时请求已在途
            origSend.apply(this, args)
            setTimeout(() => {
              try { this.abort() } catch (e) { /* 已结束则忽略 */ }
            }, 0)
            return
          }
        }
        return origSend.apply(this, args)
      }
    })

    await openCheckout(page)
    await fillGuestForm(page, phone)

    // 第 54 轮：同样要先勾确认（否则请求会被 400 挡掉，测不到重试逻辑）
    await acceptConsent(page)
    const submit = page.getByRole('button', { name: '提交订单' })
    await submit.click()
    await expect(page.getByText(/订单提交失败/).first()).toBeVisible()
    await submit.click()
    await page.waitForTimeout(2500)
    const attempts = await page.evaluate(() => window.__orderAttempts)
    expect(attempts, '客户端应恰好发出两次请求（首败 + 重试）').toBe(2)

    /**
     * 幂等不变量：**订单必须只存在一份**（重试命中服务端去重，绝不重复建单）。
     *
     * 落点有两种**都被后端契约允许**（第 107 轮确认，orderController.js
     * buildCreateOrderResponseData 的安全注释）：
     *   · /profile?tab=orders —— 首次请求**未到达服务端**（如发前网络断）→
     *     重试是全新建号 → 发 token → 登录态（Chromium 拦截路径）
     *   · /login —— 首次请求**已到达服务端**（响应丢失）→ 服务端已建号建单，
     *     重试命中去重 → **复用既有账号时绝不发 token**（防"只知手机号的
     *     陌生人接管账号"，后端安全注释明文）→ 跳 profile 被守卫弹到 login
     *     （WebKit 的 send 后 abort 模拟的就是这条路）
     * 两种落点都证明幂等：订单只此一份。
     */
    await expect(page).toHaveURL(
      /\/(profile\?tab=orders|login)/,
      { timeout: 30_000 }
    )

    // 经管理端按唯一手机号核对：这个访客的订单恰好一份
    const admin = await request.post('/api/admin/login', {
      data: { username: 'e2e_admin', password: 'E2eAdmin#2026' }
    })
    const adminToken = (await admin.json()).data.token
    const list = await request.get(`/api/admin/orders?keyword=${phone}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })
    expect(list.status()).toBe(200)
    const listBody = await list.json()
    const orders = listBody.data?.orders || listBody.data?.list || []
    expect(
      orders.length,
      '网络失败后重试，幂等键必须保证这个手机号的订单只有一份'
    ).toBe(1)
  })
})
