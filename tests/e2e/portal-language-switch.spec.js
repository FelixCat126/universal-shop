/**
 * 门户/合作方的语言切换（第 78 轮）
 * =======================================
 *
 * ## 生产上真实发生过的事（2026-12-03 实测）
 *
 * 在生产站点上切一次语言，**localStorage 里写进去的是 `'[object Event]'`**：
 *
 *   模板写的是 `@change="changeLanguage"`，
 *   而原生 `<select>` 的 change 事件传给回调的是 **Event 对象**，不是选中的值。
 *
 * 后果：从那以后**每次打开站点语言都废掉**（回退中文），
 * 页面上却没有任何提示 —— 用户只会觉得"这站不支持泰语"。
 *
 * 同一轮还查出了第二件事：**首屏混语**。
 * 门户是三端里唯一**没有在 mount 之前预载语言包**的
 * （partner / admin 早就是「先 ensureLocale 再 mount」）：
 *   · `createI18n` 的初始 locale 已经是 'th-TH'，可 th-TH 的包还在下载
 *     → 首帧回退成中文
 *   · 包到位后 `locale.value = savedLanguage` 是**同值赋值** → 响应式不触发
 *     → 部分文案停在中文
 *   → 首屏出现「หน้าแรก（泰文）+ 登录/注册/用户协议（中文）」
 *
 * ## 用例
 *
 *   LG-1 切到泰文 → localStorage 存的是**合法语言码**（不是 Event 对象）
 *   LG-2 带泰文语言码打开 → 首屏**全是泰文**，没有中文残留
 *   LG-3 语言码是脏值 → 页面正常打开，语言回退默认，并**自动纠正**脏值
 *   LG-4 切到英文 → 刷新后仍然是英文
 *   LG-P1 合作方登录页切到泰文 → localStorage 存的是**新**语言码（不是旧值）
 *   LG-P2 合作方带泰文语言码打开 → 首屏**全是泰文**
 */
import { test, expect } from '@playwright/test'

/** 中日韩统一表意文字 —— 界面上出现它就说明"该说目标语言的地方说了中文" */
const CJK = /[㐀-鿿豈-﫿]/

/**
 * 取"页面框架"文案（顶栏 + 页脚）—— 商品名是英文，不参与判定。
 *
 * ⚠️ 要**排除 `<select>`**：语言下拉的选项里有一个叫「中文」的选项
 *（泰语界面里它也该写作「中文」——那是语言名本身，不是没翻译）。
 * 把它算进去会永远红，护栏就成了摆设。
 */
async function chromeText (page) {
  return page.evaluate(() => {
    const parts = []
    for (const sel of ['header', 'footer']) {
      const el = document.querySelector(sel)
      if (!el) continue
      const clone = el.cloneNode(true)
      clone.querySelectorAll('select').forEach((s) => s.remove())
      parts.push(clone.innerText || clone.textContent || '')
    }
    return parts.join('\n')
  })
}

/** 可见的语言下拉（桌面在顶栏、移动端在页脚，两处各有一个） */
function languageSelect (page) {
  return page.locator('[data-testid="language-select"]:visible').first()
}

test.describe('门户语言切换', () => {
  test('LG-1 切到泰文 → 存进 localStorage 的是合法语言码', async ({ page }) => {
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')

    const sel = languageSelect(page)
    await expect(sel, '门户应有一个可见的语言下拉').toBeVisible({ timeout: 20_000 })
    await sel.selectOption('th-TH')

    // 关键断言：存的是 'th-TH'，**不是 '[object Event]'**
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('language')), { timeout: 10_000 })
      .toBe('th-TH')

    const stored = await page.evaluate(() => localStorage.getItem('language'))
    expect(stored, 'localStorage 里的语言码不能是 Event 对象').not.toContain('Event')
  })

  test('LG-2 带泰文语言码打开 → 首屏全是泰文，没有中文残留', async ({ page }) => {
    // 在应用启动**之前**就写好语言码（addInitScript 每次导航前执行）
    await page.addInitScript(() => {
      try { localStorage.setItem('language', 'th-TH') } catch (e) { /* ignore */ }
    })
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')

    // 等语言包到位后 locale 生效
    await expect
      .poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 20_000 })
      .toBe('th-TH')

    const text = await chromeText(page)
    expect(text, '首屏框架里混进了中文（这就是"一半泰文一半中文"）').not.toMatch(CJK)
  })

  test('LG-3 语言码是脏值 → 页面正常打开并自动纠正', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('language', '[object Event]') } catch (e) { /* ignore */ }
    })
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')

    // 脏值不能让整站语言废掉：回退到默认中文即可
    await expect
      .poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 20_000 })
      .toBe('zh-CN')

    // 而且应该**顺手把脏值改回来**，不让它继续留着
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('language')), { timeout: 10_000 })
      .toBe('zh-CN')
  })

  test('LG-4 切到英文 → 刷新后仍然是英文', async ({ page }) => {
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')

    const sel = languageSelect(page)
    await expect(sel).toBeVisible({ timeout: 20_000 })
    await sel.selectOption('en-US')
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('language')), { timeout: 10_000 })
      .toBe('en-US')

    await page.reload()
    await page.waitForLoadState('domcontentloaded')
    await expect
      .poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 20_000 })
      .toBe('en-US')

    const text = await chromeText(page)
    expect(text, '刷新后英文界面里混进了中文').not.toMatch(CJK)
  })

  /**
   * LG-5：**会话中**切换语言，界面必须**立刻**变成目标语言。
   *
   * 这条是第 78 轮补上的 —— 前四条只查了 localStorage 与刷新后的状态，
   * 漏掉了"当场切完是什么样子"。
   *
   * 真凶（实测）：`src/utils/currencyI18n.js` 会给**每个**支持的语言都
   * `mergeLocaleMessage` 一次（为了让金额符号跟着结算币种走），
   * 于是 vue-i18n 的 messages 里出现了一个**只含 common.currency** 的 'en-US' 条目
   * → `ensureLocale` 误判"英文包已加载" → 真正的英文包**永不下载**
   * → 界面回退成中文，而 `<html lang>` 已经是 en-US。
   */
  test('LG-5 会话中切到英文 → 界面立刻变英文（不是中文）', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('language', 'th-TH') } catch (e) { /* ignore */ }
    })
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')
    await expect
      .poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 20_000 })
      .toBe('th-TH')

    const sel = languageSelect(page)
    await expect(sel).toBeVisible({ timeout: 20_000 })
    await sel.selectOption('en-US')

    // 等界面真的切过去（语言包是动态下载的）
    await expect
      .poll(async () => {
        const t = await chromeText(page)
        return t.includes('Login') && !CJK.test(t)
      }, { timeout: 20_000 })
      .toBe(true)

    const text = await chromeText(page)
    expect(text, '会话中切语言后界面没有变（多半是语言包没真下载）').not.toMatch(CJK)
  })
})

