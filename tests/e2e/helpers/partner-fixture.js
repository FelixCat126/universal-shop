/**
 * 合作方 E2E 夹具（第 70 轮）
 * ==========================
 *
 * ## 为什么需要
 *
 * 合作方那批用例原来都靠同一个隐含前提活着：
 *
 *   `page.getByRole('button', { name: '加入清单' }).first()`
 *
 * —— **点清单里的第一个商品**。
 *
 * 而合作方清单按 `created_at DESC` 排（**最新在前**），
 * 所以"第一个"其实是**别人刚造出来的商品**。
 * 谁的夹具泄漏了、库存又不够 MOQ（50），合作方这批用例就集体翻车
 * —— **别人的用例因为我的数据而红**。
 *
 * 第 70 轮就真翻过一次：管理端夹具泄漏了一个"在售、库存 5"的商品
 * → 它排在合作方清单第一位 → 合作方按 MOQ 50 加购 → 后端"库存不足" →
 * PJ-1 / PJ-2 / PO-2 / PC-1 / PC-2 / MZ-2 六条一起红。
 *
 * ## 现在的做法
 *
 * 每条合作方用例**自己造一个专属商品**（在售、库存给足），
 * 按**名字**定位那张卡片再加购 —— 不再依赖"第一个是谁"。
 *
 * （`journeyPartner.spec.js` 的文件头其实早就写着
 *   "每轮都新建一个合作方专属账号 + **专属商品**，不复用固定数据"，
 * 但实现上一直点的是"第一个"。这轮把注释兑现。）
 */

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

/** 每轮唯一的名字（两个 project 共用一个测试库，名字重了会互相命中） */
export function uniqueName (prefix) {
  return `${prefix} ${String(Date.now()).slice(-6)}`
}

/**
 * 管理员令牌**按 worker 缓存**。
 *
 * 为什么缓存：每个合作方用例都要造夹具商品 → 都要管理员令牌 → 都要调一次
 * `/api/admin/login`。而登录接口有**每 IP 10 次/15 分钟**的限流，
 * 反复登录既慢又可能撞限流（登录成功后计数会被扣掉，但**失败的**登录会累计）。
 * 一个 worker 只登录一次 → 令牌复用。
 */
let adminTokenCache = null

/** 拿一个管理员 token（合作方用例要通过管理端接口造商品） */
export async function adminToken (request) {
  if (adminTokenCache) return adminTokenCache
  // ⚠️ username 要的是**字符串**，不是整个对象
  // （写成 ADMIN_USER 会把 {username,password} 整个当用户名发出去 → Sequelize 报 500）
  const login = await request.post('/api/admin/login', {
    data: { username: ADMIN_USER.username, password: ADMIN_USER.password }
  })
  if (!login.ok()) {
    throw new Error(`管理员登录失败：${login.status()} ${(await login.text()).slice(0, 150)}`)
  }
  adminTokenCache = (await login.json()).data.token
  return adminTokenCache
}

/**
 * 造一个"合作方能订"的专属商品。
 *
 * 库存给足（500）：MOQ 一次就要 50 件，库存不够时后跑的 spec 会因
 * "库存不足"失败 —— 那是测试之间互相干扰，不是被测逻辑。
 */
export async function createPartnerFixtureProduct (request, token, name) {
  const cats = await request.get('/api/product-categories')
  const cat = ((await cats.json())?.data || [])[0]
  const created = await request.post('/api/products', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      name,
      category_id: cat.id,
      price: 66,
      stock: 500,
      status: 'active'
    }
  })
  if (created.status() !== 201) {
    throw new Error(
      `造合作方商品失败：${created.status()} ${(await created.text()).slice(0, 150)}`
    )
  }
  return (await created.json()).data
}

/** 删掉合作方夹具商品（软删） */
export async function cleanupPartnerFixtureProduct (request, token, id) {
  if (!id) return
  try {
    await request.delete(`/api/products/${id}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
  } catch { /* 清理失败不掩盖用例本身的失败 */ }
}

/**
 * 在合作方商品页里，按**名字**找到那张卡片并加入清单。
 *
 * 用搜索框缩小范围（合作方端有防抖自动搜索），
 * 再在卡片内部点「加入清单」—— 不碰"第一个"。
 */
export async function addFixtureToCart (page, name) {
  const search = page.getByPlaceholder(/搜索商品|搜索|Search/i).first()
  await search.fill(name)
  // 等防抖搜索把结果刷出来（Shop.vue 里是 300ms 防抖 + 请求）
  await page.waitForTimeout(1200)

  const card = page.locator('li').filter({ hasText: name }).first()
  await card.waitFor({ state: 'visible', timeout: 20_000 })
  await card.getByRole('button', { name: /加入清单|Add to list/i }).click()
  await page.getByText(/已加入清单|Added/i).first().waitFor({ state: 'visible', timeout: 15_000 })
}
