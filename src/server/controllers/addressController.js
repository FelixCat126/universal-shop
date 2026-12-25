import Address from '../models/Address.js'
import User from '../models/User.js'
import sequelize from '../config/database.js'
import { createUserAddress } from '../services/addressService.js'
import { logger } from '../utils/logger.js'
import { parseId } from '../utils/params.js'
import { respondDbError } from '../utils/dbInputError.js'
import { normalizeAddressType, isValidAddressType } from '../constants/addressType.js'

/**
 * 锁住用户行：把"这个用户的地址默认项"相关操作**串行化**。
 *
 * 为什么需要：设默认是「先把该用户所有地址清成非默认，再把目标设为默认」两步。
 * 两个设备同时操作（双击 / 两台手机）会交错：
 *   T1 清理全部 → T1 设 A → T2 清理全部（把 A 又清掉）→ T2 设 B
 * 结果可能是**两个默认地址**，或者**一个默认都没有**
 * （实测 60 轮并发里 4 轮出现"没有默认地址"—— 用户的默认地址凭空消失，
 *   结算页的地址也跟着变空）。
 *
 * 锁**用户行**而不是地址行：地址行之间没有父子关系，
 * 锁地址行挡不住"清理全部"那一步（它更新的是该用户的**所有**地址行）。
 * 合作方地址那边就是这么做的（锁 Partner 行）。
 *
 * 加锁顺序：先用户行、后地址行 —— 全流程一致，不会自锁。
 */
async function lockUserAddressScope (transaction, userId) {
  if (!userId) return
  await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })
}

/**
 * 地址字段长度上限（对齐 Address 模型列宽与 createOrderSchema 的 detail_address=300）。
 *
 * 为什么 detail_address 限制 300：下单传 address_id 时，控制器用 full_address + 邮编
 * 重拼订单 delivery_address，绕过 createOrderSchema 的 max(500)。省市区各 50 + 详细 300
 * 拼出来最多约 464 字符，确保后续超时清扫写对账台账时长度始终在合理范围内。
 */
function validateRetailAddressLengths ({ contact_name, contact_phone, province, city, district, detail_address, postal_code }) {
  const limits = [
    ['contact_name', contact_name, 100, '收货人姓名'],
    ['contact_phone', contact_phone, 20, '联系电话'],
    ['province', province, 50, '省份'],
    ['city', city, 50, '城市'],
    ['district', district, 50, '区县'],
    ['detail_address', detail_address, 300, '详细地址'],
    ['postal_code', postal_code, 10, '邮政编码']
  ]
  for (const [, value, max, label] of limits) {
    if (value != null && String(value).length > max) {
      return `${label}不能超过${max}个字符`
    }
  }
  return null
}

