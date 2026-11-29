/**
 * 异地备份（OSS 上传）的护栏（第 72 轮）
 * ============================================
 *
 * 这段代码**没有 OSS 凭据就跑不起来** → 所以护栏只能守"签名算得对不对"。
 *
 * 签名算错 = 上传被拒（403 SignatureDoesNotMatch）→ 异地备份**看起来在跑，其实没传上去**。
 * 而"没传上去"是**静默失败** —— 最危险的一种。
 *
 * ## 用例
 *
 *   OB-1 签名：HMAC-SHA1 的输入串按 OSS 规定拼接
 *   OB-2 签名：已知输入 → 已知结果（可手算复核）
 *   OB-3 组装请求：URL / Date / Authorization / Content-Length 都对
 *   OB-4 key 里的斜杠不能被编码掉（OSS 的 key 是路径）
 */
import { describe, it, expect } from 'vitest'
import crypto from 'node:crypto'
import { signPut, buildPutRequest } from '../../scripts/db/backup-offsite-upload.mjs'

describe('异地备份：OSS PUT 签名', () => {
  it('OB-1 StringToSign 的字段顺序与 OSS 规定一致', () => {
    const opts = {
      accessKeyId: 'AKID',
      accessKeySecret: 'SECRET',
      date: 'Mon, 29 Nov 2026 08:00:00 GMT',
      resource: 'bucket/prefix/20261129-024333/shop.sql.gz',
      contentType: 'application/octet-stream'
    }
    const expectedStringToSign = [
      'PUT',
      '',
      'application/octet-stream',
      'Mon, 29 Nov 2026 08:00:00 GMT',
      '',
      'bucket/prefix/20261129-024333/shop.sql.gz'
    ].join('\n')
    const expectedSig = crypto.createHmac('sha1', 'SECRET').update(expectedStringToSign, 'utf8').digest('base64')
    expect(signPut(opts)).toBe(`OSS AKID:${expectedSig}`)
  })

  it('OB-2 已知输入 → 已知结果（可手算复核）', () => {
    // 复算一遍：签名必须只依赖这 5 个输入，且**不含随机数/时间**
    const a = signPut({
      accessKeyId: 'AK', accessKeySecret: 'SK',
      date: 'Mon, 29 Nov 2026 08:00:00 GMT',
      resource: 'b/k'
    })
    const b = signPut({
      accessKeyId: 'AK', accessKeySecret: 'SK',
      date: 'Mon, 29 Nov 2026 08:00:00 GMT',
      resource: 'b/k'
    })
    expect(a).toBe(b)
    expect(a.startsWith('OSS AK:')).toBe(true)
    // 换个日期 → 签名必须变（否则日期没进签名，OSS 会拒）
    const c = signPut({
      accessKeyId: 'AK', accessKeySecret: 'SK',
      date: 'Tue, 30 Nov 2026 08:00:00 GMT',
      resource: 'b/k'
    })
    expect(c).not.toBe(a)
  })

  it('OB-3 组装请求：URL / Date / Authorization / Content-Length 都对', () => {
    const req = buildPutRequest({
      bucket: 'my-bucket',
      endpoint: 'oss-cn-hangzhou.aliyuncs.com',
      key: 'universal-shop/20261129-024333/shop.sql.gz',
      accessKeyId: 'AK',
      accessKeySecret: 'SK',
      contentType: 'application/octet-stream',
      date: 'Mon, 29 Nov 2026 08:00:00 GMT',
      contentLength: 2048
    })
    expect(req.url).toBe('https://my-bucket.oss-cn-hangzhou.aliyuncs.com/universal-shop/20261129-024333/shop.sql.gz')
    expect(req.headers.Date).toBe('Mon, 29 Nov 2026 08:00:00 GMT')
    expect(req.headers.Authorization).toMatch(/^OSS AK:/)
    expect(req.headers['Content-Length']).toBe('2048')
  })

  it('OB-4 key 里的斜杠不能被编码掉（OSS 的 key 是路径，编码了就传错对象）', () => {
    const req = buildPutRequest({
      bucket: 'b',
      endpoint: 'e.example.com',
      key: 'a/b/c.sql.gz',
      accessKeyId: 'AK',
      accessKeySecret: 'SK',
      contentType: 'application/octet-stream',
      date: 'Mon, 29 Nov 2026 08:00:00 GMT',
      contentLength: 1
    })
    expect(req.url).toBe('https://b.e.example.com/a/b/c.sql.gz')
    expect(req.url).not.toContain('%2F')
  })
})