test.describe('合作方语言切换', () => {
  test('LG-P1 登录页切到泰文 → 存进 localStorage 的是新语言码', async ({ page }) => {
    await page.goto('/partner/login')
    await page.waitForLoadState('domcontentloaded')

    const sel = page.locator('[data-testid="partner-language-select"]:visible').first()
    await expect(sel, '合作方登录页应有一个可见的语言下拉').toBeVisible({ timeout: 20_000 })
    await sel.selectOption('th-TH')

    // 以前这里存的是**旧**语言码（locale 是异步切过去的，change 时还没切）
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('partner-locale')), { timeout: 10_000 })
      .toBe('th-TH')
  })

  test('LG-P2 带泰文语言码打开登录页 → 首屏是泰文', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('partner-locale', 'th-TH') } catch (e) { /* ignore */ }
    })
    await page.goto('/partner/login')
    await page.waitForLoadState('domcontentloaded')

    await expect
      .poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 20_000 })
      .toBe('th-TH')

    const text = await page.evaluate(() => {
      const clone = document.body.cloneNode(true)
      clone.querySelectorAll('select').forEach((s) => s.remove())
      return clone.innerText || clone.textContent || ''
    })
    expect(text, '合作方登录页混进了中文').not.toMatch(CJK)
  })
})

/**
 * 管理端：语言切换（第 78 轮）
 *
 * 管理端这个 bug 比门户更严重：
 * `admin/main.js` 里 `fetchAndApplyCurrencyUnit` **先跑**
 * （它给 zh-CN / en-US / th-TH 三个语言都 merge 了货币文案）
 * → 紧接着的 `ensureLocale` 全部误判"已加载"
 * → **泰文/英文语言包从来没被真正下载过**
 * → 泰国运营切到泰文，看到的还是中文（第 54 轮那个注释说泰语"完全不可达"，其实打开之后也是空的）。
 */
test.describe('管理端语言切换', () => {
  const ADMIN_USER = 'e2e_admin'
  const ADMIN_PASS = 'E2eAdmin#2026'

  test('LG-A1 管理端切到泰文 → 侧边栏变泰文（不是中文）', async ({ page }) => {
    await page.goto('/admin/login')
    await page.getByPlaceholder('请输入管理员用户名').fill(ADMIN_USER)
    await page.getByPlaceholder('请输入密码').fill(ADMIN_PASS)
    await page.getByRole('button', { name: '立即登录' }).click()
    await expect(page).not.toHaveURL(/\/admin\/login/, { timeout: 30_000 })

    await page.goto('/admin/users')
    await expect(page.locator('.sidebar-menu')).toBeVisible({ timeout: 20_000 })

    // 切之前：侧边栏是中文
    const before = await page.locator('.sidebar-menu').innerText()
    expect(before, '管理端默认应该是中文界面').toMatch(CJK)

    // 打开语言下拉，选「ไทย」（选项里的文字是硬编码的泰文）
    await page.locator('.language-selector .el-select').click()
    await page.getByText('ไทย', { exact: true }).first().click()

    await expect
      .poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 20_000 })
      .toBe('th-TH')

    // 侧边栏应该整段变成泰文
    await expect
      .poll(async () => {
        const t = await page.locator('.sidebar-menu').innerText()
        return !CJK.test(t) && /[฀-๿]/.test(t)
      }, { timeout: 20_000 })
      .toBe(true)

    const after = await page.locator('.sidebar-menu').innerText()
    expect(after, '管理端切到泰文后侧边栏还是中文 —— 泰文语言包没真正下载').not.toMatch(CJK)
  })
})