class AddressController {
  // 获取用户地址列表
  static async getUserAddresses(req, res) {
    try {
      const userId = req.user?.userId
      if (!userId) {
        return res.status(401).json({
          success: false,
          message: '用户未登录'
        })
      }

      const addresses = await Address.findAll({
        where: { user_id: userId },
        order: [['is_default', 'DESC'], ['created_at', 'DESC']]
      })

      res.json({
        success: true,
        data: addresses
      })

    } catch (error) {
      logger.error('获取地址列表失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取地址列表失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 创建新地址
  static async createAddress(req, res) {
    // 认证与参数校验放在开启事务之前：
    // 事务内提前 return 不 rollback 会让连接挂在 idle in transaction，
    // 并发几请求即可占满连接池（PG_POOL_MAX 默认 10）
    const userId = req.user?.userId
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: '用户未登录'
      })
    }

    const {
      contact_name,
      contact_country_code = '+66',
      contact_phone,
      province,
      city,
      district,
      detail_address,
      postal_code,
      is_default = false,
      address_type = 'home'
    } = req.body

    /**
       * 地址类型（第 45 轮）：create 路径**原来完全不校验**，
       * 于是什么都能存进去（前端提交 company 也照收），
       * 而 update 路径又只认 office → 同一个含义两种写法、且"能建不能改"。
       * 现在两条路径同一套口径，存进去的都是规范值。
       */
    if (!isValidAddressType(address_type)) {
      return res.status(400).json({
        success: false,
        message: '无效的地址类型'
      })
    }
    const normalizedAddressType = normalizeAddressType(address_type)

    // 验证必填字段
    if (!contact_name || !contact_phone || !detail_address) {
      return res.status(400).json({
        success: false,
        message: '收货人姓名、电话和详细地址为必填项'
      })
    }

    const lengthError = validateRetailAddressLengths({
      contact_name, contact_phone, province, city, district, detail_address, postal_code
    })
    if (lengthError) {
      return res.status(400).json({ success: false, message: lengthError })
    }

    // 验证国家区号
    const supportedCountries = ['+86', '+66', '+60']
    if (!supportedCountries.includes(contact_country_code)) {
      return res.status(400).json({
        success: false,
        message: '不支持的国家区号'
      })
    }

    // 验证手机号格式和长度
    const phoneRegex = /^[1-9]\d+$/
    if (!phoneRegex.test(contact_phone)) {
      return res.status(400).json({
        success: false,
        message: '手机号必须为纯数字且不能以0开头'
      })
    }

    // 根据国家区号验证手机号长度
    let minLength
    let countryName
    switch (contact_country_code) {
    case '+86':
      minLength = 11
      countryName = '中国'
      break
    case '+60':
      minLength = 9
      countryName = '马来西亚'
      break
    case '+66':
      minLength = 9
      countryName = '泰国'
      break
    }

    if (contact_phone.length < minLength) {
      return res.status(400).json({
        success: false,
        message: `${countryName}手机号必须不少于${minLength}位数字`
      })
    }

    // 校验全部通过后再开启事务
    const transaction = await sequelize.transaction()

    try {
      // 锁用户行：把本用户的地址写操作串行化（见 lockUserAddressScope）
      await lockUserAddressScope(transaction, userId)

      // 复用统一地址创建逻辑（full_address 由 createUserAddress 内部按省/市/县 + 详细地址统一计算）
      const address = await createUserAddress({
        userId,
        contact_name,
        contact_country_code,
        contact_phone,
        province,
        city,
        district,
        detail_address,
        postal_code,
        is_default,
        address_type: normalizedAddressType
      }, transaction)

      await transaction.commit()

      res.status(201).json({
        success: true,
        message: '地址添加成功',
        data: address
      })

    } catch (error) {
      await transaction.rollback().catch(() => {})
      return respondDbError(res, error, {
        logLabel: '创建地址失败',
        fallbackMessage: '创建地址失败',
        logger
      })
    }
  }

