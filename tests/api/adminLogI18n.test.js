/**
 * 日志动作 / 事件的 i18n 覆盖（第 97 轮）
 * ======================================
 *
 * ## 为什么要有
 *
 * 操作日志的「操作」列与行为审计的「事件」列长期露英文：
 *   - 操作日志：i18n 只覆盖 27/53 个动作，缺的回退成 `action.replace(/_/g, ' ')`；
 *   - 行为审计：事件列**完全没有** i18n，直接显示 `user.login.fail` 这种原始串；
 *   - 操作日志的筛选下拉只有 login/create/update/delete 四个**假选项**（真实值是
 *     `create_partner` 这种完整值，选了也筛不到）。
 *
 * ## 这里守什么
 *
 *   LG-1 代码里每个 `logOperation('动作', '资源')` 的动作，三语 i18n 都要有词条
 *   LG-2 代码里每个 `logOperation` 的资源，三语 i18n 都要有词条
 *   LG-3 代码里每个 `event: '...'`（行为审计），三语 i18n 都要有词条
 *   LG-4 下拉常量（constants/logFilters.js）必须覆盖代码里的全部取值
 *   LG-5 行为审计的主体类型下拉必须覆盖全部 actor_type（含 admin）
 *   LG-6 行为审计的资源下拉与三语 i18n 必须覆盖代码里的全部 resource
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zh from '../../src/admin/i18n/zh-CN.js'
import en from '../../src/admin/i18n/en-US.js'
import th from '../../src/admin/i18n/th-TH.js'
import {
  OPERATION_ACTIONS,
  OPERATION_RESOURCES,
  AUDIT_EVENTS,
  AUDIT_ACTOR_TYPES,
  AUDIT_RESOURCES
} from '../../src/admin/constants/logFilters.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const LANGS = { 'zh-CN': zh, 'en-US': en, 'th-TH': th }

function walk (dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  )
}

function scanServer () {
  const files = walk(path.join(ROOT, 'src/server')).filter(f => f.endsWith('.js'))
  const actions = new Set()
  const resources = new Set()
  const events = new Set()
  const auditResources = new Set()
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8')
    for (const m of src.matchAll(/logOperation\(\s*'([^']+)'\s*,\s*'([^']+)'/g)) {
      actions.add(m[1])
      resources.add(m[2])
    }
    /**
     * 事件名（第 98 轮修扫描盲区）：
     *
     * 原来只匹配 `event: '字面量'`，**看不见三元表达式**：
     *   `event: isGuestOrder ? 'order.create.guest' : 'order.create'`
     *   `event: affected === 1 ? 'partner_order.payment.confirm' : '...idempotent_hit'`
     * 结果「用户下单 / 游客下单 / 合作方支付确认」这四个**最关键的事件**
     * 既不在下拉里也没有 i18n —— 审计员按事件根本筛不到「下单」，门禁却是绿的。
     *
     * 现在取每个 `event:` 之后一小段窗口里**所有带点的字面量**（事件名一定带点）。
     */
    for (const m of src.matchAll(/event:/g)) {
      const win = src.slice(m.index, m.index + 300)
      for (const s of win.matchAll(/'([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)'/g)) events.add(s[1])
    }
    // 行为审计写入点里的 resource（只扫提到 AuditLog 的文件，避免把别的 resource 混进来）
    if (src.includes('AuditLog')) {
      for (const m of src.matchAll(/resource:\s*'([a-z0-9_]+)'/g)) auditResources.add(m[1])
    }
  }
  return {
    actions: [...actions].sort(),
    resources: [...resources].sort(),
    events: [...events].sort(),
    auditResources: [...auditResources].sort()
  }
}

const scanned = scanServer()

describe('日志动作 / 事件的 i18n 覆盖', () => {
  it('LG-1 每个 logOperation 动作，三语 i18n 都要有词条', () => {
    const missing = []
    for (const [name, dict] of Object.entries(LANGS)) {
      for (const a of scanned.actions) {
        if (!dict.operationLogs?.actions?.[a]) missing.push(name + ' 缺 operationLogs.actions.' + a)
      }
    }
    expect(missing, '这些动作在界面上会露英文：\n' + missing.join('\n')).toEqual([])
  })

  it('LG-2 每个 logOperation 资源，三语 i18n 都要有词条', () => {
    const missing = []
    for (const [name, dict] of Object.entries(LANGS)) {
      for (const r of scanned.resources) {
        if (!dict.operationLogs?.resources?.[r]) missing.push(name + ' 缺 operationLogs.resources.' + r)
      }
    }
    expect(missing, '这些资源在界面上会露英文：\n' + missing.join('\n')).toEqual([])
  })

  it('LG-3 每个行为审计事件，三语 i18n 都要有词条', () => {
    const missing = []
    for (const [name, dict] of Object.entries(LANGS)) {
      for (const e of scanned.events) {
        if (!dict.auditLogs?.events?.[e]) missing.push(name + ' 缺 auditLogs.events.' + e)
      }
    }
    expect(missing, '这些事件在界面上会露英文：\n' + missing.join('\n')).toEqual([])
  })

  it('LG-4 下拉常量必须覆盖代码里的全部取值', () => {
    expect(scanned.actions.filter(a => !OPERATION_ACTIONS.includes(a)), '操作类型下拉缺这些值').toEqual([])
    expect(scanned.resources.filter(r => !OPERATION_RESOURCES.includes(r)), '资源类型下拉缺这些值').toEqual([])
    expect(scanned.events.filter(e => !AUDIT_EVENTS.includes(e)), '事件下拉缺这些值').toEqual([])
  })

  it('LG-6 行为审计资源下拉与三语 i18n 必须覆盖代码里的全部 resource', () => {
    expect(
      scanned.auditResources.filter(r => !AUDIT_RESOURCES.includes(r)),
      '资源下拉缺这些值 —— 运营只能靠猜，猜错就一条都筛不出来'
    ).toEqual([])
    const missing = []
    for (const [name, dict] of Object.entries(LANGS)) {
      for (const r of scanned.auditResources) {
        if (!dict.auditLogs?.resources?.[r]) missing.push(name + ' 缺 auditLogs.resources.' + r)
      }
    }
    expect(missing, '这些资源在界面上会露英文：\n' + missing.join('\n')).toEqual([])
  })

  it('LG-5 行为审计主体类型下拉必须覆盖全部 actor_type（含 admin）', () => {
    for (const t of ['user', 'partner', 'admin', 'system', 'anonymous']) {
      expect(AUDIT_ACTOR_TYPES, '主体类型下拉缺 ' + t).toContain(t)
    }
    for (const [name, dict] of Object.entries(LANGS)) {
      expect(dict.auditLogs?.actorAdmin, name + ' 缺 auditLogs.actorAdmin').toBeTruthy()
    }
  })
})
