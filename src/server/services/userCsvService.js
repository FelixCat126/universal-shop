/**
 * 用户 CSV 导入 / 导出
 *
 * 为什么需要：运营手上有一份客户名单（Excel），要变成商城账号。
 * 之前只能一个一个在后台填 —— 几十个客户就是几十次表单。
 *
 * ⚠️ **密码绝不进 CSV**。
 * CSV 会躺在邮件/Excel/聊天记录里，一份泄露就是一批账号泄露。
 * 所以走"邀请流程"：
 *   1. 系统生成随机初始密码（只在导入结果里显示一次，运营线下告知）
 *   2. 账号标记 must_reset_password = true
 *   3. 用户登录后被**强制改密**（前端读这个标志位并弹改密框）
 *   4. 改完密码，标志位清掉
 *
 * 这样运营永远不接触最终密码，客户自己设。
 *
 * 其它设计沿用商品/合作方 CSV 导入：
 *   - 先预览再落库（dry_run 默认开）
 *   - 逐行报告问题
 *   - 有问题的行整批不落库
 *   - 带 id = 更新，不带 id = 新建
 */
import { Op } from 'sequelize'
import User from '../models/User.js'
import sequelize from '../config/database.js'
import { withDeadlockRetry } from '../utils/dbRetry.js'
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

/** 允许的国家区号 */
const COUNTRY_CODES = ['+86', '+66', '+60']

/** CSV 列定义（表头顺序即导出顺序） */
export const CSV_COLUMNS = [
  'id',
  'nickname',
  'username',
  'email',
  'phone',
  'country_code',
  'referral_code',
  'is_active'
]

/** 必填列 */
const REQUIRED_COLUMNS = ['nickname', 'phone']

/** 表头别名 */
const HEADER_ALIASES = {
  id: ['id', '用户id', '编号'],
  nickname: ['nickname', '昵称', '名称', '客户名称'],
  username: ['username', '用户名', '登录名'],
  email: ['email', '邮箱', '电子邮箱'],
  phone: ['phone', '手机号', '手机', '电话'],
  country_code: ['country_code', 'countrycode', '国家区号', '区号'],
  referral_code: ['referral_code', 'referralcode', '推荐码'],
  is_active: ['is_active', 'isactive', '启用', '状态']
}

/**
 * 解析用户 CSV
 * @param {Buffer} buffer
 */
export async function parseUserCsv (buffer) {
  return parseCsvTable(buffer, {
    aliases: HEADER_ALIASES,
    required: REQUIRED_COLUMNS,
    maxRows: MAX_IMPORT_ROWS,
    maxBytes: MAX_CSV_BYTES
  })
}

/**
 * 生成随机初始密码（12 位，大小写 + 数字 + 特殊字符；去掉易混字符）。
 * 去掉 0/O/1/l/I 是因为这密码要**口头/线下**告知，运营照着敲很容易敲错。
 */

/**
 * 国家区号归一：接受 "+86" 与 "86" 两种写法。
 *
 * 为什么需要：Excel 里输入 `+66` 会被存成**数字 66**（显示成 +66 是靠数字格式），
 * 另存为 CSV 时写出来的是 `66` —— 没有加号。
 * 所以解析时必须两种都认，否则运营在 Excel 里好好填的区号，到导入时全被判非法。
 */
export function normalizeCountryCode (raw) {
  if (raw === null || raw === undefined) return ''
  let s = String(raw).trim()
  if (!s) return ''
  if (!s.startsWith('+')) s = `+${s}`
  return s
}

/**
 * 校验一行
 * @returns {{values: object, errors: string[]}}
 */