  // 更新地址
  static async updateAddress(req, res) {
    // 路径参数先校验：非正整数 id 会让 PG 抛 invalid input syntax（500）
    const addressId = parseId(req.params.id)
    if (!Number.isInteger(addressId) || addressId <= 0) {
      return res.status(400).json({
        success: false,
        message: '无效的地址ID'
      })
    }

    const transaction = await sequelize.transaction()

    try {
      const userId = req.user?.userId
      const { id } = req.params

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: '用户未登录'
        })
      }

      // 锁用户行：把本用户的地址写操作串行化（见 lockUserAddressScope）
      await lockUserAddressScope(transaction, userId)

      const {
        contact_name,
        contact_country_code = '+66',
        contact_phone,
        province,
        city,
        district,
        detail_address,
        postal_code,
        is_default,
        address_type = 'home'
      } = req.body

      // 验证必填字段
      if (!contact_name || !contact_phone || !detail_address) {
        return res.status(400).json({
          success: false,
          message: '收货人姓名、电话和详细地址为必填项'
        })
      }

      // 字段长度上限（对齐模型列宽，超长直接 400，避免 PG 报错变 500）
      if (String(contact_name).length > 100) {
        return res.status(400).json({
          success: false,
          message: '收货人姓名不能超过100个字符'
        })
      }

      if (String(contact_phone).length > 20) {
        return res.status(400).json({
          success: false,
          message: '联系电话不能超过20个字符'
        })
      }

      if (postal_code != null && String(postal_code).length > 10) {
        return res.status(400).json({
          success: false,
          message: '邮政编码不能超过10个字符'
        })
      }

      const fieldLengthError = validateRetailAddressLengths({
        contact_name, contact_phone, province, city, district, detail_address, postal_code
      })
      if (fieldLengthError) {
        return res.status(400).json({ success: false, message: fieldLengthError })
      }

      // 地址类型白名单（模型定义：home-家庭, office-公司, other-其他）
      /**
       * 地址类型（第 45 轮统一口径）：规范值 home/office/other，
       * 兼容历史别名 `company`（客户端表单一直提交的是 company）。
       * 之前这里只认 `office` → **编辑地址必 400**（而新建不校验，能建出来）。
       */
      if (!isValidAddressType(address_type)) {
        return res.status(400).json({
          success: false,
          message: '无效的地址类型'
        })
      }

      // 验证国家区号
      const supportedCountries = ['+86', '+66', '+60']
      if (!supportedCountries.includes(contact_country_code)) {
        return res.status(400).json({
          success: false,
          message: '不支持的国家区号'
        })
      }

      // 验证手机号格式和长度
      const phoneRegex = /^[1-9]\d+$/
      if (!phoneRegex.test(contact_phone)) {
        return res.status(400).json({
          success: false,
          message: '手机号必须为纯数字且不能以0开头'
        })
      }

      // 根据国家区号验证手机号长度
      let minLength
      let countryName
      switch (contact_country_code) {
      case '+86':
        minLength = 11
        countryName = '中国'
        break
      case '+60':
        minLength = 9
        countryName = '马来西亚'
        break
      case '+66':
        minLength = 9
        countryName = '泰国'
        break
      }

      if (contact_phone.length < minLength) {
        return res.status(400).json({
          success: false,
          message: `${countryName}手机号必须不少于${minLength}位数字`
        })
      }

      // 查找地址（必须带 transaction：锁了用户行后若另借池连接，并发时会造成连接池自死锁）
      const address = await Address.findOne({
        where: { id, user_id: userId },
        transaction
      })

      if (!address) {
        return res.status(404).json({
          success: false,
          message: '地址不存在'
        })
      }

      // 构建完整地址
      const addressParts = [province, city, district].filter(Boolean)
      const regionPart = addressParts.join(' ')
      const full_address = regionPart ? `${regionPart} ${detail_address}` : detail_address

      // 未传 is_default 时保留当前默认标志；传了统一归一为布尔值（'' / 'false' 都不能直接交给 PG BOOLEAN）
      const nextIsDefault = is_default === undefined
        ? address.is_default
        : (is_default === true || is_default === 'true')

      // 如果设置为默认地址，先取消其他默认地址
      if (nextIsDefault && !address.is_default) {
        await Address.update(
          { is_default: false },
          {
            where: { user_id: userId, is_default: true },
            transaction
          }
        )
      }

      // 更新地址
      await address.update({
        contact_name,
        contact_country_code,
        contact_phone,
        province,
        city,
        district,
        detail_address,
        full_address,
        postal_code,
        is_default: nextIsDefault,
        address_type: normalizeAddressType(address_type)
      }, { transaction })

      await transaction.commit()

      res.json({
        success: true,
        message: '地址更新成功',
        data: address
      })

    } catch (error) {
      await transaction.rollback().catch(() => {})
      return respondDbError(res, error, {
        logLabel: '更新地址失败',
        fallbackMessage: '更新地址失败',
        logger
      })
    } finally {
      // 事务兜底：上面任何一条「提前 return」的分支（未登录、参数校验失败等）
      // 都不会走到 commit —— 事务就一直开着，占用连接池连接、持有行锁，
      // 负载高时会把连接池耗尽（表现为后续请求大面积超时 / 500）。
      // transaction.finished 记录事务是否已结束，这里统一兜底回滚。
      if (!transaction.finished) {
        await transaction.rollback().catch(() => {}).catch(() => {})
      }
    }
  }

  // 设置默认地址
  static async setDefaultAddress(req, res) {
    // 非法 id 在开启事务前拦截，避免白占连接与 PG 类型错误 500
    const rawId = req.params.id
    if (!Number.isInteger(Number(rawId)) || Number(rawId) < 1) {
      return res.status(400).json({ success: false, message: '无效的地址ID' })
    }
    const transaction = await sequelize.transaction()
    
    try {
      const userId = req.user?.userId
      const { id } = req.params

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: '用户未登录'
        })
      }

      // 锁用户行：把本用户的地址写操作串行化（见 lockUserAddressScope）
      await lockUserAddressScope(transaction, userId)

      // 查找地址（必须带 transaction：锁了用户行后若另借池连接，并发时会造成连接池自死锁）
      const address = await Address.findOne({
        where: { id, user_id: userId },
        transaction
      })

      if (!address) {
        return res.status(404).json({
          success: false,
          message: '地址不存在'
        })
      }

      // 取消所有默认地址
      await Address.update(
        { is_default: false },
        { 
          where: { user_id: userId },
          transaction 
        }
      )

      // 设置当前地址为默认
      await address.update(
        { is_default: true },
        { transaction }
      )

      await transaction.commit()

      res.json({
        success: true,
        message: '默认地址设置成功',
        data: address
      })

    } catch (error) {
      await transaction.rollback().catch(() => {})
      logger.error('设置默认地址失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '设置默认地址失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    } finally {
      // 事务兜底：上面任何一条「提前 return」的分支（未登录、参数校验失败等）
      // 都不会走到 commit —— 事务就一直开着，占用连接池连接、持有行锁，
      // 负载高时会把连接池耗尽（表现为后续请求大面积超时 / 500）。
      // transaction.finished 记录事务是否已结束，这里统一兜底回滚。
      if (!transaction.finished) {
        await transaction.rollback().catch(() => {}).catch(() => {})
      }
    }
  }

  // 删除地址
  static async deleteAddress(req, res) {
    const rawId = req.params.id
    if (!Number.isInteger(Number(rawId)) || Number(rawId) < 1) {
      return res.status(400).json({ success: false, message: '无效的地址ID' })
    }
    const transaction = await sequelize.transaction()
    
    try {
      const userId = req.user?.userId
      const { id } = req.params

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: '用户未登录'
        })
      }

      // 锁用户行：把本用户的地址写操作串行化（见 lockUserAddressScope）
      await lockUserAddressScope(transaction, userId)

      // 查找地址（必须带 transaction：锁了用户行后若另借池连接，并发时会造成连接池自死锁）
      const address = await Address.findOne({
        where: { id, user_id: userId },
        transaction
      })

      if (!address) {
        return res.status(404).json({
          success: false,
          message: '地址不存在'
        })
      }

      const wasDefault = address.is_default

      // 删除地址
      await address.destroy({ transaction })

      // 如果删除的是默认地址，自动设置第一个其他地址为默认
      if (wasDefault) {
        const firstAddress = await Address.findOne({
          where: { user_id: userId },
          order: [['created_at', 'ASC']],
          transaction
        })

        if (firstAddress) {
          await firstAddress.update({ is_default: true }, { transaction })
        }
      }

      await transaction.commit()

      res.json({
        success: true,
        message: '地址删除成功'
      })

    } catch (error) {
      await transaction.rollback().catch(() => {})
      logger.error('删除地址失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '删除地址失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    } finally {
      // 事务兜底：上面任何一条「提前 return」的分支（未登录、参数校验失败等）
      // 都不会走到 commit —— 事务就一直开着，占用连接池连接、持有行锁，
      // 负载高时会把连接池耗尽（表现为后续请求大面积超时 / 500）。
      // transaction.finished 记录事务是否已结束，这里统一兜底回滚。
      if (!transaction.finished) {
        await transaction.rollback().catch(() => {}).catch(() => {})
      }
    }
  }

  // 获取地址详情
  static async getAddressDetail(req, res) {
    try {
      const userId = req.user?.userId
      const { id } = req.params

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: '用户未登录'
        })
      }

      if (!Number.isInteger(Number(id)) || Number(id) < 1) {
        return res.status(400).json({ success: false, message: '无效的地址ID' })
      }

      const address = await Address.findOne({
        where: { id, user_id: userId }
      })

      if (!address) {
        return res.status(404).json({
          success: false,
          message: '地址不存在'
        })
      }

      res.json({
        success: true,
        data: address
      })

    } catch (error) {
      logger.error('获取地址详情失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取地址详情失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 管理员获取指定用户的地址列表
  static async getAdminUserAddresses(req, res) {
    try {
      const { userId } = req.params

      if (!userId) {
        return res.status(400).json({
          success: false,
          message: '用户ID不能为空'
        })
      }

      if (!Number.isInteger(Number(userId)) || Number(userId) < 1) {
        return res.status(400).json({ success: false, message: '无效的用户ID' })
      }

      // 验证用户是否存在
      const user = await User.findByPk(userId)
      if (!user) {
        return res.status(404).json({
          success: false,
          message: '用户不存在'
        })
      }

      const addresses = await Address.findAll({
        where: { user_id: userId },
        order: [['is_default', 'DESC'], ['created_at', 'DESC']]
      })

      res.json({
        success: true,
        data: addresses
      })

    } catch (error) {
      logger.error('获取用户地址列表失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取用户地址列表失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }
}

export default AddressController