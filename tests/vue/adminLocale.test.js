/**
 * 管理端「当前界面语言」的唯一口径（第 86 轮 · M1）
 * =================================================
 *
 * ## 为什么要有这条
 *
 * 服务端消息降级要按**界面语言**判断：中文界面 → 保留服务端那句中文
 * （"库存不足"比通用的"操作失败"有用）；非中文界面 → 降级到 messageRaw。
 *
 * 降级有**两条**路（axios 拦截器 + fetch 补丁），两条路必须问**同一个**问题。
 *
 * ## 之前为什么对不上（M1）
 *
 *   · axios 两条路：`localStorage.getItem('admin-language')`
 *     —— 那个键**启动时从不写**（只有手动切语言才写）
 *     → 新浏览器读到 `null` → `locale !== 'zh-CN'` → **中文界面里
 *        服务端的中文报错被静默丢掉**，只剩一句英文兜底
 *   · fetch 那条路：`localStorage` 没值就回落 `i18n.global.locale.value`
 *     → i18n 初始语言是 `resolveLocale(localStorage.getItem('admin-language'))`
 *        → 默认 'zh-CN' → **中文界面里服务端原文保留**
 *
 * 同一个错误，两条路给出两种结果。
 *
 * ## 现在
 *
 * 三处（api/index.js、api/products.js、stores/admin.js）都调
 * `getAdminLocale()`（src/admin/utils/locale.js）—— 一个口径。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import { getAdminLocale } from '@admin/utils/locale.js'
import { demoteServerMessage } from '../../src/utils/serverMessageLocale.js'

const ROOT = path.resolve(__dirname, '../..')

describe('admin.locale', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('AL-1 新浏览器（没写过 admin-language）→ 中文界面', () => {
    expect(getAdminLocale()).toBe('zh-CN')
  })

  it('AL-2 中文界面下服务端的中文报错**不会被丢掉**（M1 的核心）', () => {
    const payload = { success: false, message: '库存不足' }
    demoteServerMessage(payload, getAdminLocale())
    expect(payload.message, '中文界面必须保留服务端原文').toBe('库存不足')
    expect(payload.messageRaw).toBeUndefined()
  })

  it('AL-3 切到泰文/英文后 → 服务端中文降级', () => {
    for (const locale of ['th-TH', 'en-US']) {
      localStorage.setItem('admin-language', locale)
      expect(getAdminLocale()).toBe(locale)
      const payload = { success: false, message: '库存不足' }
      demoteServerMessage(payload, getAdminLocale())
      expect(payload.message, locale + ' 界面不该再拿到中文提示').toBeUndefined()
      expect(payload.messageRaw).toBe('库存不足')
    }
  })

  it('AL-4 脏值一律回退默认语言（不能把语言机制带崩）', () => {
    localStorage.setItem('admin-language', '[object Event]')
    expect(getAdminLocale()).toBe('zh-CN')
  })

  it('AL-5 三处降级入口用的是**同一个** helper', () => {
    const files = [
      'src/admin/api/index.js',
      'src/admin/api/products.js',
      'src/admin/stores/admin.js'
    ]
    // 注释里可以写"以前是这么错的"，但**代码**里不许再直接读那个键
    const stripComments = (src) => src
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
      .split('\n')
      .map((line) => {
        const t = line.trim()
        if (t.startsWith('//')) return line.replace(/[^\n]/g, ' ')
        return line
      })
      .join('\n')

    for (const rel of files) {
      const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8')
      const src = stripComments(raw)
      expect(src, rel + ' 必须走 getAdminLocale()').toMatch(/getAdminLocale/)
      expect(src, rel + ' 不许再直接读 localStorage 的 admin-language').not.toMatch(
        /localStorage\.getItem\('admin-language'\)/
      )
    }
  })
});
