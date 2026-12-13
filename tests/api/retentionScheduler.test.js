import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  cleanupExportJobs: vi.fn(),
  cleanupExpiredExportFiles: vi.fn(),
  checkDataInvariants: vi.fn()
}))

vi.mock('../../src/server/services/exportJobService.js', () => ({
  cleanupExportJobs: mocks.cleanupExportJobs,
  cleanupExpiredExportFiles: mocks.cleanupExpiredExportFiles
}))
vi.mock('../../src/server/utils/dataInvariants.js', () => ({
  checkDataInvariants: mocks.checkDataInvariants
}))

import AuditLog from '@server/models/AuditLog.js'
import { startRetentionCleanup } from '@server/services/retentionService.js'

const DAY = 86400000

function deferred () {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

async function flushUntil (predicate) {
  for (let i = 0; i < 100; i++) {
    await new Promise(resolve => setTimeout(resolve, 10))
    if (predicate()) return
  }
  throw new Error('异步清理未按预期推进')
}

beforeEach(() => {
  mocks.checkDataInvariants.mockReset().mockResolvedValue([])
  mocks.cleanupExpiredExportFiles.mockReset().mockResolvedValue(0)
  mocks.cleanupExportJobs.mockReset().mockResolvedValue({ removed: 0, filesRemoved: 0 })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  process.env.NODE_ENV = 'test'
})

describe('R162 保留清理启动调度', () => {
  it('启动立即清理一次，不推进 24h 也执行导出任务与文件清理', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    process.env.NODE_ENV = 'production'
    const timer = startRetentionCleanup()
    try {
      await flushUntil(() => mocks.cleanupExpiredExportFiles.mock.calls.length === 1)
      expect(mocks.cleanupExportJobs).toHaveBeenCalledTimes(1)
      expect(mocks.cleanupExportJobs).toHaveBeenCalledWith({ keepDays: 7 })
      expect(mocks.cleanupExpiredExportFiles).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(1)
    } finally {
      clearInterval(timer)
    }
  })

  it('启动清理尚未结束时，24h tick 不会重叠启动第二轮', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const auditSpy = vi.spyOn(AuditLog, 'destroy')
    const gate = deferred()
    mocks.cleanupExportJobs.mockReturnValue(gate.promise)
    process.env.NODE_ENV = 'production'
    const timer = startRetentionCleanup()
    try {
      await flushUntil(() => mocks.cleanupExportJobs.mock.calls.length === 1)
      expect(auditSpy).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(DAY)
      expect(mocks.cleanupExportJobs, 'overlap guard 失效会再次进入清理').toHaveBeenCalledTimes(1)
      expect(auditSpy, '第二轮若启动会同步进入 AuditLog.destroy').toHaveBeenCalledTimes(1)
      expect(mocks.cleanupExpiredExportFiles).not.toHaveBeenCalled()

      gate.resolve({ removed: 0, filesRemoved: 0 })
      await flushUntil(() => mocks.cleanupExpiredExportFiles.mock.calls.length === 1)
      vi.advanceTimersByTime(DAY)
      await flushUntil(() => mocks.cleanupExpiredExportFiles.mock.calls.length === 2)
      expect(mocks.cleanupExportJobs).toHaveBeenCalledTimes(2)
    } finally {
      clearInterval(timer)
      gate.resolve({ removed: 0, filesRemoved: 0 })
    }
  })
})