export function validateUserRow (cells, existing) {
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

  // nickname（必填）
  const nickname = cells.nickname == null ? '' : String(cells.nickname).trim()
  if (!nickname) errors.push('昵称不能为空')
  else if (nickname.length > 50) errors.push('昵称过长（上限 50 字）')
  values.nickname = nickname

  // phone（必填）+ 国家区号
  const rawCc = normalizeCountryCode(cells.country_code)
  let countryCode = '+66'
  if (rawCc) {
    if (!COUNTRY_CODES.includes(rawCc)) {
      errors.push(`国家区号只能是 ${COUNTRY_CODES.join(' / ')}（也接受不带 + 的写法）`)
    } else {
      countryCode = rawCc
    }
  }
  values.country_code = countryCode

  const phone = cells.phone == null ? '' : String(cells.phone).trim()
  if (!phone) {
    errors.push('手机号不能为空')
  } else if (!/^[1-9]\d{7,14}$/.test(phone)) {
    errors.push('手机号格式不对（数字，8-15 位）')
  } else {
    // 自己不算占用（更新时手机号不变是正常的）
    const takenBy = existing?.phoneMap?.get(`${countryCode}${phone}`)
    if (takenBy && takenBy !== values.id) {
      errors.push(`手机号 ${countryCode}${phone} 已被占用`)
    }
  }
  values.phone = phone

  /**
   * username（选填；不给就按系统约定生成 country_code+phone）。
   *
   * 允许的字符集要**覆盖系统实际会产生/接受的值**：
   *   - 常规注册：country_code + phone（如 "+66812345678"）
   *   - 管理员建号：可以直接用邮箱当 username
   * 所以这里放行 @ 与 +。收得太紧会让"导出 → 改 → 再导入"这条闭环断掉
   * （导出的用户名导不回来 —— 这是很隐蔽的坑）。
   */
  const rawUsername = cells.username == null ? '' : String(cells.username).trim()
  if (rawUsername && !/^[A-Za-z0-9._@+-]{2,100}$/.test(rawUsername)) {
    errors.push('用户名只能含字母、数字、点、下划线、连字符、@ 与 +（2-100 位）')
  }
  // 用户名唯一：但**自己**不算占用（更新时用户名不变是正常的，
  // 否则"导出 → 改 → 再导入"这条闭环会断掉）
  if (rawUsername) {
    const takenBy = existing?.usernameMap?.get(rawUsername.toLowerCase())
    if (takenBy && takenBy !== values.id) {
      errors.push(`用户名「${rawUsername}」已被占用`)
    }
  }
  values.username = rawUsername || null

  // email（选填）
  const email = cells.email == null ? '' : String(cells.email).trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push('邮箱格式不对')
  } else if (email) {
    // 同理：自己不算占用（更新时邮箱不变是正常的）
    const takenBy = existing?.emailMap?.get(email.toLowerCase())
    if (takenBy && takenBy !== values.id) {
      errors.push(`邮箱 ${email} 已被占用`)
    }
  }
  values.email = email || null

  // referral_code（选填）
  const referralCode = cells.referral_code == null ? '' : String(cells.referral_code).trim()
  if (referralCode && !/^[A-Za-z0-9]{4,32}$/.test(referralCode)) {
    errors.push('推荐码只能含字母数字（4-32 位）')
  }
  values.referral_code = referralCode || null

  // is_active（默认启用）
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
 * 载入已存在的用户（用于查重）
 */
async function loadExisting () {
  const users = await User.findAll({ attributes: ['id', 'username', 'email', 'phone', 'country_code'] })
  const phoneMap = new Map()
  const emailMap = new Map()
  const usernameMap = new Map()
  const idPhoneMap = new Map()
  for (const u of users) {
    if (u.phone) {
      const key = `${u.country_code || '+66'}${u.phone}`
      phoneMap.set(key, u.id)
      idPhoneMap.set(u.id, key)
    }
    if (u.email) emailMap.set(String(u.email).toLowerCase(), u.id)
    if (u.username) usernameMap.set(String(u.username).toLowerCase(), u.id)
  }
  return { phoneMap, emailMap, usernameMap, idPhoneMap, ids: new Set(users.map(u => u.id)) }
}

/**
 * 预览：只校验不落库
 */
export async function previewUserCsv (buffer) {
  const { headers, unknownHeaders, rows } = await parseUserCsv(buffer)
  const existing = await loadExisting()

  const valid = []
  const invalid = []
  const seenPhones = new Map()
  const seenIds = new Map()

  for (const row of rows) {
    const { values, errors } = validateUserRow(row.cells, existing)

    // 同一个 id 重复 → 后面的判错（否则后者覆盖前者，静默丢数据）
    if (values.id != null) {
      if (seenIds.has(values.id)) {
        errors.push(`id ${values.id} 在文件里重复出现（第 ${seenIds.get(values.id)} 行已用过）`)
      } else {
        seenIds.set(values.id, row.rowNumber)
      }
    }
    // 文件内手机号重复
    const phoneKey = `${values.country_code}${values.phone}`
    if (values.phone) {
      if (seenPhones.has(phoneKey)) {
        errors.push(`手机号 ${phoneKey} 在文件里重复出现（第 ${seenPhones.get(phoneKey)} 行已用过）`)
      } else {
        seenPhones.set(phoneKey, row.rowNumber)
      }
    }

    const item = {
      rowNumber: row.rowNumber,
      nickname: values.nickname,
      phone: values.phone,
      id: values.id,
      errors
    }
    if (errors.length === 0) {
      valid.push({ ...item, action: values.id != null ? 'update' : 'create', values })
    } else {
      invalid.push(item)
    }
  }

  // 有 id 的行还要确认该用户确实存在
  const finalValid = []
  for (const v of valid) {
    const id = v.values.id
    if (id != null && !existing.ids.has(id)) {
      invalid.push({
        rowNumber: v.rowNumber,
        nickname: v.nickname,
        phone: v.phone,
        id,
        errors: [`id ${id} 对应的用户不存在（要新建请清空 id 列）`]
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
      nickname: v.values.nickname,
      phone: v.values.phone,
      email: v.values.email
    }))
  }
}

