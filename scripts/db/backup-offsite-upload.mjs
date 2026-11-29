#!/usr/bin/env node
/**
 * 备份上传到异地（阿里云 OSS）—— 第 72 轮
 * ================================================
 *
 * ## 为什么需要
 *
 * 现在的备份与生产**在同一台机器、同一块盘**上：
 *
 * ```
 * /home/app/universal-shop-v1.2.0/database/backups/20261129-024333/shop.sql.gz
 * ```
 *
 * → 机器坏、盘坏、误删 `database/` —— **备份跟着一起没**。
 * 备份的价值有一半取决于"它在哪"。
 *
 * ## 为什么用 OSS
 *
 * 同一台服务器只有一块数据盘（`/dev/vda3`），换目录/换挂载点**还是同一块盘**；
 * 真异地只能是外部存储。阿里云 OSS 的多 AZ / 跨地域复制是现成的。
 *
 * ## 依赖
 *
 * **只需要 Node**（不装 ossutil、不装 SDK）：
 * OSS 的 PUT 接口用 HMAC-SHA1 签名，node:crypto 就够（见 `signPut`）。
 *
 * ## 用法
 *
 *   OSS_ACCESS_KEY_ID=xxx OSS_ACCESS_KEY_SECRET=yyy \
 *   OSS_BUCKET=my-bucket OSS_ENDPOINT=oss-cn-hangzhou.aliyuncs.com \
 *   OSS_PREFIX=universal-shop \
 *   node scripts/db/backup-offsite-upload.mjs <备份目录>
 *
 * 不配凭据 → 直接退出 0（**没配就跳过**，不该让每日备份因此失败）。
 *
 * ## 安全
 *
 * - 只**上传**（PUT），不下载、不删除 → 不会误删生产数据
 * - 凭据只从环境变量读，不落盘、不进日志
 * - 失败只报错不抛出 → 本地备份已经成功，不能因为异地失败就报警
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

/**
 * 生成 OSS 的 PUT 签名（v1：HMAC-SHA1）。
 *
 * @param {object} opts
 * @param {string} opts.accessKeyId
 * @param {string} opts.accessKeySecret
 * @param {string} opts.date HTTP Date 头（RFC 1123 格式）
 * @param {string} opts.resource 形如 `bucket/key`（不含前导斜杠）
 * @param {string} [opts.contentType='application/octet-stream']
 * @returns {string} `OSS <AccessKeyId>:<Signature>`
 */
export function signPut ({ accessKeyId, accessKeySecret, date, resource, contentType = 'application/octet-stream' }) {
  // StringToSign 的字段顺序是 OSS 规定的，**不能改**
  const stringToSign = [
    'PUT',
    '',                    // Content-MD5（空表示不算）
    contentType,
    date,
    '',                    // CanonicalizedOSSHeaders（空）
    resource               // CanonicalizedResource
  ].join('\n')
  const signature = crypto
    .createHmac('sha1', accessKeySecret)
    .update(stringToSign, 'utf8')
    .digest('base64')
  return `OSS ${accessKeyId}:${signature}`
}

/** 组装上传所需的 URL 与请求头 */
export function buildPutRequest ({ bucket, endpoint, key, accessKeyId, accessKeySecret, contentType, date, contentLength }) {
  const resource = `${bucket}/${key}`
  return {
    url: `https://${bucket}.${endpoint}/${key.split('/').map(encodeURIComponent).join('/')}`,
    headers: {
      Date: date,
      'Content-Type': contentType,
      Authorization: signPut({ accessKeyId, accessKeySecret, date, resource, contentType }),
      'Content-Length': String(contentLength)
    }
  }
}

function pickEnv () {
  return {
    accessKeyId: process.env.OSS_ACCESS_KEY_ID,
    accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
    bucket: process.env.OSS_BUCKET,
    endpoint: process.env.OSS_ENDPOINT || 'oss-cn-hangzhou.aliyuncs.com',
    prefix: (process.env.OSS_PREFIX || 'universal-shop').replace(/\/+$/, '')
  }
}

async function main () {
  const env = pickEnv()
  const missing = ['accessKeyId', 'accessKeySecret', 'bucket'].filter(k => !env[k])
  if (missing.length) {
    console.log(`ℹ️ 未配置异地备份（缺 ${missing.join(', ')}）—— 跳过`)
    return
  }

  const dir = process.argv[2]
  if (!dir || !fs.existsSync(dir)) {
    console.error(`❌ 备份目录不存在：${dir || '(未指定)'}`)
    process.exitCode = 2
    return
  }

  const files = fs.readdirSync(dir).filter(f => fs.statSync(path.join(dir, f)).isFile())
  if (!files.length) {
    console.log(`ℹ️ ${dir} 里没有文件 —— 跳过`)
    return
  }

  const stamp = path.basename(dir)
  let failed = 0
  for (const f of files) {
    const localPath = path.join(dir, f)
    const key = `${env.prefix}/${stamp}/${f}`
    const buf = fs.readFileSync(localPath)
    const date = new Date().toUTCString()
    const { url, headers } = buildPutRequest({
      bucket: env.bucket,
      endpoint: env.endpoint,
      key,
      accessKeyId: env.accessKeyId,
      accessKeySecret: env.accessKeySecret,
      contentType: 'application/octet-stream',
      date,
      contentLength: buf.length
    })
    try {
      const res = await fetch(url, { method: 'PUT', headers, body: buf })
      if (!res.ok) {
        failed++
        console.error(`❌ 上传失败 ${key}：HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
      } else {
        console.log(`✅ 已上传 ${key}（${(buf.length / 1024).toFixed(0)}K）`)
      }
    } catch (e) {
      failed++
      console.error(`❌ 上传失败 ${key}：${e.message}`)
    }
  }

  if (failed) {
    // 不抛异常：本地备份已经成功，不能因为异地失败把每日备份判成失败
    console.error(`⚠️ ${failed} 个文件上传失败（本地备份仍然有效）`)
    process.exitCode = 1
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('❌ 异地备份上传出错：', err?.message || err)
    process.exitCode = 1
  })
}
