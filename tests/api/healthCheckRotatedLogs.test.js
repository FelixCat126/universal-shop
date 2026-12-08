/**
 * 巡检读日志必须考虑**轮转文件**（第 92 轮）
 * ===========================================
 *
 * 事故：logrotate 用 copytruncate 轮转 `logs/*.log` → 当前文件被清空，真实记录在
 * `restore-drill.log-YYYYMMDD` 里。巡检原来只读当前文件，于是：
 *   - 「恢复演练」误报「从没跑过」（实际每周都在跑、且通过）
 *   - 「接口错误」只统计到轮转之后那一小段 → 24 小时窗口形同虚设
 *
 * RL-1 listRotatedLogs：只认同前缀的轮转兄弟，按 mtime 从新到旧
 * RL-2 readNewestNonEmptyLog：当前文件为空时取最新的非空轮转文件（演练口径）
 * RL-3 readLogWithRotated：当前 + 最近 N 个轮转文件按旧→新拼接（错误统计口径），.gz 自动解压
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { listRotatedLogs, readNewestNonEmptyLog, readLogWithRotated } from '../../scripts/production-health-check.mjs'

function tmpLogs () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-rotated-'))
  return dir
}

describe('巡检读轮转日志', () => {
  it('RL-1 listRotatedLogs 只认同前缀的轮转兄弟，按 mtime 从新到旧', () => {
    const dir = tmpLogs()
    try {
      const base = path.join(dir, 'combined.log')
      fs.writeFileSync(base, 'now')
      fs.writeFileSync(path.join(dir, 'combined.log-20261207'), 'old')
      fs.writeFileSync(path.join(dir, 'combined.log-20261208'), 'new')
      fs.writeFileSync(path.join(dir, 'combined1.log'), '别的文件，不该被算进来')
      fs.writeFileSync(path.join(dir, 'other.log'), '别的文件')
      const now = Date.now()
      fs.utimesSync(path.join(dir, 'combined.log-20261207'), new Date(now - 86400000), new Date(now - 86400000))
      fs.utimesSync(path.join(dir, 'combined.log-20261208'), new Date(now - 3600000), new Date(now - 3600000))
      const list = listRotatedLogs(base)
      expect(list.map(x => x.name)).toEqual(['combined.log-20261208', 'combined.log-20261207'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('RL-2 readNewestNonEmptyLog：当前文件被轮转清空时，取最新的非空轮转文件', () => {
    const dir = tmpLogs()
    try {
      const base = path.join(dir, 'restore-drill.log')
      fs.writeFileSync(base, '') // copytruncate 之后就是空的
      fs.writeFileSync(path.join(dir, 'restore-drill.log-20261208'), '✅ 演练通过：30 张表恢复内容与备份快照完全一致')
      const text = readNewestNonEmptyLog(base)
      expect(text).toMatch(/演练通过/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('RL-2b 当前文件有内容时优先用它（不倒退到旧轮转）', () => {
    const dir = tmpLogs()
    try {
      const base = path.join(dir, 'restore-drill.log')
      fs.writeFileSync(base, '✅ 演练通过：最新一次')
      fs.writeFileSync(path.join(dir, 'restore-drill.log-20261201'), '❌ 演练失败：很早以前')
      expect(readNewestNonEmptyLog(base)).toMatch(/最新一次/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('RL-3 readLogWithRotated：当前 + 轮转文件按旧→新拼接，.gz 自动解压', () => {
    const dir = tmpLogs()
    try {
      const base = path.join(dir, 'combined.log')
      fs.writeFileSync(base, '{"level":"error","timestamp":"2026-12-08T10:00:00.000Z"}')
      fs.writeFileSync(
        path.join(dir, 'combined.log-20261207.gz'),
        zlib.gzipSync(Buffer.from('{"level":"error","timestamp":"2026-12-07T10:00:00.000Z"}', 'utf8'))
      )
      const lines = readLogWithRotated(base, { lines: 100, maxFiles: 3 })
      expect(lines.join('\n')).toMatch(/2026-12-07T10:00:00/)
      expect(lines.join('\n')).toMatch(/2026-12-08T10:00:00/)
      expect(lines[lines.length - 1] || lines[lines.length - 2]).toMatch(/2026-12-08/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
