/**
 * @typedef {import('../../types/api').Cart} Cart
 * @typedef {import('../../types/api').CartAddRequest} CartAddRequest
 */
import { defineStore } from 'pinia'
import { formatAmount } from '../../shared/money.js'
import { ref, computed } from 'vue'
import api from '../api/index.js'
import { useUserStore } from './user.js'

export const useCartStore = defineStore('cart', () => {
  // 状态
  const items = ref([])
  const isLoading = ref(false)

  // 计算属性
  const itemCount = computed(() => {
    return items.value.reduce((total, item) => total + item.quantity, 0)
  })

  const totalAmount = computed(() => {
    /**
     * 逐行按分取整后再累加。
     * 早期直接累加浮点：12.34 × 3 = 37.019999999999996，
     * 与券门槛 37.02 比较时会被判为「未达门槛」而错误禁用券。
     */
    const cents = items.value.reduce((total, item) => {
      // 跳过失效项（商品被删除等，加载时已打上 unavailable 标记），不参与总价计算
      if (item.unavailable) return total
      const lineCents = Math.round((Number(item.price) || 0) * (Number(item.quantity) || 0) * 100)
      return total + lineCents
    }, 0)
    return cents / 100
  })

  const isEmpty = computed(() => items.value.length === 0)

  // 计算商品实际价格（考虑折扣）；商品数据缺失时返回 0，由调用方标记为不可用
  const getActualPrice = (product) => {
    const basePrice = Number(product?.price)
    if (!Number.isFinite(basePrice)) {
      return 0
    }
    const discount = Number(product.discount)
    if (!Number.isFinite(discount) || discount <= 0) {
      return basePrice
    }
    const discountPrice = basePrice * (1 - discount / 100)
    return formatAmount(parseFloat(discountPrice))
  }

  // 加载购物车数据时逐项防御：商品/套餐被删除（product 或 bundle 为 null）的项标记为不可用，不影响其他正常项
  const normalizeLoadedItem = (item) => {
    if (!item) {
      return { product: null, bundle: null, price: 0, unavailable: true }
    }
    // 组合包行：bundle 缺失（套餐已删除/下架）时标记失效，否则以套餐最新价格为准
    if (item.bundle_id) {
      if (!item.bundle) {
        return { ...item, product: null, price: 0, unavailable: true }
      }
      if (item.bundle.status !== 'active') {
        return { ...item, price: 0, unavailable: true, offShelf: true }
      }
      return {
        ...item,
        price: Number(item.bundle.price) || 0
      }
    }
    if (!item.product) {
      return { ...item, product: null, price: 0, unavailable: true }
    }
    /**
     * 第 43 轮：**下架商品（status = 'inactive'）在购物车里也算失效**。
     *
     * 公开列表与详情都已经不再返回下架商品（第 43 轮修的），
     * 下单接口也会拦（400「商品已下架」）。
     * 唯独购物车没管 → 用户把下架商品留在购物车里，
     * 要等到点「去结算」被拦才知，白走一趟。
     *
     * 这里保留商品本身（不置空），这样前端还能显示**是哪一件**下架了，
     * 用户能直接把它删掉 —— 而不是只看到一个无名占位。
     */
    if (item.product.status && item.product.status !== 'active') {
      return { ...item, price: 0, unavailable: true, offShelf: true }
    }
    return {
      ...item,
      price: getActualPrice(item.product)
    }
  }

  // 加载购物车
  let loadCartSeq = 0
  const loadCart = async () => {
    const seq = ++loadCartSeq
    try {
      isLoading.value = true
      const userStore = useUserStore()

      if (userStore.isLoggedIn) {
        // 已登录用户：从服务器加载购物车
        const response = await api.get('/cart')
        if (seq !== loadCartSeq) return // 旧响应不得覆盖新一次加载

        if (response.data.success) {
          // 重新计算价格以确保使用最新的折扣价格
          items.value = response.data.data.map(normalizeLoadedItem)
        } else {
          console.error('加载购物车失败:', response.data.message)
          items.value = []
        }
      } else {
        if (seq !== loadCartSeq) return
        // 游客用户：从localStorage加载购物车
        const guestCart = localStorage.getItem('guest_cart')
        if (guestCart) {
          try {
            const guestItems = JSON.parse(guestCart)
            // 重新计算价格以确保使用最新的折扣价格
            items.value = guestItems.map(normalizeLoadedItem)
            // 保存更新后的价格
            saveGuestCart()
          } catch (e) {
            if (seq !== loadCartSeq) return
            console.error('解析游客购物车失败:', e)
            items.value = []
            localStorage.removeItem('guest_cart')
          }
        } else {
          items.value = []
        }
      }
    } catch (error) {
      if (seq !== loadCartSeq) return
      console.error('Load cart error:', error)
      items.value = []
    } finally {
      if (seq === loadCartSeq) isLoading.value = false
    }
  }

  // 添加商品到购物车
  /** 回滚乐观加入的商品（服务端失败时） */
  function rollbackOptimistic (tempId) {
    const idx = items.value.findIndex(i => i.id === tempId)
    if (idx >= 0) items.value.splice(idx, 1)
  }

  const addToCart = async (product, quantity = 1) => {
    try {
      isLoading.value = true
      const userStore = useUserStore()
      if (!userStore.isLoggedIn) syncGuestCartFromStorage()

      // 检查是否已存在该商品
      const existingItem = items.value.find(item => item.product_id === product.id)
      
      if (existingItem) {
        // 如果存在，需要检查库存后更新数量
        const newTotalQuantity = existingItem.quantity + quantity
        
        // 检查总量是否超过库存
        if (product.stock < newTotalQuantity) {
          return { 
            success: false, 
            message: 'stockInsufficientSimple'
          }
        }
        
        const result = await updateQuantity(existingItem.id || existingItem.product_id, newTotalQuantity, product)
        return result
      } else {
        if (userStore.isLoggedIn) {
          /**
           * 已登录用户：**乐观更新**。
           *
           * 原来要等服务端返回才把商品放进列表 —— 弱网下（泰国商城的移动网络）
           * 点了"加入购物车"要等一两秒才有反应，像卡住了。
           * 现在：先本地加进去（角标/列表立刻变），服务端回来再换成真实 id；
           * 失败则回滚（商品从列表消失 + 错误提示）。
           */
          const tempId = `tmp_${Date.now()}_${product.id}`
          const optimisticItem = {
            id: tempId,
            product_id: product.id,
            product: product,
            quantity,
            price: getActualPrice(product),
            optimistic: true
          }
          items.value.push(optimisticItem)

          try {
            const response = await api.post('/cart', {
              product_id: product.id,
              quantity
            })

            if (response.data.success) {
              const idx = items.value.findIndex(i => i.id === tempId)
              const realItem = {
                id: response.data.data.id,
                product_id: product.id,
                product: product,
                quantity,
                price: getActualPrice(product)
              }
              if (idx >= 0) items.value.splice(idx, 1, realItem)
              else items.value.push(realItem)
              return { success: true, message: 'addSuccess' }
            }
            // 服务端拒绝 → 回滚乐观项
            rollbackOptimistic(tempId)
            return { success: false, message: 'addFailed' }
          } catch (error) {
            console.error('Add to cart error:', error)
            rollbackOptimistic(tempId)
            return { success: false, message: 'addFailed' }
          }
        } else {
        // 游客用户：添加到localStorage（需要检查库存）
        // 检查库存是否充足
          if (product.stock < quantity) {
            return { 
              success: false, 
              message: 'stockInsufficientSimple'
            }
          }
        
          const newItem = {
            id: `guest_${Date.now()}_${product.id}`, // 游客商品使用临时ID
            product_id: product.id,
            product: product,
            quantity,
            price: getActualPrice(product)
          }
          items.value.push(newItem)
          saveGuestCart()
          return { success: true, message: 'addSuccess' }
        }
      }
    } catch (error) {
      console.error('Add to cart error:', error)
      return { 
        success: false, 
        message: 'addFailed' 
      }
    } finally {
      isLoading.value = false
    }
  }

  // 添加组合套餐到购物车（addToCart 的组合包分支：本地项为 { bundle_id, quantity, price, bundle }，product 为 null）
  const addBundleToCart = async (bundle, quantity = 1) => {
    try {
      isLoading.value = true
      const userStore = useUserStore()
      if (!userStore.isLoggedIn) syncGuestCartFromStorage()
      // 套餐可售套数（公开接口返回的 available_stock）；缺失时跳过前端校验，由后端兜底
      const stock = Number(bundle?.available_stock)

      // 检查是否已存在该套餐
      const existingItem = items.value.find(item => item.bundle_id === bundle.id)

      if (existingItem) {
        const newTotalQuantity = existingItem.quantity + quantity
        if (Number.isFinite(stock) && stock < newTotalQuantity) {
          return {
            success: false,
            message: 'stockInsufficientSimple'
          }
        }
        return await updateQuantity(existingItem.id, newTotalQuantity)
      }

      if (Number.isFinite(stock) && stock < quantity) {
        return {
          success: false,
          message: 'stockInsufficientSimple'
        }
      }

      if (userStore.isLoggedIn) {
        // 已登录用户：调用API添加到服务器购物车
        const response = await api.post('/cart', {
          bundle_id: bundle.id,
          quantity
        })

        if (response.data.success) {
          items.value.push({
            id: response.data.data.id,
            bundle_id: bundle.id,
            product_id: null,
            product: null,
            bundle,
            quantity,
            price: Number(bundle.price) || 0
          })
          return { success: true, message: 'addSuccess' }
        } else {
          return { success: false, message: 'addFailed' }
        }
      }

      // 游客用户：添加到localStorage（结构与登录态服务端行同构）
      const newItem = {
        id: `guest_${Date.now()}_b${bundle.id}`, // 游客套餐使用临时ID（b 前缀避免与商品临时ID混淆）
        bundle_id: bundle.id,
        product_id: null,
        product: null,
        bundle,
        quantity,
        price: Number(bundle.price) || 0
      }
      items.value.push(newItem)
      saveGuestCart()
      return { success: true, message: 'addSuccess' }
    } catch (error) {
      console.error('Add bundle to cart error:', error)
      return {
        success: false,
        message: 'addFailed'
      }
    } finally {
      isLoading.value = false
    }
  }

  // 更新商品数量
  const updateQuantity = async (itemId, newQuantity, product = null) => {
    try {
      if (newQuantity <= 0) {
        return await removeFromCart(itemId)
      }

      const userStore = useUserStore()
      const itemIndex = items.value.findIndex(item => item.id === itemId)
      
      if (itemIndex === -1) {
        return { success: false, message: 'itemNotFound' }
      }

      const currentItem = items.value[itemIndex]

      if (userStore.isLoggedIn && !itemId.toString().startsWith('guest_')) {
        // 已登录用户：调用API更新服务器购物车（服务器端会验证库存）
        const response = await api.put(`/cart/${itemId}`, {
          quantity: newQuantity
        })
        
        if (response.data.success) {
          // 跨 await 重新按 id 定位：等待 PUT 期间另一行可能已被删除，数组下标已位移
          const latestIndex = items.value.findIndex(item => item.id === itemId)
          if (latestIndex === -1) return { success: false, message: 'itemNotFound' }
          items.value[latestIndex].quantity = newQuantity
          return { success: true, message: 'updateSuccess' }
        } else {
          return { success: false, message: response.data.message || 'updateFailed' }
        }
      } else {
        // 游客用户：需要验证库存后更新localStorage
        if (currentItem.bundle) {
          // 组合包按可售套数校验
          const bundleStock = Number(currentItem.bundle.available_stock)
          if (Number.isFinite(bundleStock) && bundleStock < newQuantity) {
            return {
              success: false,
              message: 'stockInsufficientSimple'
            }
          }
        } else {
          const productToCheck = product || currentItem.product

          // 检查库存
          if (productToCheck && productToCheck.stock < newQuantity) {
            return {
              success: false,
              message: 'stockInsufficientSimple'
            }
          }
        }
        
        // 更新数量
        items.value[itemIndex].quantity = newQuantity
        saveGuestCart()
        return { success: true, message: 'updateSuccess' }
      }
    } catch (error) {
      console.error('Update quantity error:', error)
      return { 
        success: false, 
        message: 'updateFailed' 
      }
    }
  }

  // 从购物车移除商品
  const removeFromCart = async (itemId) => {
    try {
      const userStore = useUserStore()
      const itemIndex = items.value.findIndex(item => item.id === itemId)
      
      if (itemIndex === -1) {
        return { success: false, message: 'itemNotFound' }
      }

      if (userStore.isLoggedIn && !itemId.toString().startsWith('guest_')) {
        // 已登录用户：调用API从服务器购物车移除
        const response = await api.delete(`/cart/${itemId}`)
        
        if (response.data.success) {
          // 跨 await 重新按 id 定位，避免并发删除时 splice 旧下标删错行
          const latestIndex = items.value.findIndex(item => item.id === itemId)
          if (latestIndex !== -1) items.value.splice(latestIndex, 1)
          return { success: true, message: 'removeSuccess' }
        } else {
          return { success: false, message: 'removeFailed' }
        }
      } else {
        // 游客用户：直接从localStorage移除
        items.value.splice(itemIndex, 1)
        saveGuestCart()
        // 消息用 i18n key（不是中文原文）—— 调用点负责翻译
        return { success: true, message: 'removeSuccess' }
      }
    } catch (error) {
      console.error('Remove from cart error:', error)
      return { 
        success: false, 
        message: 'removeFailed' 
      }
    }
  }

  /**
   * 切换账号时重置购物车。
   *
   * 场景：账号 A 登录并加购 → 顶栏跳到 /login → 登录账号 B。
   * 此时 isLoggedIn 始终为 true，「登录状态变化」监听不触发，
   * 服务端购物车行仍属于 A —— B 能看到 A 的商品名/价格，
   * 改数量时还会用 B 的 token 去 PUT A 的行 id。
   * 这里先清本地态再按新账号重新拉取。
   */
  const resetForAccountSwitch = async () => {
    try {
      items.value = []
      clearGuestCart()
      await loadCart()
      return { success: true }
    } catch (error) {
      console.error('切换账号后重置购物车失败:', error)
      return { success: false }
    }
  }

  // 清空购物车
  const clearCart = async () => {
    try {
      isLoading.value = true
      const userStore = useUserStore()
      
      if (userStore.isLoggedIn) {
        // 已登录用户：调用API清空服务器购物车
        const response = await api.delete('/cart')
        
        if (response.data.success) {
          items.value = []
          return { success: true, message: 'clearSuccess' }
        } else {
          return { success: false, message: 'clearFailed' }
        }
      } else {
        // 游客用户：清空localStorage
        items.value = []
        clearGuestCart()
        return { success: true, message: 'clearSuccess' }
      }
    } catch (error) {
      console.error('Clear cart error:', error)
      return { 
        success: false, 
        message: 'clearFailed' 
      }
    } finally {
      isLoading.value = false
    }
  }

  // 检查商品库存
  const checkStock = async () => {
    try {
      // 游客购物车有实际调整时需要落盘，否则刷新后调整失效
      let changed = false
      const userStore = useUserStore()
      // 登录态先收集修正项，等服务端确认后才更新本地，不能把内存修正当作成功
      const serverCorrections = []
      const productIds = items.value.filter(item => item.product_id).map(item => item.product_id)
      if (productIds.length) {
        const response = await api.post('/products/check-stock', { productIds })

        if (!response.data?.success) {
          // 服务端明确说失败 → 不能当成功返回：
          // 否则页面会继续显示**过期的库存**，用户下单才被拦。
          console.error('Check stock failed:', response.data?.message)
          return { success: false, message: 'stockCheckFailed' }
        }

        const stockInfo = response.data.data || []

        // 更新购物车中商品的库存信息
        items.value.forEach(item => {
          if (!item.product) return // 失效项与组合包行无商品数据，跳过库存更新
          const stock = stockInfo.find(s => s.id === item.product_id)
          if (stock) {
            item.product.stock = stock.stock
            // 如果库存不足，调整数量
            if (item.quantity > stock.stock) {
              if (userStore.isLoggedIn) {
                serverCorrections.push({ item, quantity: Math.max(stock.stock, 0) })
              } else {
                item.quantity = stock.stock
                changed = true
              }
            }
          }
        })
      }

      // 组合包：公开接口只返回 active 套餐；已下架/不存在的项必须保留并标记失效
      const bundleItems = items.value.filter(item => item.bundle_id)
      if (bundleItems.length) {
        try {
          const bundleRes = await api.get('/bundles')
          if (bundleRes.data?.success && Array.isArray(bundleRes.data.data)) {
            const bundleById = new Map(bundleRes.data.data.map(b => [Number(b.id), b]))
            bundleItems.forEach(item => {
              const latest = bundleById.get(Number(item.bundle_id))
              if (!latest) {
                if (!item.unavailable || !item.offShelf || item.price !== 0) changed = true
                item.unavailable = true
                item.offShelf = true
                item.price = 0
                return
              }

              const needsRecovery = item.unavailable || item.offShelf || item.bundle?.status !== 'active'
              item.bundle = latest
              item.price = Number(latest.price) || 0
              if (needsRecovery) {
                item.unavailable = false
                item.offShelf = false
                changed = true
              }

              const stock = Number(latest.available_stock)
              item.bundle.available_stock = stock
              // 如果可售套数不足，调整数量；失效项已在上面提前返回，不会自动删除
              if (Number.isFinite(stock) && item.quantity > stock) {
                if (userStore.isLoggedIn) {
                  serverCorrections.push({ item, quantity: Math.max(stock, 0) })
                } else {
                  item.quantity = Math.max(stock, 0)
                  changed = true
                }
              }
            })
          }
        } catch (e) {
          console.warn('刷新套餐库存失败:', e)
        }
      }

      if (userStore.isLoggedIn) {
        // 登录态：降量必须 PUT、售罄必须 DELETE；任一步失败都不能放行结算
        for (const { item, quantity } of serverCorrections) {
          const result = quantity > 0
            ? await updateQuantity(item.id, quantity)
            : await removeFromCart(item.id)
          if (!result?.success) {
            return { success: false, message: 'stockCheckFailed' }
          }
        }
        return { success: true }
      }

      // 游客：保留原有本地修正与落盘逻辑
      const beforeCount = items.value.length
      items.value = items.value.filter(item => {
        // 失效项必须留给用户手动删除，库存检查不能静默清掉名称与删除入口
        if (item.unavailable) return true
        if (item.bundle_id) {
          if (!item.bundle) return true
          const stock = Number(item.bundle.available_stock)
          return !Number.isFinite(stock) || stock > 0
        }
        return !item.product || item.product.stock > 0
      })
      if (items.value.length !== beforeCount) changed = true

      if (changed) {
        saveGuestCart()
      }

      return { success: true }
    } catch (error) {
      console.error('Check stock error:', error)
      return { success: false, message: 'stockCheckFailed' }
    }
  }

  // 获取商品在购物车中的数量
  const getItemQuantity = (productId) => {
    const item = items.value.find(item => item.product_id === productId)
    return item ? item.quantity : 0
  }

  // 检查商品是否在购物车中
  const isInCart = (productId) => {
    return items.value.some(item => item.product_id === productId)
  }

  // 保存游客购物车到localStorage
  const saveGuestCart = () => {
    try {
      localStorage.setItem('guest_cart', JSON.stringify(items.value))
    } catch (error) {
      console.error('保存游客购物车失败:', error)
    }
  }

  // 清空游客购物车
  const clearGuestCart = () => {
    localStorage.removeItem('guest_cart')
  }

  /**
   * 正在进行的合并（并发调用共享同一个 Promise）
   *
   * 以前这里靠共享的 `isLoading` 防并发：
   *   if (isLoading.value) return { success: true }   ← 伪装成功
   * 后果：登录后立刻触发合并时，只要购物车正好在加载，**合并被整个跳过**，
   * 游客购物车还留在 localStorage 里，用户却以为已经合并成功了。
   *
   * 现在改成「有合并在途就**排队等它**」—— 既不丢请求，也不重复合并。
   */
  let mergePromise = null

  // 登录时合并游客购物车到用户购物车
  const mergeGuestCartOnLogin = async () => {
    // 已有合并在途 → 等它跑完（复用同一个 Promise），不丢弃新请求
    if (mergePromise) return mergePromise

    mergePromise = (async () => {
      try {
        isLoading.value = true

        
        // 获取游客购物车数据
        const guestCart = localStorage.getItem('guest_cart')
        if (!guestCart) {
          return { success: true }
        }

        let guestItems = []
        try {
          guestItems = JSON.parse(guestCart)
        } catch (e) {
          console.error('❌ 解析游客购物车失败:', e)
          localStorage.removeItem('guest_cart')
          return { success: false, message: 'guestCartInvalid' }
        }

        if (guestItems.length === 0) {
          localStorage.removeItem('guest_cart')
          return { success: true }
        }



        // 逐个添加游客购物车的商品到用户购物车，逐项记录实际失败的商品
        const failedItems = []

        for (const guestItem of guestItems) {
          try {
            // 组合包行与商品行分别按 bundle_id / product_id 提交
            const payload = guestItem.bundle_id
              ? { bundle_id: guestItem.bundle_id, quantity: guestItem.quantity }
              : { product_id: guestItem.product_id, quantity: guestItem.quantity }
            const response = await api.post('/cart', payload)

            if (!response.data?.success) {
              failedItems.push(guestItem)
            }
          } catch (error) {
            console.error(`❌ 合并商品出错: ${guestItem.bundle_id || guestItem.product_id}`, error)
            failedItems.push(guestItem)
            // 继续处理其他商品，不中断整个合并过程
          }
        }

        const successCount = guestItems.length - failedItems.length
        const failureCount = failedItems.length

        // 根据成功情况决定是否清理localStorage
        if (failureCount === 0) {
          // 全部成功，清空游客购物车
          localStorage.removeItem('guest_cart')

        } else {
          // 部分或全部失败：只保留真正失败的商品，避免已成功项被重复合并
          localStorage.setItem('guest_cart', JSON.stringify(failedItems))
          if (successCount === 0) {
            console.error('❌ 购物车合并失败，保留游客购物车数据')
          }
        }
        
        // 重新加载购物车数据，确保前端状态同步
        await loadCart()

        // message 是 **i18n key**（不是中文原文）—— 调用点负责翻译
        return { 
          success: successCount > 0, 
          message: failureCount > 0 ? 'mergePartial' : 'mergeSuccess',
          messageParams: { count: failureCount },
          failedCount: failureCount 
        }
        
      } catch (error) {
        console.error('❌ 合并游客购物车失败:', error)
        return { success: false, message: 'mergeFailed' }
      } finally {
        isLoading.value = false
      }
    })()

    try {
      return await mergePromise
    } finally {
      mergePromise = null
    }
  }

  // 登出时清理游客购物车和相关状态
  const clearGuestCartOnLogout = () => {
    try {
      // 清空当前购物车状态
      items.value = []
      
      // 清空游客购物车数据（如果有的话）
      localStorage.removeItem('guest_cart')
      
      return { success: true }
      
    } catch (error) {
      console.error('❌ 清理购物车状态失败:', error)
      return { success: false }
    }
  }

  /**
   * 跨标签同步游客购物车（storage 事件回调）。
   * 绝不在这里写 localStorage：只更新内存，且按「商品/套餐 id + 数量」指纹比较，
   * 指纹一致直接跳过 —— 这样与 loadCart 的价格规范化回写之间也不会形成跨标签乒乓。
   */
  const syncGuestCartFromStorage = () => {
    const userStore = useUserStore()
    if (userStore.isLoggedIn) return
    const fingerprint = (list) => (Array.isArray(list) ? list : [])
      .map(x => `${x?.product_id ?? 'b' + (x?.bundle_id ?? '')}:${Number(x?.quantity) || 0}`)
      .sort()
      .join('|')
    try {
      const raw = localStorage.getItem('guest_cart')
      const parsed = raw ? JSON.parse(raw) : []
      const list = Array.isArray(parsed) ? parsed : []
      if (fingerprint(list) === fingerprint(items.value)) return
      items.value = list.map(normalizeLoadedItem)
    } catch {
      // 解析失败不破坏当前界面列表
    }
  }

  return {
    // 状态
    items,
    isLoading,
    
    // 计算属性
    itemCount,
    totalAmount,
    isEmpty,
    
    // 方法
    loadCart,
    syncGuestCartFromStorage,
    addToCart,
    addBundleToCart,
    updateQuantity,
    removeFromCart,
    clearCart,
    checkStock,
    getItemQuantity,
    isInCart,
    saveGuestCart,
    clearGuestCart,
    resetForAccountSwitch,
    mergeGuestCartOnLogin,
    clearGuestCartOnLogout
  }
})