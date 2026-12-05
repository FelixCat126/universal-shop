/**
 * 合作方（批发客户）CSV 导入 / 导出
 *
 * 为什么需要：合作方开户是**成批**的 —— 一家经销商一次给十几条门店/联系人信息，
 * 运营一个一个在后台填，既慢又容易填错（折扣、账号类型、登录名）。
 *
 * 与商品 CSV 导入同一套设计：
 *   - **先预览再落库**（dry_run 默认开），逐行报告问题
 *   - 有问题的行整批不落库（半截导入比不导入更糟）
 *   - 带 id 的行 = 更新，不带 id 的行 = 新建
 *
 * 一个安全上的取舍：**密码不参与导入**。
 * 合作方的初始密码让运营在 CSV 里写明文 → 密码会躺在邮件/Excel/聊天记录里。
 * 改成：导入时生成**随机初始密码**并在预览里明确告知（且只显示一次），
 * 运营拿到后线下告知对方；对方首次登录后可自行修改。
 */
import Partner from '../models/Partner.js'
import { parseCsvTable, normalizeImportMode } from '../utils/csvTable.js'

// 兼容旧引用：导入模式的归一已收敛到 utils/csvTable.js（三个服务原本各有一份逐字相同的拷贝），
// 这里继续转发，外部 import 路径不用改。
export { IMPORT_MODES, normalizeImportMode } from '../utils/csvTable.js'
import { generateTemporaryPassword } from '../utils/temporaryPassword.js'
import { csvCell } from '../utils/csvExporter.js'

/** 一次最多导入多少行 */
export const MAX_IMPORT_ROWS = 500
/** 文件大小上限 */
export const MAX_CSV_BYTES = 5 * 1024 * 1024

/** 账号类别 */
const ACCOUNT_KINDS = ['dealer', 'agent']

/** CSV 列定义（表头顺序即导出顺序） */
export const CSV_COLUMNS = [
  'id',
  'login',
  'display_name',
  'account_kind',
  'discount_percent',
  'is_active'
]

/** 必填列 */
const REQUIRED_COLUMNS = ['login']

/** 表头别名 */
const HEADER_ALIASES = {
  id: ['id', '合作方id', '编号'],
  login: ['login', '登录名', '登录账号', '账号', '用户名'],
  display_name: ['display_name', 'displayname', '名称', '商家名称', '客户名称'],
  account_kind: ['account_kind', 'accountkind', '账号类别', '类型', '客户类型'],
  // '折扣%' —— 异步导出任务的表头，之前别名表里没有 →
  // 该列不被识别 → values.discount_percent 缺省 0 → **合作方折扣被写成 0**
  discount_percent: ['discount_percent', 'discountpercent', '折扣', '折扣百分比', '折扣%', '折扣（%）'],
  is_active: ['is_active', 'isactive', '启用', '状态', '是否启用']
}

/**
 * 解析合作方 CSV
 * @param {Buffer} buffer
 */
export async function parsePartnerCsv (buffer) {
  return parseCsvTable(buffer, {
    aliases: HEADER_ALIASES,
    required: REQUIRED_COLUMNS,
    maxRows: MAX_IMPORT_ROWS,
    maxBytes: MAX_CSV_BYTES
  })
}


/**
 * 校验一行
 *
 * @param {object} cells 这一行的单元格
 * @param {{loginMap?: Map<string, number>}} [existing] 已存在的登录名（小写 → id）
 *   与 validateUserRow 的 existing（usernameMap / phoneMap）同一口径：
 *   唯一性判断放在**行校验里**，而不是散在调用方 ——
 *   之前这里声明了参数却不用，判重留在调用方，漏一处就是一条脏数据入库。
 * @returns {{values: object, errors: string[]}}
 */
