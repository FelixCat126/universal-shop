import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import zhCN from '@portal/i18n/zh-CN.js'
import enUS from '@portal/i18n/en-US.js'
import thTH from '@portal/i18n/th-TH.js'

const ROOT = path.resolve(__dirname, '../..')
const readPortal = file => fs.readFileSync(path.join(ROOT, 'src/portal', file), 'utf8')

describe('R195 低库存文案边界', () => {
  it.each([
    ['views/Home.vue', 'product.stock', 1],
    ['views/product/ProductDetail.vue', 'product.stock', 1],
    ['views/cart/Cart.vue', 'item.product.stock', 2]
  ])('%s 仅 1～10 件使用 stockRemaining，其余使用 stockCount', (file, field, occurrences) => {
    const source = readPortal(file)
    expect(source).toContain(`${field} >= 1 && ${field} <= 10`)
    expect(source.match(/product\.stockRemaining/g) || []).toHaveLength(occurrences)
    expect(source.match(/product\.stockCount/g) || []).toHaveLength(occurrences)
    expect(source).toContain(`t('product.stockRemaining', { stock: ${field} })`)
    expect(source).toContain(`t('product.stockCount', { count: ${field} })`)
  })

  it.each([
    ['zh-CN', zhCN],
    ['en-US', enUS],
    ['th-TH', thTH]
  ])('%s 复用现有库存 key 和参数', (_locale, messages) => {
    expect(messages.product.stockRemaining).toContain('{stock}')
    expect(messages.product.stockCount).toContain('{count}')
  })
})
