/** 第 144 轮：合作方清单的合并/编辑必须按**最终数量**校验库存。 */
import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePartnerStore } from '../../src/partner/stores/partner.js'

const product = (overrides = {}) => ({
  id: 41,
  name: 'Stock boundary',
  stock: 75,
  moq_unit: 50,
  moq_multiplier: 1,
  unit_price_thb: 100,
  ...overrides
})

let store
beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  store = usePartnerStore()
})

describe('partner cart stock boundaries', () => {
  it('PC-1 两次各加 50，库存 75：第二次拒绝且保留原 50', () => {
    expect(store.addToCart(product(), 50).ok).toBe(true)
    const second = store.addToCart(product(), 50)
    expect(second.ok).toBe(false)
    expect(second.code).toBe('STOCK_EXCEEDED')
    expect(store.cart[0].quantity).toBe(50)
  })

  it('PC-2 合法合并到库存上界 75', () => {
    expect(store.addToCart(product(), 50).ok).toBe(true)
    expect(store.addToCart(product(), 25).ok).toBe(false) // 单次仍须满足 MOQ 50
    const line = store.cart[0]
    line.quantity = 75
    expect(store.updateCartQty(line, 75).ok).toBe(true)
    expect(line.quantity).toBe(75)
  })

  it('PC-3 手改数量超库存：回退到修改前的合法数量', () => {
    store.addToCart(product(), 50)
    const line = store.cart[0]
    line.quantity = 76 // 模拟 v-model 已先写入
    const result = store.updateCartQty(line, 76)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('STOCK_EXCEEDED')
    expect(line.quantity).toBe(50)
  })

  it('PC-4 MOQ 步长下的合法最大值仍可用，0 库存不可加入', () => {
    store.addToCart(product({ stock: 140, moq_multiplier: 10 }), 50)
    const line = store.cart[0]
    line.quantity = 140
    expect(store.updateCartQty(line, 140).ok).toBe(true)
    expect(line.quantity).toBe(140)
    expect(store.addToCart(product({ id: 42, stock: 0 }), 50).ok).toBe(false)
  })
})