export function validatePartnerRow (cells, existing) {
  const errors = []
  const values = {}

  // id
  const rawId = cells.id
  let id = null
  if (rawId !== null && rawId !== undefined && String(rawId).trim() !== '') {
    const n = Number(String(rawId).trim())
    if (!Number.isInteger(n) || n < 1) errors.push('id 必须是正整数')
    else id = n
  }
  values.id = id

  // login
  const login = cells.login == null ? '' : String(cells.login).trim()
  if (!login) {
    errors.push('登录名不能为空')
  } else if (login.length > 100) {
    errors.push('登录名过长（上限 100 字符）')
  } else if (!/^[A-Za-z0-9._-]+$/.test(login)) {
    errors.push('登录名只能含字母、数字、点、下划线和连字符')
  } else {
    // 登录名唯一：但**自己**不算占用（更新时登录名不变是正常的，
    // 否则"导出 → 改 → 再导入"这条闭环会断掉）
    const takenBy = existing?.loginMap?.get(login.toLowerCase())
    if (takenBy && takenBy !== values.id) {
      errors.push(`登录名「${login}」已被占用`)
    }
  }
  values.login = login

  const displayName = cells.display_name == null ? '' : String(cells.display_name).trim()
  if (displayName.length > 100) errors.push('商家名称过长（上限 100 字符）')
  values.display_name = displayName || null

  // account_kind
  const rawKind = cells.account_kind == null ? '' : String(cells.account_kind).trim().toLowerCase()
  let accountKind = 'dealer'
  if (rawKind) {
    if (!ACCOUNT_KINDS.includes(rawKind)) {
      errors.push(`账号类别只能是 ${ACCOUNT_KINDS.join(' / ')}`)
    } else {
      accountKind = rawKind
    }
  }
  values.account_kind = accountKind

  // discount_percent：0-100 的数字
  const rawDiscount = cells.discount_percent
  const discount = (rawDiscount === null || rawDiscount === undefined || rawDiscount === '') ? 0 : Number(rawDiscount)
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
    errors.push('折扣必须是 0-100 之间的数字')
  } else {
    values.discount_percent = Math.round(discount * 100) / 100
  }

  // is_active：默认启用
  const rawActive = cells.is_active
  let isActive = true
  if (rawActive !== null && rawActive !== undefined && String(rawActive).trim() !== '') {
    const v = String(rawActive).trim().toLowerCase()
    if (['1', 'true', 'yes', 'y', '是', '启用'].includes(v)) isActive = true
    else if (['0', 'false', 'no', 'n', '否', '停用'].includes(v)) isActive = false
    else errors.push(`启用状态无法识别：${rawActive}`)
  }
  values.is_active = isActive

  return { values, errors }
}

/**
 * 已存在的合作方：登录名（小写 → id）与 id 集合。
 *
 * 预览与真正导入都要用同一份口径（否则"预览说没问题、真导入才炸"）。
 */
async function loadExistingLogins () {
  const existing = await Partner.findAll({ attributes: ['id', 'login'] })
  return {
    loginMap: new Map(existing.map(p => [String(p.login).toLowerCase(), p.id])),
    ids: new Set(existing.map(p => p.id))
  }
}

/**
 * 预览：只校验不落库
 */
export async function previewPartnerCsv (buffer) {
  const { headers, unknownHeaders, rows } = await parsePartnerCsv(buffer)

  // 已存在的登录名（新建时重名要报错；更新时按 id 判定）
  const { loginMap, ids: existingIds } = await loadExistingLogins()

  const valid = []
  const invalid = []
  const seenLogins = new Map()
  const seenIds = new Map()

  for (const row of rows) {
    const { values, errors } = validatePartnerRow(row.cells, { loginMap })

    // 同一个登录名在文件里出现多次 → 后面的判错（否则后者会覆盖前者，静默丢数据）
    if (values.login) {
      const key = values.login.toLowerCase()
      if (seenLogins.has(key)) {
        errors.push(`登录名「${values.login}」在文件里重复出现（第 ${seenLogins.get(key)} 行已用过）`)
      } else {
        seenLogins.set(key, row.rowNumber)
      }
    }
    // 同一个 id 重复 → 后面的判错
    if (values.id != null) {
      if (seenIds.has(values.id)) {
        errors.push(`id ${values.id} 在文件里重复出现（第 ${seenIds.get(values.id)} 行已用过）`)
      } else {
        seenIds.set(values.id, row.rowNumber)
      }
    }

    const item = {
      rowNumber: row.rowNumber,
      login: values.login,
      display_name: values.display_name,
      id: values.id,
      errors
    }
    if (errors.length === 0) {
      valid.push({
        ...item,
        action: values.id != null ? 'update' : 'create',
        values
      })
    } else {
      invalid.push(item)
    }
  }

  // 有 id 的行还要确认该合作方确实存在
  const ids = valid.map(v => v.values.id).filter(v => v != null)
  const finalValid = []
  for (const v of valid) {
    const id = v.values.id
    if (id != null && !existingIds.has(id)) {
      invalid.push({
        rowNumber: v.rowNumber,
        login: v.login,
        display_name: v.display_name,
        id,
        errors: [`id ${id} 对应的合作方不存在（要新建请清空 id 列）`]
      })
    } else {
      finalValid.push(v)
    }
  }

  return {
    totalRows: rows.length,
    validCount: finalValid.length,
    invalidCount: invalid.length,
    createCount: finalValid.filter(v => v.action === 'create').length,
    updateCount: finalValid.filter(v => v.action === 'update').length,
    headers: headers.filter(Boolean),
    unknownHeaders,
    invalid,
    valid: finalValid.map(v => ({
      rowNumber: v.rowNumber,
      action: v.action,
      login: v.values.login,
      display_name: v.values.display_name,
      account_kind: v.values.account_kind,
      discount_percent: v.values.discount_percent
    }))
  }
}

/**
 * 真正导入。
 *
 * 新建时生成**随机初始密码**（不写在 CSV 里），结果在返回值里给出 ——
 * 运营看到后线下告知合作方，首次登录后自行修改。
 */
