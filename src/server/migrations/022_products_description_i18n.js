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
        // 加列失败不该拦住部署（表可能还没建、权限不足等）——
        // 但要留下痕迹，否则"以为有列其实没有"很难查。
        console.warn(`⚠️  ${sql} 执行失败：${e.message}`)
      }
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