/**
 * 真正导入。
 *
 * 新建时：生成随机初始密码 + must_reset_password = true（用户首次登录必须改密）
 * 更新时：**不动密码**（改密码是用户自己的事，运营不该碰）
 */
export async function importUserCsv (buffer, options = {}) {
  const mode = normalizeImportMode(options.mode)
  const preview = await previewUserCsv(buffer)
  if (preview.invalidCount > 0 && mode === 'strict') {
    throw Object.assign(
      new Error(`有 ${preview.invalidCount} 行存在问题，未导入任何数据。请修正后重试`),
      { status: 400, preview }
    )
  }
  if (preview.validCount === 0) {
    throw Object.assign(new Error('没有可导入的数据行'), { status: 400, preview })
  }

  const { rows, columns } = await parseUserCsv(buffer)
  const existing = await loadExisting()

  /**
   * 文件里实际出现过的列 —— 更新时只写这些列。
   * 之前缺省值被当成"运营要清空"：删掉 is_active 列导回 →
   * **被停用的用户被重新启用**；删掉 email 列 → 邮箱被清空。
   */
  const present = new Set(columns)

  /** 预览判定为"有问题"的行 —— skip 模式下必须真的跳过 */
  const invalidRows = new Set(preview.invalid.map(r => r.rowNumber))

  /**
   * 预校验（纯函数）：在事务外先算好每行的 values/errors，
   * 以便在进入事务后第一件事就是**按用户 id 升序**预锁所有要更新的用户行，
   * 不再按 CSV 文件行序锁用户（两个 CSV 行序相反会 AB-BA 死锁）。
   */
  const preparedRows = rows.map(row => ({
    row,
    ...validateUserRow(row.cells, existing)
  }))
  const updateIds = [...new Set(
    preparedRows
      .filter(p => !invalidRows.has(p.row.rowNumber) && p.errors.length === 0 && p.values.id != null && existing.ids.has(p.values.id))
      .map(p => p.values.id)
  )].sort((a, b) => a - b)

  // 外层死锁/序列化重试：40P01/40001 由 withDeadlockRetry 整批重建事务重跑；
  // created/updated/failed 必须声明在回调内部，避免重试时叠加上一轮的半成品结果
  return await withDeadlockRetry(async () => {
    const transaction = await sequelize.transaction()
    const created = []
    const updated = []
    const failed = []
    try {
      let liveLockedIds = null
      if (updateIds.length > 0) {
        const lockedRows = await User.findAll({
          where: { id: { [Op.in]: updateIds } },
          attributes: ['id'],
          transaction,
          lock: transaction.LOCK.UPDATE,
          order: [['id', 'ASC']]
        })
        liveLockedIds = new Set(lockedRows.map(r => r.id))
      }

      for (const { row, values, errors } of preparedRows) {
        if (invalidRows.has(row.rowNumber)) continue
        if (errors.length > 0) {
          failed.push({ rowNumber: row.rowNumber, nickname: values.nickname, reason: errors.join('；') })
          continue
        }
        // 每行一个保存点：普通行级错误只回滚该行，不污染整个事务
        const sp = await sequelize.transaction({ transaction })
        let rowFailed = false
        try {
          if (values.id != null) {
            const existsNow = existing.ids.has(values.id) && (liveLockedIds ? liveLockedIds.has(values.id) : true)
            if (!existsNow) {
              failed.push({ rowNumber: row.rowNumber, nickname: values.nickname, reason: `id ${values.id} 的用户不存在` })
            } else {
              // 只写 CSV 里**出现过**的列 —— 缺省值不等于"运营要清空这一列"
              const patch = {}
              if (present.has('nickname')) patch.nickname = values.nickname
              if (present.has('email')) patch.email = values.email
              if (present.has('phone')) patch.phone = values.phone
              if (present.has('country_code')) patch.country_code = values.country_code
              if (present.has('referral_code')) patch.referral_code = values.referral_code
              if (present.has('is_active')) patch.is_active = values.is_active

              const [affected] = await User.update(
                patch,
                { where: { id: values.id }, transaction }
              )
              if (!affected) {
                failed.push({ rowNumber: row.rowNumber, nickname: values.nickname, reason: `id ${values.id} 的用户不存在` })
              } else {
                updated.push({ rowNumber: row.rowNumber, id: values.id, nickname: values.nickname })
              }
            }
          } else {
            const initialPassword = generateTemporaryPassword()
            // 用户名不给就按**系统既有约定**生成（与注册路径一致：country_code+phone）
            const username = values.username || `${values.country_code}${values.phone}`
            const user = await User.create({
              nickname: values.nickname,
              username,
              email: values.email,
              phone: values.phone,
              country_code: values.country_code,
              referral_code: values.referral_code,
              is_active: values.is_active,
              password: initialPassword,
              // 邀请流程：首次登录必须改密（用户自己设最终密码）
              must_reset_password: true
            }, { transaction })
            created.push({
              rowNumber: row.rowNumber,
              id: user.id,
              nickname: values.nickname,
              username,
              // ⚠️ 初始密码只在这里出现一次，运营要线下告知用户
              initialPassword
            })
          }
        } catch (e) {
          rowFailed = true
          await sp.rollback().catch(() => {})
          // 死锁（40P01）/ 序列化失败（40001）不能当普通“行数据错误”吞进 failed：
          // 上抛给外层整批回滚，由 withDeadlockRetry 重建事务重试
          const pgCode = e?.parent?.code || e?.original?.code || e?.code
          if (pgCode === '40P01' || pgCode === '40001') throw e
          failed.push({ rowNumber: row.rowNumber, nickname: values.nickname, reason: e.message })
        }
        if (!rowFailed) {
          await sp.commit().catch(() => {})
        }
      }

      /**
       * strict 模式：**有失败行就整批不落库**（与模式承诺一致）。
       */
      if (mode === 'strict' && failed.length > 0) {
        await transaction.rollback().catch(() => {})
        throw Object.assign(
          new Error(`导入过程中有 ${failed.length} 行失败，已整批回滚，未导入任何数据`),
          { status: 400, preview: { ...preview, failed } }
        )
      }
      await transaction.commit()

      const skipped = mode === 'skip' ? preview.invalid : []
      return {
        mode,
        createdCount: created.length,
        updatedCount: updated.length,
        failedCount: failed.length + skipped.length,
        created,
        updated,
        failed,
        skipped
      }
    } catch (e) {
      // 任何未预期的异常（含死锁重试耗尽）→ 整批回滚，不留半截数据
      await transaction.rollback().catch(() => {})
      throw e
    }
  }, { label: 'importUserCsv' })
}