export async function importPartnerCsv (buffer, options = {}) {
  const mode = normalizeImportMode(options.mode)
  const preview = await previewPartnerCsv(buffer)
  if (preview.invalidCount > 0 && mode === 'strict') {
    throw Object.assign(
      new Error(`有 ${preview.invalidCount} 行存在问题，未导入任何数据。请修正后重试`),
      { status: 400, preview }
    )
  }
  if (preview.validCount === 0) {
    throw Object.assign(new Error('没有可导入的数据行'), { status: 400, preview })
  }

  const { rows, columns } = await parsePartnerCsv(buffer)
  const { loginMap, ids: existingIds } = await loadExistingLogins()

  /**
   * 文件里实际出现过的列 —— 更新时只写这些列。
   * 缺省值（dealer / 0 / true）只在"运营真的要改成这个值"时才是意图，
   * 不能因为 CSV 里没这一列就把库里的现值抹掉
   * （之前删掉 is_active 列导回 → **被停用的合作方被重新启用**、折扣被清零）。
   */
  const present = new Set(columns)

  /**
   * 预览判定为"有问题"的行 —— skip 模式下必须真的跳过。
   * 之前这些行照样落库（同一 id 在文件里重复 → 后者覆盖前者），
   * 报告却说"已跳过"，既覆盖了数据又报告成跳过。
   */
  const invalidRows = new Set(preview.invalid.map(r => r.rowNumber))

  const created = []
  const updated = []
  const failed = []

  for (const row of rows) {
    if (invalidRows.has(row.rowNumber)) continue
    const { values, errors } = validatePartnerRow(row.cells, { loginMap })
    if (errors.length > 0) {
      failed.push({ rowNumber: row.rowNumber, login: values.login, reason: errors.join('；') })
      continue
    }
    try {
      if (values.id != null) {
        if (!existingIds.has(values.id)) {
          failed.push({ rowNumber: row.rowNumber, login: values.login, reason: `id ${values.id} 的合作方不存在` })
          continue
        }
        const patch = {}
        if (present.has('display_name')) patch.display_name = values.display_name
        if (present.has('account_kind')) patch.account_kind = values.account_kind
        if (present.has('discount_percent')) patch.discount_percent = values.discount_percent
        if (present.has('is_active')) patch.is_active = values.is_active

        const [affected] = await Partner.update(
          patch,
          { where: { id: values.id } }
        )
        if (!affected) {
          failed.push({ rowNumber: row.rowNumber, login: values.login, reason: `id ${values.id} 的合作方不存在` })
        } else {
          updated.push({ rowNumber: row.rowNumber, id: values.id, login: values.login })
        }
      } else {
        const initialPassword = generateTemporaryPassword()
        const partner = await Partner.create({
          login: values.login,
          password: initialPassword,
          display_name: values.display_name,
          account_kind: values.account_kind,
          discount_percent: values.discount_percent,
          is_active: values.is_active,
          // 初始密码是运营线下告知的临时口令 —— 首次登录必须改密
          must_reset_password: true
        })
        created.push({
          rowNumber: row.rowNumber,
          id: partner.id,
          login: values.login,
          // ⚠️ 初始密码只在这里出现一次，运营要线下告知合作方
          initialPassword
        })
      }
    } catch (e) {
      failed.push({ rowNumber: row.rowNumber, login: values.login, reason: e.message })
    }
  }

  const skipped = mode === 'skip' ? preview.invalid : []
  return {
    mode,
    createdCount: created.length,
    updatedCount: updated.length,
    failedCount: failed.length + skipped.length,
    created,
    updated,
    failed,
    // skip 模式下"有问题被跳过"的行（strict 模式下这里恒为空）
    skipped
  }
}

/**
 * 导出合作方为 CSV 文本（含 BOM）
 */
/**
 * 合作方 CSV 导出的行数上限（与同步导出、用户导出同一口径）。
 * 之前是无上限全表读进内存 → 20 万行时峰值 1GB+，可被反复触发 OOM。
 */
const CSV_EXPORT_ROW_LIMIT = 50000

export async function exportPartnersCsv () {
  const partners = await Partner.findAll({
    // 只取要导出的列（password_hash 不进内存）
    attributes: ['id', 'login', 'display_name', 'account_kind', 'discount_percent', 'is_active'],
    order: [['id', 'ASC']],
    limit: CSV_EXPORT_ROW_LIMIT
  })
  const lines = [CSV_COLUMNS.join(',')]
  for (const p of partners) {
    const raw = p.toJSON()
    lines.push(CSV_COLUMNS.map(col => {
      switch (col) {
        case 'id': return String(raw.id ?? '')
        case 'login': return csvCell(raw.login)
        case 'display_name': return csvCell(raw.display_name)
        case 'account_kind': return csvCell(raw.account_kind)
        case 'discount_percent': return raw.discount_percent == null ? '' : String(raw.discount_percent)
        case 'is_active': return raw.is_active ? 'true' : 'false'
        default: return ''
      }
    }).join(','))
  }
  return '﻿' + lines.join('\r\n')
}

