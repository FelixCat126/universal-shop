import { describe, it, expect } from 'vitest'
import { runProcessGroup } from '../../scripts/test/process-runner.mjs'

const NODE = process.execPath

function expectNotRunning (pid) {
  expect(pid, '必须先拿到被测子进程 pid').toBeGreaterThan(0)
  let alive = true
  try {
    process.kill(pid, 0)
  } catch (error) {
    if (error?.code === 'ESRCH') alive = false
  }
  expect(alive, `进程 ${pid} 应已被回收`).toBe(false)
}

describe('严格测试编排器进程治理', () => {
  it('PR-1 实时转发首行，不等整个进程结束', async () => {
    let sawReady
    const ready = new Promise(resolve => { sawReady = resolve })
    let finished = false
    const running = runProcessGroup([{
      label: 'streaming',
      command: NODE,
      args: ['-e', "console.log('ready'); setTimeout(() => process.exit(0), 150)"],
      timeoutMs: 3000
    }], {
      onLine: (label, line) => {
        if (label === 'streaming' && line === 'ready') sawReady()
      }
    }).finally(() => { finished = true })

    await ready
    expect(finished).toBe(false)
    const result = await running
    expect(result.ok).toBe(true)
    expect(result.results[0].state).toBe('passed')
  })

  it('PR-2 首败取消兄弟任务并回收其子进程', async () => {
    let siblingPid = 0
    const result = await runProcessGroup([
      {
        label: 'failure',
        command: NODE,
        args: ['-e', 'setTimeout(() => process.exit(7), 100)'],
        timeoutMs: 3000
      },
      {
        label: 'sibling',
        command: NODE,
        args: ['-e', "console.log(`pid:${process.pid}`); setInterval(() => {}, 1000)"],
        timeoutMs: 10000
      }
    ], {
      killGraceMs: 50,
      onLine: (label, line) => {
        if (label === 'sibling' && line.startsWith('pid:')) siblingPid = Number(line.slice(4))
      }
    })

    expect(result.ok).toBe(false)
    expect(result.firstFailure.label).toBe('failure')
    expect(result.results.find(r => r.label === 'sibling').state).toBe('cancelled')
    expectNotRunning(siblingPid)
  })

  it('PR-3 超时会杀掉整个进程组，包括忽略 SIGTERM 的孙进程', async () => {
    let parentPid = 0
    let childPid = 0
    const program = `
      const { spawn } = require('node:child_process')
      const child = spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"])
      console.log('parent:' + process.pid)
      console.log('child:' + child.pid)
      process.on('SIGTERM', () => {})
      setInterval(() => {}, 1000)
    `
    const result = await runProcessGroup([{
      label: 'timeout',
      command: NODE,
      args: ['-e', program],
      timeoutMs: 250
    }], {
      killGraceMs: 50,
      onLine: (label, line) => {
        if (line.startsWith('parent:')) parentPid = Number(line.slice(7))
        if (line.startsWith('child:')) childPid = Number(line.slice(6))
      }
    })

    expect(result.ok).toBe(false)
    expect(result.results[0].state).toBe('timed-out')
    expectNotRunning(parentPid)
    expectNotRunning(childPid)
  })
})
