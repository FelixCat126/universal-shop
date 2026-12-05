/**
 * 合作方地址写接口的长度校验
 * ===========================
 *
 * 原来 createAddress / updateAddress 只做 `String().trim()`，没有长度上限：
 * 超长输入直接撞 PG 的 varchar 长度 → Sequelize 抛异常 → catch 里裸回 **500**。
 *
 * 客户端输入太长是**客户端问题**，应该是 400 + 一句人话
 * （零售端 addressController 早就用 utils/dbInputError.js 的 respondDbError 做了这层，
 *   合作方这边漏了 —— 现在口径一致）。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'

/** 刚好超过列宽（varchar(100) / varchar(64) …） */
const LONG = 'x'.repeat(300)

const ADDR_BODY = {
  recipient_name: '收货人',
  phone_country_code: '+66',
  phone: '900000111',
  province: 'TH',
  city: 'BKK',
  district: 'D1',
  postal_code: '10330',
  detail: 'Soi 1, Building A',
  label: 'Office'
}

let partnerToken
let addressId

beforeEach(async () => {
  await TestDatabase.clearAllData()
  const created = await TestHelpers.createPartnerWithAddress()
  partnerToken = created.token
  addressId = created.address.id
})

const p = (method, url, body) => request(app)[method](url)
  .set('Authorization', `Bearer ${partnerToken}`)
  .send(body)

/** 响应里不该出现堆栈 / PG 错误文本 */
const LEAK = /SequelizeDatabaseError|SequelizeValidationError|at\s+\/.*:\d+:\d+|value too long/i

describe('合作方地址：超长输入是 400，不是 500', () => {
  it('PA-1 新建：收货人超长 → 400 + 人话', async () => {
    const res = await p('post', '/api/partner/addresses', { ...ADDR_BODY, recipient_name: LONG })
    expect(res.status, JSON.stringify(res.body)).toBe(400)
    expect(res.body.success).toBe(false)
    expect(String(res.body.message)).toMatch(/长度上限/)
    expect(String(res.text || JSON.stringify(res.body))).not.toMatch(LEAK)
  }, 30000)

  it('PA-2 新建：府/县/子区/标签超长 → 400', async () => {
    for (const field of ['province', 'city', 'district', 'label']) {
      const res = await p('post', '/api/partner/addresses', { ...ADDR_BODY, [field]: LONG })
      expect(res.status, `${field} 超长 → ${res.status}`).toBe(400)
      expect(String(res.body.message)).toMatch(/长度上限/)
    }
  }, 30000)

  it('PA-3 更新：标签超长 → 400（不落库）', async () => {
    const { PartnerAddress } = TestDatabase.getSequelize().models
    const before = await PartnerAddress.findByPk(addressId)

    const res = await p('put', `/api/partner/addresses/${addressId}`, { label: LONG })
    expect(res.status, JSON.stringify(res.body)).toBe(400)
    expect(String(res.body.message)).toMatch(/长度上限/)
    expect(String(res.text || JSON.stringify(res.body))).not.toMatch(LEAK)

    const row = await PartnerAddress.findByPk(addressId)
    expect(row.label, '超长输入不能写进库').toBe(before.label)
  }, 30000)

  it('PA-4 正常输入仍然能建（回归）', async () => {
    const res = await p('post', '/api/partner/addresses', { ...ADDR_BODY, recipient_name: '正常收货人' })
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    expect(res.body.data?.recipient_name).toBe('正常收货人')
  }, 30000)

  it('PA-5 必填缺失仍然是 400（口径不变）', async () => {
    const res = await p('post', '/api/partner/addresses', { ...ADDR_BODY, recipient_name: '' })
    expect(res.status).toBe(400)
  }, 30000)
})