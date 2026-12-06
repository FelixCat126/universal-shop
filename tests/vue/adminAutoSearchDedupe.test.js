/**
 * 管理端「输入即搜」去重门禁（第 86 轮）
 * ===========================================
 *
 * 修掉的问题：手动搜索（按钮 / 回车 / 重置）**不会取消** useAutoSearch 里待执行的定时器，
 * 于是「打字 → 立刻点搜索」会**发两次同样的请求**。
 * `Products.vue` 还额外挂了一套本地 500ms watch，等于**三条通道**。
 *
 * 后果不只是多一次请求：第二次加载会让列表重新渲染，
 * 刚打开的行内操作下拉被关掉（`:disabled="loading"`）→ 运营点不到菜单项，
 * E2E 的 CI-3 就是这么挂的（90s 点击超时，单独复跑又绿 —— 典型的时间差抖动）。
 *
 * 修法：composable 按**条件快照**去重 —— 手动搜索后把当前条件记为「已搜过」，
 * 待执行的定时器到点时发现条件没变就不再发；之后真的改了条件照常自动搜（不能吞掉）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { reactive, nextTick } from 'vue'
import { useAutoSearch } from '../../src/admin/composables/useAutoSearch.js'

describe('useAutoSearch：手动搜索后不重复发请求', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('AS-1 输入后到点自动搜一次（基线行为没被改坏）', async () => {
    const form = reactive({ keyword: '' })
    const onSearch = vi.fn()
    useAutoSearch(form, onSearch, { delay: 300 })

    form.keyword = 'a'
    await nextTick()
    vi.advanceTimersByTime(299)
    expect(onSearch, '300ms 之前不该发').toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(1)
    expect(onSearch, '到点应该发一次').toHaveBeenCalledTimes(1)
  })

  it('AS-2 手动搜索（markSearched）之后，同一组条件不再自动搜第二次', async () => {
    const form = reactive({ keyword: '' })
    const onSearch = vi.fn()
    const auto = useAutoSearch(form, onSearch, { delay: 300 })

    form.keyword = 'a'
    await nextTick()
    auto.markSearched() // 用户点了「搜索」，已经用这组条件搜过了
    vi.advanceTimersByTime(1000)
    expect(onSearch, '同一条件不该再发一次').toHaveBeenCalledTimes(0)
  })

  it('AS-3 手动搜索之后再改条件，仍然会自动搜（不能把后续改动吞掉）', async () => {
    const form = reactive({ keyword: '' })
    const onSearch = vi.fn()
    const auto = useAutoSearch(form, onSearch, { delay: 300 })

    form.keyword = 'a'
    await nextTick()
    auto.markSearched()
    form.keyword = 'ab'
    await nextTick()
    vi.advanceTimersByTime(300)
    expect(onSearch, '新条件必须照常自动搜').toHaveBeenCalledTimes(1)
  })

  it('AS-4 重置（先清空表单再 markSearched）后不重复搜', async () => {
    const form = reactive({ keyword: 'a' })
    const onSearch = vi.fn()
    const auto = useAutoSearch(form, onSearch, { delay: 300 })

    form.keyword = ''
    auto.markSearched() // 重置按钮：清空后立即自己 load 了一次
    await nextTick()
    vi.advanceTimersByTime(1000)
    expect(onSearch, '重置后不该再自动搜一次').toHaveBeenCalledTimes(0)
  })

  it('AS-5 cancel() 只取消待执行的一次，之后改条件照常搜', async () => {
    const form = reactive({ keyword: '' })
    const onSearch = vi.fn()
    const auto = useAutoSearch(form, onSearch, { delay: 300 })

    form.keyword = 'a'
    await nextTick()
    auto.cancel()
    vi.advanceTimersByTime(1000)
    expect(onSearch).toHaveBeenCalledTimes(0)

    form.keyword = 'b'
    await nextTick()
    vi.advanceTimersByTime(300)
    expect(onSearch, 'cancel 之后的新改动必须照常搜').toHaveBeenCalledTimes(1)
  })
})

describe('Products.vue 不得再挂本地 watch（否则又退回多通道）', () => {
  it('AS-6 Products.vue 里不能出现 watch(', () => {
    // 第 86 轮把 Products.vue 的本地 500ms watch 删掉了（它与 useAutoSearch 组成双通道，
    // 同一组条件会发两次请求，第二次加载还会把刚打开的行内下拉关掉）。
    // 只靠 composable 级门禁挡不住「有人再加一条本地 watch」—— 这里钉住视图侧。
    const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/admin/views/Products.vue')
    const src = fs.readFileSync(file, 'utf8')
    expect(src, 'Products.vue 又出现了 watch( —— 输入即搜会退回多通道').not.toMatch(/\bwatch\s*\(/)
  })
})
