/**
 * 管理端 RBAC 显隐与弹窗保存/详情竞态组件测试（DBG-1~DBG-7）
 *
 * 每个“旧响应不得污染新会话”的负向断言旁边都配了正对照：
 * 在未重开新会话时，正常保存确实关窗、正常发放确实写 grantResult —— 排除“函数根本没干活”的假绿。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import Products from '@admin/views/Products.vue'
import Partners from '@admin/views/Partners.vue'
import ProductCategories from '@admin/views/ProductCategories.vue'
import Promotions from '@admin/views/Promotions.vue'
import Bundles from '@admin/views/Bundles.vue'
import CouponTemplates from '@admin/views/CouponTemplates.vue'
import AfterSales from '@admin/views/AfterSales.vue'
import Points from '@admin/views/Points.vue'
import PaymentReconciliation from '@admin/views/PaymentReconciliation.vue'

function deferred () {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const { adminState, mocks } = vi.hoisted(() => {
  const fn = (impl) => vi.fn(impl)
  const listResp = (rows = []) => Promise.resolve({ data: { success: true, data: { list: rows, items: rows, total: rows.length, pagination: { total: rows.length, totalPages: 1 } }, pagination: { total: rows.length, totalPages: 1 } } })
  return {
    adminState: { role: 'admin' },
    mocks: {
      apiRequest: fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: [], pagination: { total: 0 } }) })),
      axiosGet: fn(async () => ({ data: { success: true, data: [] } })),
      axiosPost: fn(async () => ({ data: { success: true, data: {} } })),
      confirm: fn(async () => true),
      catList: fn(() => listResp([{ id: 1, name: 'C1', sort_order: 1 }])),
      catCreate: fn(async () => ({ data: { success: true } })),
      catUpdate: fn(async () => ({ data: { success: true } })),
      catRemove: fn(async () => ({ data: { success: true } })),
      promoList: fn(() => listResp([{ id: 21, name: 'P1', type: 'threshold', status: 'active', rules: { tiers: [{ min: 100, off: 10 }] }, scope: { type: 'all', ids: [] } }])),
      promoCreate: fn(async () => ({ data: { success: true } })),
      promoUpdate: fn(async () => ({ data: { success: true } })),
      promoUpdateStatus: fn(async () => ({ data: { success: true } })),
      promoRemove: fn(async () => ({ data: { success: true } })),
      bundleList: fn(() => listResp([{ id: 22, name: 'B1', price: 50, status: 'active', items: [] }])),
      bundleCreate: fn(async () => ({ data: { success: true } })),
      bundleUpdate: fn(async () => ({ data: { success: true } })),
      bundleUpdateStatus: fn(async () => ({ data: { success: true } })),
      bundleRemove: fn(async () => ({ data: { success: true } })),
      productGetProducts: fn(async () => ({ data: { success: true, data: { products: [{ id: 41, name: 'P41', status: 'active', price: 100, stock: 5 }], total: 1 } } })),
      productGetCategories: fn(async () => ({ data: { success: true, data: [{ id: 1, name: 'Cat' }] } })),
      productGetSummary: fn(async () => ({ data: { success: true, data: {} } })),
      recList: fn(() => listResp([])),
      recDetail: fn(async (id) => ({ data: { success: true, data: { id } } })),
      recUpdate: fn(async () => ({ data: { success: true } })),
      pointsOverview: fn(async () => ({ data: { success: true, data: {} } })),
      pointsBalances: fn(() => listResp([])),
      pointsTx: fn(() => listResp([])),
      pointsAdjust: fn(async () => ({ data: { success: true } })),
      asList: fn(async () => ({ data: { success: true, data: [] } })),
      asReview: fn(async () => ({ data: { success: true } })),
      couponList: fn(() => listResp([{ id: 1, name: 'T1', status: 'active' }])),
      couponInstances: fn(() => listResp([])),
      couponGrant: fn(async () => ({ data: { success: true, data: { granted_count: 1, failed: [] } } })),
      couponVoid: fn(async () => ({ data: { success: true } })),
      couponCreate: fn(async () => ({ data: { success: true } })),
      couponUpdate: fn(async () => ({ data: { success: true } })),
      couponUpdateStatus: fn(async () => ({ data: { success: true } })),
      couponRemove: fn(async () => ({ data: { success: true } }))
    }
  }
})

vi.mock('@admin/stores/admin.js', () => ({
  useAdminStore: () => ({
    get isAdminOrAbove () { return adminState.role !== 'operator' },
    get isSuperAdmin () { return adminState.role === 'super_admin' },
    get isSuperAdminOrAdmin () { return adminState.role !== 'operator' },
    adminInfo: { id: 9, username: 'adm', role: 'admin' },
    apiRequest: mocks.apiRequest
  })
}))
vi.mock('@admin/api/index.js', () => ({ default: { get: mocks.axiosGet, post: mocks.axiosPost, put: mocks.axiosPost, delete: mocks.axiosPost } }))
vi.mock('@admin/api/categories.js', () => ({ categoryAdminAPI: { list: mocks.catList, create: mocks.catCreate, update: mocks.catUpdate, remove: mocks.catRemove } }))
vi.mock('@admin/api/promotions.js', () => ({ promotionAPI: { list: mocks.promoList, create: mocks.promoCreate, update: mocks.promoUpdate, updateStatus: mocks.promoUpdateStatus, remove: mocks.promoRemove } }))
vi.mock('@admin/api/bundles.js', () => ({ bundleAPI: { list: mocks.bundleList, create: mocks.bundleCreate, update: mocks.bundleUpdate, updateStatus: mocks.bundleUpdateStatus, remove: mocks.bundleRemove } }))
vi.mock('@admin/api/products.js', () => ({
  productAPI: {
    getProducts: mocks.productGetProducts,
    getProductCategories: mocks.productGetCategories,
    getContentSummary: mocks.productGetSummary,
    adjustStock: vi.fn(async () => ({ data: { success: true } })),
    bulkContent: vi.fn(async () => ({ data: { success: true } })),
    bulkUpdate: vi.fn(async () => ({ data: { success: true } })),
    createProduct: vi.fn(async () => ({ data: { success: true } })),
    deleteProduct: vi.fn(async () => ({ data: { success: true } })),
    exportCsv: vi.fn(async () => ({ data: new Blob([]) })),
    getProduct: vi.fn(async () => ({ data: { success: true, data: {} } })),
    restoreProduct: vi.fn(async () => ({ data: { success: true } })),
    updateProduct: vi.fn(async () => ({ data: { success: true } }))
  }
}))
vi.mock('@admin/api/reconciliation.js', () => ({ reconciliationAPI: { list: mocks.recList, detail: mocks.recDetail, update: mocks.recUpdate } }))
vi.mock('@admin/api/points.js', () => ({ pointsAPI: { getOverview: mocks.pointsOverview, getUserBalances: mocks.pointsBalances, getUserTransactions: mocks.pointsTx, adjustUserPoints: mocks.pointsAdjust } }))
vi.mock('@admin/api/afterSales.js', () => ({ afterSaleAPI: { list: mocks.asList, review: mocks.asReview } }))
vi.mock('@admin/api/coupons.js', () => ({
  couponAPI: {
    list: mocks.couponList,
    instances: mocks.couponInstances,
    grant: mocks.couponGrant,
    voidInstance: mocks.couponVoid,
    create: mocks.couponCreate,
    update: mocks.couponUpdate,
    updateStatus: mocks.couponUpdateStatus,
    remove: mocks.couponRemove
  }
}))
vi.mock('@admin/composables/useAutoRefresh.js', () => ({ useAutoRefresh: vi.fn() }))
vi.mock('@admin/utils/clipboard.js', () => ({ copyText: vi.fn() }))
vi.mock('@/config/index.js', () => ({ default: { buildApiUrl: p => p, buildStaticUrl: p => p } }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  ElMessageBox: { confirm: mocks.confirm, alert: vi.fn(() => Promise.resolve()) }
}))

const i18n = createI18n({ legacy: false, locale: 'zh-CN', missingWarn: false, fallbackWarn: false })

const stubs = {
  'el-table': {
    props: { data: { type: Array, default: () => [] } },
    emits: ['selection-change'],
    provide () { return { __getRows: () => this.data } },
    methods: { clearSelection () {} },
    template: '<div class="test-table"><slot /></div>'
  },
  'el-table-column': {
    props: ['prop'],
    inject: { getRows: { from: '__getRows', default: () => () => [] } },
    computed: { rows () { return this.getRows() } },
    template: '<div><template v-for="r in rows" :key="r.id ?? r.user_id"><slot :row="r" /></template></div>'
  },
  'el-button': {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  'el-form': {
    methods: {
      validate () { return Promise.resolve(true) },
      resetFields () {},
      clearValidate () {}
    },
    template: '<form class="el-form-stub" @submit.prevent><slot /></form>'
  },
  'el-input': { props: ['modelValue'], template: '<input :value="modelValue" />' },
  'el-input-number': { props: ['modelValue'], template: '<input type="number" :value="modelValue" />' },
  'el-select': { props: ['modelValue'], template: '<select :value="modelValue"><slot /></select>' },
  'el-option': { props: ['value', 'label'], template: '<option :value="value">{{ label }}</option>' },
  'el-switch': { template: '<button type="button" class="el-switch-stub" />' },
  'el-dropdown': { template: '<div class="dd-wrap"><slot /><slot name="dropdown" /></div>' },
  'el-dropdown-menu': { template: '<div><slot /></div>' },
  'el-dropdown-item': { props: ['command'], template: '<div class="dd-item" :data-command="command"><slot /></div>' },
  'el-dialog': {
    props: ['modelValue'],
    template: '<div v-if="modelValue" class="el-dialog-stub"><slot /><slot name="footer" /></div>'
  },
  AppIcon: true,
  CsvImportDialog: true,
  ExportTaskDialog: true
}

function mountView (view, role = 'admin') {
  adminState.role = role
  return mount(view, {
    global: { plugins: [i18n], stubs, directives: { loading: () => {} } }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  adminState.role = 'admin'
  mocks.confirm.mockResolvedValue(true)
  mocks.apiRequest.mockImplementation(async (url) => ({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/partners?')
      ? { success: true, data: [{ id: 51, login: 'p1', display_name: 'OldName', is_active: true, discount_percent: 5 }], pagination: { total: 1 } }
      : { success: true, data: [] }
  }))
})

describe('商品域四页 RBAC 显隐与后端收归一致', () => {
  it('DBG-1 Products：operator 只保留查看与导出，admin 全部可见（setup() return 正常暴露）', async () => {
    const op = mountView(Products, 'operator')
    await flushPromises()
    expect(op.find('[data-testid="products-add-btn"]').exists()).toBe(false)
    expect(op.find('[data-testid="products-import-btn"]').exists()).toBe(false)
    expect(op.find('[data-testid="product-shelf-switch"]').exists()).toBe(false)
    expect(op.find('[data-testid="product-action-edit"]').exists()).toBe(false)
    // 正对照：导出与查看详情保留
    expect(op.find('[data-testid="products-export-btn"]').exists()).toBe(true)
    expect(op.find('.dd-item[data-command="view"]').exists()).toBe(true)
    op.unmount()

    const adm = mountView(Products, 'admin')
    await flushPromises()
    expect(adm.find('[data-testid="products-add-btn"]').exists()).toBe(true)
    expect(adm.find('[data-testid="products-import-btn"]').exists()).toBe(true)
    expect(adm.find('[data-testid="product-shelf-switch"]').exists()).toBe(true)
    expect(adm.find('[data-testid="product-action-edit"]').exists()).toBe(true)
    adm.unmount()
  })

  it('DBG-2 分类/促销/组合包：operator 看不到写按钮与开关，admin 可见', async () => {
    const opCat = mountView(ProductCategories, 'operator')
    await flushPromises()
    expect(opCat.find('[data-testid="cat-add-btn"]').exists()).toBe(false)
    expect(opCat.find('[data-testid="cat-edit-btn"]').exists()).toBe(false)
    opCat.unmount()

    const opPromo = mountView(Promotions, 'operator')
    await flushPromises()
    expect(opPromo.find('[data-testid="promo-add-btn"]').exists()).toBe(false)
    expect(opPromo.find('[data-testid="promo-status-switch"]').exists()).toBe(false)
    expect(opPromo.find('[data-testid="promo-edit-btn"]').exists()).toBe(false)
    opPromo.unmount()

    const opBundle = mountView(Bundles, 'operator')
    await flushPromises()
    expect(opBundle.find('[data-testid="bundle-add-btn"]').exists()).toBe(false)
    expect(opBundle.find('[data-testid="bundle-status-switch"]').exists()).toBe(false)
    opBundle.unmount()

    for (const [View, ids] of [
      [ProductCategories, ['cat-add-btn', 'cat-edit-btn']],
      [Promotions, ['promo-add-btn', 'promo-status-switch', 'promo-edit-btn']],
      [Bundles, ['bundle-add-btn', 'bundle-status-switch', 'bundle-edit-btn']]
    ]) {
      const adm = mountView(View, 'admin')
      await flushPromises()
      for (const id of ids) expect(adm.find(`[data-testid="${id}"]`).exists(), id).toBe(true)
      adm.unmount()
    }
  })
})

describe('弹窗保存与详情竞态守卫', () => {
  it('DBG-3 Promotions 快速双击在 confirm 阶段只弹一次确认框、只提交一次', async () => {
    const d = deferred()
    mocks.confirm.mockReturnValueOnce(d.promise)
    const w = mountView(Promotions, 'admin')
    await flushPromises()

    w.vm.showAddDialog()
    await nextTick()
    w.vm.promotionForm.name = '促销A'
    w.vm.promotionForm.tiers = [{ min: 100, off: 10 }]
    await nextTick()

    const p1 = w.vm.savePromotion()
    const p2 = w.vm.savePromotion()
    await flushPromises()
    expect(mocks.confirm, '第二次调用应在入口被 saving 锁拦下，不能再弹 confirm').toHaveBeenCalledTimes(1)

    d.resolve(true)
    await Promise.all([p1, p2])
    await flushPromises()
    expect(mocks.promoCreate).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('DBG-4 ProductCategories 迟到保存不关新表单；未重开时正常关窗（正对照）', async () => {
    const w = mountView(ProductCategories, 'admin')
    await flushPromises()

    // 正对照：不重开时保存成功关闭弹窗（等弹窗内 el-form 挂载完再触发保存）
    w.vm.openEdit({ id: 1, name: '原分类', sort_order: 1 })
    await nextTick()
    await w.vm.save()
    expect(w.vm.dialogVisible).toBe(false)

    // 负向：A 保存挂起时重开新表单并输入草稿 → A 回来绝不能关新窗/清草稿
    const d = deferred()
    mocks.catUpdate.mockReturnValueOnce(d.promise)
    w.vm.openEdit({ id: 1, name: 'A', sort_order: 1 })
    await nextTick()
    const p = w.vm.save()
    await flushPromises()
    w.vm.openCreate()
    w.vm.form.name = '用户新输入草稿'
    d.resolve({ data: { success: true } })
    await p
    await flushPromises()
    expect(w.vm.dialogVisible).toBe(true)
    expect(w.vm.form.name).toBe('用户新输入草稿')
    w.unmount()
  })

  it('DBG-5 Partners 编辑 A 在途时打开编辑 B，A 返回不关 B 弹窗；未重开时正常关窗', async () => {
    const w = mountView(Partners, 'admin')
    await flushPromises()

    // 正对照
    w.vm.openEdit({ id: 1, display_name: 'OldName' })
    await w.vm.submitEdit()
    expect(w.vm.editVisible).toBe(false)

    const dJson = deferred()
    mocks.apiRequest.mockImplementationOnce(async () => ({ ok: true, status: 200, json: () => dJson.promise }))

    w.vm.openEdit({ id: 1, display_name: 'A' })
    const p = w.vm.submitEdit()
    await nextTick()
    w.vm.openEdit({ id: 2, display_name: 'B的新名字' })
    dJson.resolve({ success: true })
    await p
    await flushPromises()
    expect(w.vm.editVisible).toBe(true)
    expect(w.vm.editForm.display_name).toBe('B的新名字')
    w.unmount()
  })

  it('DBG-6 PaymentReconciliation 旧详情响应不覆盖后点的详情；核对保存防重入', async () => {
    const d1 = deferred()
    const d2 = deferred()
    mocks.recDetail.mockImplementation((id) => (id === 1 ? d1.promise : d2.promise))
    const w = mountView(PaymentReconciliation, 'admin')
    await flushPromises()

    const p1 = w.vm.openDetail({ id: 1 })
    const p2 = w.vm.openDetail({ id: 2 })
    d2.resolve({ data: { success: true, data: { id: 2, code: 'B' } } })
    await p2
    d1.resolve({ data: { success: true, data: { id: 1, code: 'A' } } })
    await p1
    await flushPromises()
    expect(w.vm.detailVisible).toBe(true)
    expect(w.vm.current.id).toBe(2)
    w.unmount()

    // 核对保存防重入 + 正对照（一次提交确实发出一次 update）
    const dw = deferred()
    mocks.recUpdate.mockReset().mockImplementationOnce(() => dw.promise)
    const w2 = mountView(PaymentReconciliation, 'admin')
    await flushPromises()
    w2.vm.openReview({ id: 9, reconcile_status: 'pending' })
    const s1 = w2.vm.submitReview()
    const s2 = w2.vm.submitReview()
    expect(mocks.recUpdate).toHaveBeenCalledTimes(1)
    dw.resolve({ data: { success: true } })
    await Promise.all([s1, s2])
    expect(w2.vm.reviewVisible).toBe(false)
    w2.unmount()
  })

  it('DBG-7 CouponTemplates 发券防重且旧结果不污染新发券会话；未重开时正常写结果（正对照）', async () => {
    const w = mountView(CouponTemplates, 'admin')
    await flushPromises()

    // 正对照：当前会话正常写入 grantResult
    await w.vm.openGrantDialog({ id: 1 })
    w.vm.grantForm.templateId = 1
    w.vm.grantForm.userIdsText = '101,102'
    await w.vm.submitGrant()
    expect(mocks.couponGrant).toHaveBeenCalledTimes(1)
    expect(w.vm.grantResult).not.toBeNull()

    // 负向：挂起时双击只发 1 次；重开新会话后旧结果不写入
    const d = deferred()
    mocks.couponGrant.mockReturnValueOnce(d.promise)
    w.vm.grantForm.userIdsText = '103'
    const p1 = w.vm.submitGrant()
    const p2 = w.vm.submitGrant()
    expect(mocks.couponGrant).toHaveBeenCalledTimes(2) // 正对照 1 次 + 本次会话第 1 次 = 2
    await w.vm.openGrantDialog({ id: 2 })
    w.vm.grantForm.templateId = 2
    d.resolve({ data: { success: true, data: { granted_count: 99, failed: [] } } })
    await Promise.all([p1, p2])
    await flushPromises()
    expect(mocks.couponGrant).toHaveBeenCalledTimes(2) // p2 被锁拦下，未多发
    expect(w.vm.grantResult).toBeNull() // 旧 99 个的结果没有写进新会话
    w.unmount()
  })

  it('DBG-8 AfterSales 与 Points 的保存函数有入口锁，挂起时第二次调用被拦下', async () => {
    const dAs = deferred()
    mocks.asReview.mockReset().mockImplementationOnce(() => dAs.promise)
    const asW = mountView(AfterSales, 'admin')
    await flushPromises()
    asW.vm.openReview({ id: 31, status: 'pending' }, 'approved')
    const a1 = asW.vm.submitReview()
    const a2 = asW.vm.submitReview()
    expect(mocks.asReview).toHaveBeenCalledTimes(1)
    dAs.resolve({ data: { success: true } })
    await Promise.all([a1, a2])
    expect(asW.vm.reviewVisible).toBe(false)
    asW.unmount()

    const dPt = deferred()
    mocks.pointsAdjust.mockReset().mockImplementationOnce(() => dPt.promise)
    const ptW = mountView(Points, 'admin')
    await flushPromises()
    ptW.vm.openAdjust({ user_id: 88 })
    ptW.vm.adjustForm.delta = 5
    const b1 = ptW.vm.submitAdjust()
    const b2 = ptW.vm.submitAdjust()
    expect(mocks.pointsAdjust).toHaveBeenCalledTimes(1)
    dPt.resolve({ data: { success: true } })
    await Promise.all([b1, b2])
    expect(ptW.vm.showAdjustDialog).toBe(false)
    ptW.unmount()
  })
})