/**
 * 导出用户为 CSV 文本（含 BOM）
 */
/**
 * 用户 CSV 导出的行数上限（与同步导出同一口径）。
 *
 * 之前是**无上限全表读进内存**（还把 password_hash 一并载入）→
 * 20 万行时峰值内存 1GB+，配合限流可被反复触发 OOM。
 * 订单导出早就改成"分批 keyset 游标 + 流式写出"，这两处漏了。
 */
const CSV_EXPORT_ROW_LIMIT = 50000

export async function exportUsersCsv () {
  const users = await User.findAll({
    // 只取要导出的列：password_hash 等敏感列根本不必进内存
    attributes: ['id', 'nickname', 'username', 'email', 'phone', 'country_code', 'referral_code', 'is_active'],
    order: [['id', 'ASC']],
    limit: CSV_EXPORT_ROW_LIMIT
  })
  const lines = [CSV_COLUMNS.join(',')]
  for (const u of users) {
    const raw = u.toJSON()
    lines.push(CSV_COLUMNS.map(col => {
      switch (col) {
      case 'id': return String(raw.id ?? '')
      case 'nickname': return csvCell(raw.nickname)
      case 'username': return csvCell(raw.username)
      case 'email': return csvCell(raw.email)
      case 'phone': return csvCell(raw.phone)
      case 'country_code': return csvCell(raw.country_code)
      case 'referral_code': return csvCell(raw.referral_code)
      case 'is_active': return raw.is_active ? 'true' : 'false'
      default: return ''
      }
    }).join(','))
  }
  return '﻿' + lines.join('\r\n')
}

