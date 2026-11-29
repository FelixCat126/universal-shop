/**
 * E2E 商品夹具（第 70 轮）
 * ========================
 *
 * ## 为什么要有这个文件
 *
 * 之前每个 spec 自己造商品、自己想"要不要清理"，结果是：
 * **有的清、有的不清**，清的还漏在**首页第一屏**上。
 *
 * ## 那次事故是怎么发生的
 *
 * 门户首页只展示**在售**商品，每页 8 条，排序 `created_at DESC`。
 * 基线商品 `E2E 测试商品` 是**服务启动时**创建的 → 它是**最老**的
 * → `created_at DESC` 把它排在**最后**。
 *
 * 于是只要有**第 9 个在售商品**（夹具造的），基线商品就掉出第一屏，
 * 所有"在首页找基线商品"的用例一起飘红 —— 而且**只在全量跑时飘**，
 * 单跑那个 spec 是绿的（内存里那轮实测：mobile 轮 6 个在售 → 全绿；
 * desktop 轮累积到 10 个 → 全红）。
 *
 * ## 两条铁律
 *
 * 1. **夹具默认建成"下架"**（`status: 'inactive'`）
 *    → 它不进公开列表 → 挤不到基线商品 → 别人的用例不受影响。
 *
 * 2. **用完必须删**（软删）
 *    → 留着会让管理端列表/内容汇总的数字飘 → 别人的用例统计断言会飘。
 *
 * `cleanupProductFixtures()` 负责第 2 条，
 * 各 spec 在 `finally` 里调它 —— 就算用例中途失败也能清。
 */

/**
 * 造一个商品夹具。
 *
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} token 管理员 token
 * @param {object} data 商品字段（name / category_id / price / stock ...）
 * @param {object} [opts]
 * @param {'active'|'inactive'} [opts.status='inactive'] 上架状态
 * @returns {Promise<{id:number,name:string,status:string}>}
 */
export async function createProductFixture (request, token, data, opts = {}) {
  const status = opts.status || 'inactive'

  const created = await request.post('/api/products', {
    headers: { Authorization: `Bearer ${token}` },
    data: { ...data, status }
  })
  if (created.status() !== 201) {
    throw new Error(`造商品失败：${created.status()} ${await created.text()}`)
  }
  const body = await created.json()
  return body.data
}

/**
 * 删掉一批商品夹具（软删）。
 *
 * 软删就够：公开列表按 `deleted_at IS NULL` 过滤，软删后立刻从首页消失。
 *
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} token 管理员 token
 * @param {number[]} ids 商品 id
 */
export async function cleanupProductFixtures (request, token, ids) {
  const list = (ids || []).filter(Boolean)
  for (const id of list) {
    try {
      await request.delete(`/api/products/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
    } catch {
      // 清理失败不能盖掉用例本身的失败原因
    }
  }
}
