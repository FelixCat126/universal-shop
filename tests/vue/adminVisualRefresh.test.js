/**
 * R178-R182 管理端视觉门禁。
 *
 * 只检查模板结构与共享 CSS，不连接数据库、不执行业务请求。
 * CSS 用 PostCSS 解析，避免靠整段字符串匹配造成假绿。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'

const ROOT = path.resolve(__dirname, '../..')
const ADMIN = path.join(ROOT, 'src/admin')
const css = fs.readFileSync(path.join(ADMIN, 'styles/admin-ui-overrides.css'), 'utf8')
const cssRoot = postcss.parse(css)

function rulesMatching (selectorFragment, media) {
  const matches = []
  cssRoot.walkRules(rule => {
    if (!rule.selector.includes(selectorFragment)) return
    if (media) {
      let parent = rule.parent
      while (parent && parent.type !== 'atrule') parent = parent.parent
      if (!parent || parent.name !== 'media' || parent.params !== media) return
    }
    matches.push(rule)
  })
  return matches
}

function declarationValues (selectorFragment, property, media) {
  return rulesMatching(selectorFragment, media).flatMap(rule =>
    rule.nodes
      .filter(node => node.type === 'decl' && node.prop === property)
      .map(node => `${node.value}${node.important ? ' !important' : ''}`)
  )
}

function expectDeclaration (selectorFragment, property, value, media) {
  const values = declarationValues(selectorFragment, property, media)
  expect(
    values,
    `${media ? `${media} ` : ''}${selectorFragment} 的 ${property} 应包含 ${value}，实际：${values.join(', ') || '未声明'}`
  ).toContain(value)
}

describe('R178 Dashboard 经营数据优先', () => {
  const source = fs.readFileSync(path.join(ADMIN, 'views/Dashboard.vue'), 'utf8')
  const template = source.slice(0, source.lastIndexOf('</template>'))

  it('今日订单/营收、累计 KPI 与趋势图都先于系统巡检，且巡检内容保留', () => {
    const sections = ['todo-section', 'stats-section', 'charts-section', 'health-section']
    const positions = sections.map(name => template.indexOf(`class="${name}"`))
    expect(positions.every(position => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(template).toContain('t(\'dashboard.todayOrders\')')
    expect(template).toContain('t(\'dashboard.todayAmount\')')
    expect(template).toContain('v-for="c in healthCheck.checks"')
    expect(template).toContain('healthCheck.stale')
  })

  it('KPI、趋势图和巡检卡共享同一边框/圆角/阴影规则', () => {
    expect(source).toMatch(/\.stats-card,\s*\.chart-card,\s*\.health-card\s*\{/)
    expect(source).toContain('border-radius: var(--admin-card-radius, 12px)')
    expect(source).toContain('box-shadow: var(--admin-card-shadow,')
  })
})

describe('R179 筛选区共享 grid 与响应式节奏', () => {
  it('普通列表和日志筛选都使用 grid，标签与按钮位置统一', () => {
    expectDeclaration('.search-form', 'display', 'grid')
    expectDeclaration('.search-form', 'grid-template-columns', 'repeat(auto-fit, minmax(180px, 1fr))')
    expectDeclaration('.filter-form .el-row', 'display', 'grid')
    expectDeclaration('.el-form-item__label', 'font-size', '13px')
    expectDeclaration('.el-form-item:last-child > .el-form-item__content', 'justify-content', 'flex-end')
    expectDeclaration(':is(.search-form, .filters) > .el-form-item', 'flex-direction', 'column')
    expectDeclaration('.search-form', 'grid-column', '1 / -1', '(min-width: 768px) and (max-width: 1200px)')
    expectDeclaration('.filter-actions', 'gap', '8px')
  })

  it('小屏改为单列、全宽控件，主内容留白同步收紧', () => {
    expectDeclaration('.search-form', 'grid-template-columns', 'minmax(0, 1fr)', '(max-width: 767px)')
    expectDeclaration('.search-form', 'width', '100% !important', '(max-width: 767px)')
    expectDeclaration('.filter-form .el-col', 'grid-column', '1 / -1', '(max-width: 767px)')

    const layout = fs.readFileSync(path.join(ADMIN, 'components/Layout.vue'), 'utf8')
    expect(layout).toMatch(/@media \(max-width: 767px\)\s*\{[\s\S]*?\.main-content\s*\{\s*padding: 12px;/)
  })
})

describe('R180 表格可读性', () => {
  it('统一行高、stripe/hover、状态 tag 与操作列', () => {
    expectDeclaration('.el-table .el-table__cell', 'padding', '10px 0')
    expectDeclaration('.el-table .cell', 'line-height', '20px')
    expectDeclaration('.el-table', '--el-fill-color-lighter', '#f8fafc')
    expectDeclaration('.el-table', '--el-table-row-hover-bg-color', '#eef4ff')
    expectDeclaration('.el-table .el-tag--success', 'background-color', '#f0fdf4')
    expectDeclaration('.el-table .el-tag--danger', 'color', '#b91c1c')
    expectDeclaration('.col-actions .cell', 'min-height', '28px')
  })

  it('列表容器使用共享轻边框和轻阴影', () => {
    expectDeclaration('.table-section > .el-card', 'border', '1px solid var(--admin-card-border)')
    expectDeclaration('.table-section > .el-card', 'box-shadow', 'var(--admin-card-shadow)')
    expectDeclaration('html body', '--admin-card-shadow', '0 2px 8px rgba(15, 23, 42, 0.045)')
  })
})

describe('R181 七个管理列表分页器视觉统一', () => {
  const stablePaginationPages = [
    'Orders.vue',
    'AfterSales.vue',
    'OperationLogs.vue',
    'AuditLogs.vue',
    'PaymentReconciliation.vue',
    'PartnerOrders.vue',
    'Partners.vue'
  ]

  it('页码、上下页、total、禁用态、焦点与移动热区都有共享规范', () => {
    expectDeclaration('.el-pagination__total', 'font-size', '12px')
    expectDeclaration('.el-pagination__total', 'margin-right', 'auto')
    expectDeclaration('.el-pagination .el-pager li', 'min-width', '32px')
    expectDeclaration('.el-pagination .el-pager li.is-active', 'background-color', '#2563eb')
    expectDeclaration('.el-pagination .el-pager li.is-disabled', 'cursor', 'not-allowed')
    expectDeclaration('.el-pagination .el-pager li:focus-visible', 'outline', '2px solid #2563eb')
    expectDeclaration('.el-pagination .el-pager li', 'min-width', '36px', '(max-width: 767px)')
  })

  it('七个刚修复的列表仍由独立 totalPages 驱动 page-count', () => {
    for (const file of stablePaginationPages) {
      const source = fs.readFileSync(path.join(ADMIN, 'views', file), 'utf8')
      expect(source, `${file} 丢失稳定 page-count`).toContain(':page-count="pagination.totalPages"')
      expect(source, `${file} 丢失 totalPages 状态`).toMatch(/totalPages\s*:/)
    }
    expect(stablePaginationPages).toHaveLength(7)
  })
})

describe('R189 窄屏订单详情可读且可操作', () => {
  const source = fs.readFileSync(path.join(ADMIN, 'views/Orders.vue'), 'utf8')

  it('详情列与描述改单列，长单号允许折行', () => {
    expect(source).toContain('.order-detail-container .detail-row > .el-col')
    expect(source).toContain('width: 100% !important')
    expect(source).toContain('.order-detail-dialog .el-descriptions__label')
    expect(source).toContain('overflow-wrap: anywhere')
  })

  it('时间线区域横滑，底部操作区有独立白底且控件全宽', () => {
    expect(source).toContain('order-timeline-scroll')
    expect(source).toContain('min-width: 540px')
    expect(source).toContain('box-shadow: 0 -6px 16px rgba(15, 23, 42, 0.08)')
    expect(source).toContain('.order-detail-dialog .el-dialog__footer .el-button')
  })
})

describe('R188 窄屏 KPI 不截数字、不逐字竖排', () => {
  it('Dashboard 金额允许换行且不被 ellipsis 截断', () => {
    const source = fs.readFileSync(path.join(ADMIN, 'views/Dashboard.vue'), 'utf8')
    expect(source).toContain('white-space: normal')
    expect(source).toContain('overflow-wrap: anywhere')
    expect(source).toContain('font-size: clamp(18px, 5.2vw, 24px)')
    const statsValue = source.match(/\.stats-value\s*\{[^}]*\}/)?.[0] || ''
    expect(statsValue).not.toContain('text-overflow: ellipsis;')
  })

  it('Orders KPI 改为窄屏两列，图标不再绝对定位压字', () => {
    const source = fs.readFileSync(path.join(ADMIN, 'views/Orders.vue'), 'utf8')
    expect(source).toContain('class="order-stats-grid"')
    expect(source).toMatch(/@media \(max-width: 768px\)[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/)
    expect(source).toMatch(/\.order-stats-grid \.stats-icon\s*\{[^}]*position: static;/)
    expect(source).toContain('font-size: clamp(14px, 4.6vw, 28px)')
  })
})

describe('R182 Element Plus 弹窗统一且兼容小屏', () => {
  it('统一圆角/阴影/header/body/footer/表单与危险按钮层级', () => {
    expectDeclaration('.el-dialog:not(.is-fullscreen)', 'border-radius', '14px')
    expectDeclaration('.el-dialog:not(.is-fullscreen)', 'box-shadow', '0 24px 64px rgba(15, 23, 42, 0.2)')
    expectDeclaration('.el-dialog:not(.is-fullscreen) > .el-dialog__header', 'border-bottom', '1px solid #edf1f5')
    expectDeclaration('.el-dialog:not(.is-fullscreen) > .el-dialog__body', 'overflow-y', 'auto')
    expectDeclaration('.el-dialog:not(.is-fullscreen) > .el-dialog__footer', 'display', 'flex')
    expectDeclaration('.el-dialog__body .el-form-item', 'margin-bottom', '18px')
    expectDeclaration('.el-dialog__footer .el-button--danger:not(.is-link):not(.is-text)', 'color', '#b91c1c')
  })

  it('R206 小屏限制弹窗尺寸并将底部按钮热区扩大到 44px', () => {
    expectDeclaration('.el-dialog:not(.is-fullscreen)', 'max-width', 'calc(100vw - 24px)', '(max-width: 767px)')
    expectDeclaration('.el-dialog:not(.is-fullscreen)', '--el-dialog-margin-top', '16px !important', '(max-width: 767px)')
    expectDeclaration('.el-dialog__footer .el-button', 'min-height', '44px', '(max-width: 767px)')
  })
})

describe('R190 商品创建弹窗小屏单列', () => {
  it('半宽 el-col 在移动端重置为全宽，状态 radio 可换行', () => {
    const source = fs.readFileSync(path.join(ADMIN, 'views/Products.vue'), 'utf8')
    expect(source).toContain('.product-dialog .form-row > .el-col')
    expect(source).toContain('width: 100% !important')
    expect(source).toContain('.product-dialog .el-radio-group')
    expect(source).toContain('flex-wrap: wrap')
  })
})
