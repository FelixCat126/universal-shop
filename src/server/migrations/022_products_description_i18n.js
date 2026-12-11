import { QueryTypes } from 'sequelize'

/**
 * 022_products_description_i18n —— 商品的多语言描述（第 79 轮）
 *
 * ## 背景
 *
 * 门户**早就**按语言取描述了：
 *
 *   src/portal/utils/language.js → getCurrentLanguageValue(product, 'description')
 *     th-TH → description_th
 *     en-US → description_en
 *     zh-CN → description_zh || description
 *
 * 门户的 `Home.vue` 也**已经在读** `product.description_th`。
 *
 * 但库里**只有基础字段 `description`** —— 两列从来没建过：
 *
 *   · 泰语/英语顾客点进详情页，看到的是**同一段中文**
 *   · 运营想让每个口味写一句对应语言的介绍，**没有地方写**
 *
 * 生产实测（2026-12-03，只读查询）：17 个上架商品里
 * **16 个 description 为空**，唯一有描述的那个写的是 `"MBAR 9K"`（等于没写）。
 * → 商品详情页目前**全是空白的**。
 *
 * ## 为什么加列而不是把多语言塞进一个字段
 *
 * 一个字段塞三种语言 → 运营改一次要改三处、没法单独换一种语言，
 * 而且 CSV 往返（导入/导出）会把三段混在一格里。分列才和 `name_th` 一致。
 *
 * ## 幂等
 *
 * `ADD COLUMN IF NOT EXISTS` —— 重复执行不会报错、不会重复加。
 * down() 用 `DROP COLUMN IF EXISTS` 并吞掉异常（删列是不可逆的，
 * 但迁移框架要求可回滚，所以留着，只是失败不阻断）。
 */
/** 本迁移负责的两列（加完要逐个校验它们真的存在） */
const COLUMN_NAMES = ['description_th', 'description_en']

export default {
  name: '022_products_description_i18n',
  async up (queryInterface, sequelize) {
    const statements = [
      'ALTER TABLE products ADD COLUMN IF NOT EXISTS description_th TEXT',
      'ALTER TABLE products ADD COLUMN IF NOT EXISTS description_en TEXT'
    ]

    for (const sql of statements) {
      try {
        await sequelize.query(sql)
      } catch (e) {
        // 加列失败 → **返回 'skipped'**（不写 schema_migrations，下次启动重试）。
        //
        // 为什么不能只 console.warn 然后当成功：
        // 迁移框架只在 up() 抛错或返回 'skipped' 时不写记录；
        // 吞掉错误照常返回 = 被记成"已应用" → 永远不再重试，
        // 于是"以为有列其实没有"，而门户按语言取描述的逻辑一直读到空值。
        console.warn(`⚠️  ${sql} 执行失败：${e.message}`)
        return 'skipped'
      }
    }

    // 校验：两列**确实存在**才算这次迁移成功
    const rows = await sequelize.query(
      'SELECT column_name FROM information_schema.columns WHERE table_name = \'products\' AND column_name IN (\'description_th\',\'description_en\')',
      { type: QueryTypes.SELECT }
    )
    const list = Array.isArray(rows?.[0]) ? rows[0] : (Array.isArray(rows) ? rows : [])
    const existing = new Set(list.map(r => r.column_name))
    const missing = COLUMN_NAMES.filter(name => !existing.has(name))
    if (missing.length) {
      console.warn(`⚠️  列缺失：${missing.join(', ')}（本次不记为已应用，下次启动会重试）`)
      return 'skipped'
    }
  },

  async down (queryInterface, sequelize) {
    const statements = [
      'ALTER TABLE products DROP COLUMN IF EXISTS description_th',
      'ALTER TABLE products DROP COLUMN IF EXISTS description_en'
    ]
    for (const sql of statements) {
      await sequelize.query(sql).catch(() => {})
    }
  }
}
