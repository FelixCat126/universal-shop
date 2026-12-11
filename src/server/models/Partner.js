import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'
import bcrypt from 'bcrypt'

/**
 * 判断一个字符串是不是**已经** bcrypt 哈希过的值。
 *
 * 第 96 轮：原来只判 `startsWith('$2')` —— 而随机临时密码的字符集里有 `$`（SPECIAL）
 * 和 `2`（DIGITS），12 位随机串有机会以 `$2` 开头（约 1/4000）。这时钩子会**跳过哈希**：
 * 明文口令直接入库（安全问题），而且这个账号用初始密码**永远登不进去**
 * （`validatePassword` 拿明文去 bcrypt.compare 必然 false —— partnerCsv 的 PCV-9 就是这么红的）。
 *
 * 现在按 bcrypt 的真实格式判断：`$2a$` / `$2b$` / `$2y$` + 两位 cost + `$` + 53 位 salt/hash，共 60 字符。
 */
const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/
const isBcryptHash = (v) => typeof v === 'string' && v.length === 60 && BCRYPT_HASH_RE.test(v)

const Partner = sequelize.define('Partner', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  login: {
    type: DataTypes.STRING(64),
    allowNull: false,
    unique: true,
    validate: { notEmpty: true, len: [2, 64] },
    comment: '合作方登录名'
  },
  password: {
    type: DataTypes.STRING(255),
    allowNull: false,
    comment: 'bcrypt 密码哈希'
  },
  display_name: {
    type: DataTypes.STRING(100),
    allowNull: true
  },
  account_kind: {
    type: DataTypes.STRING(16),
    allowNull: false,
    defaultValue: 'dealer',
    validate: { isIn: [['dealer', 'agent']] },
    comment: '账号类别 dealer-经销商 agent-代理'
  },
  discount_percent: {
    type: DataTypes.DECIMAL(6, 2),
    allowNull: false,
    defaultValue: 0,
    validate: { min: 0, max: 100 },
    comment: '统一折扣（百分比）应用于零售等价泰铢底价之后'
  },
  tier_discount_json: {
    type: DataTypes.TEXT,
    allowNull: true,
    comment: '二期：阶梯折扣 JSON'
  },
  is_active: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true
  },
  last_login_at: {
    type: DataTypes.DATE,
    allowNull: true
  },
  token_version: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
    comment: '令牌版本：重置密码时递增，旧 JWT 立即失效'
  },
  must_reset_password: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
    comment: '首次登录必须改密（CSV 批量导入 / 管理端重置密码后置位）'
  },
  credit_limit: {
    type: DataTypes.DECIMAL(12, 2),
    allowNull: false,
    defaultValue: 0,
    validate: { min: 0 },
    comment: '授信额度（THB），0 表示仅现结'
  },
  credit_used: {
    type: DataTypes.DECIMAL(12, 2),
    allowNull: false,
    defaultValue: 0,
    validate: { min: 0 },
    comment: '已用授信额度（THB）'
  },
  billing_cycle_days: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
    validate: { min: 0, max: 365 },
    comment: '账期天数，0 表示现结'
  }
}, {
  tableName: 'partners',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  hooks: {
    beforeCreate: async (row) => {
      if (row.password && !isBcryptHash(row.password)) {
        row.password = await bcrypt.hash(row.password, 10)
      }
    },
    beforeUpdate: async (row) => {
      if (row.changed('password') && row.password && !isBcryptHash(row.password)) {
        row.password = await bcrypt.hash(row.password, 10)
      }
    }
  }
})

Partner.prototype.validatePassword = async function (plain) {
  return bcrypt.compare(plain, this.password)
}

Partner.prototype.toSafeJSON = function () {
  const { password, ...rest } = this.toJSON()
  return rest
}

export default Partner
