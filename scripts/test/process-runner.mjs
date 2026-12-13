import { spawn } from 'node:child_process'

const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000
const DEFAULT_KILL_GRACE_MS = 3000

function signalGroup (child, signal) {
  if (!child?.pid) return
  try {
    // detached 子进程自成进程组：负 pid 才能把 npm wrapper、worker 和 webServer 一起收回。
    process.kill(-child.pid, signal)
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error
  }
}

function forwardLines (stream, label, onLine) {
  let pending = ''
  stream.setEncoding('utf8')
  stream.on('data', chunk => {
    pending += chunk
    const lines = pending.split('\n')
    pending = lines.pop() || ''
    for (const line of lines) onLine(label, line)
  })
  stream.on('end', () => {
    if (pending) onLine(label, pending)
  })
}

/**
 * 严格并行执行一组任务：实时输出、首败取消兄弟、超时回收整棵进程树。
 * 返回结果而不提前 process.exit，调用方必须等所有子进程 close 后再决定退出码。
 */
export async function runProcessGroup (definitions, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS
  const killGraceMs = options.killGraceMs || DEFAULT_KILL_GRACE_MS
  const onLine = options.onLine || ((label, line) => {
    if (line) process.stdout.write(`[${label}] ${line}\n`)
  })
  const startedAt = Date.now()
  let stopping = false
  let firstFailure = null
  const tasks = []

  const stop = (task, reason) => {
    if (!task.child || task.settled || task.killRequested) return
    task.killRequested = true
    if (reason) task.state = reason
    signalGroup(task.child, task.stopSignal || 'SIGTERM')
    task.killTimer = setTimeout(() => {
      if (!task.settled) signalGroup(task.child, 'SIGKILL')
    }, killGraceMs)
  }

  const stopAll = (reason, except = null) => {
    for (const task of tasks) {
      if (task === except || task.settled) continue
      if (reason && task.state === 'running') task.state = reason
      stop(task, task.state)
    }
  }

  const onSignal = signal => {
    if (stopping) return
    stopping = true
    firstFailure = { label: 'signal', code: 1, signal }
    stopAll('cancelled')
  }

  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  const globalTimer = setTimeout(() => {
    if (stopping) return
    stopping = true
    firstFailure = { label: 'global-timeout', code: 1 }
    for (const task of tasks) {
      if (!task.settled) task.state = 'timed-out'
    }
    stopAll('timed-out')
  }, timeoutMs)

  try {
    for (const definition of definitions) {
      const task = {
        ...definition,
        label: definition.label,
        state: 'running',
        startedAt: Date.now(),
        child: null,
        settled: false,
        killRequested: false,
        killTimer: null,
        timeout: null,
        result: null
      }
      tasks.push(task)
      task.result = new Promise(resolve => {
        const child = spawn(definition.command, definition.args || [], {
          cwd: definition.cwd || process.cwd(),
          env: { ...process.env, ...(definition.env || {}) },
          detached: process.platform !== 'win32',
          stdio: ['ignore', 'pipe', 'pipe']
        })
        task.child = child
        forwardLines(child.stdout, task.label, onLine)
        forwardLines(child.stderr, task.label, onLine)
        task.timeout = setTimeout(() => {
          if (task.settled) return
          task.state = 'timed-out'
          if (!firstFailure) firstFailure = { label: task.label, code: 1, timedOut: true }
          stopping = true
          stopAll('cancelled', task)
          stop(task, 'timed-out')
        }, definition.timeoutMs || timeoutMs)

        const finish = (code, signal, spawnError = null) => {
          if (task.settled) return
          task.settled = true
          clearTimeout(task.timeout)
          clearTimeout(task.killTimer)
          if (spawnError) {
            task.state = 'failed'
            onLine(task.label, `spawn error: ${spawnError.message}`)
          } else if (task.state === 'running') {
            task.state = code === 0 ? 'passed' : 'failed'
          }
          const result = {
            label: task.label,
            state: task.state,
            code,
            signal: signal || null,
            error: spawnError?.message || null,
            durationMs: Date.now() - task.startedAt
          }
          if (code !== 0 && !firstFailure && task.state !== 'cancelled') {
            firstFailure = { ...result, timedOut: task.state === 'timed-out' }
          }
          if (task.state === 'failed' || task.state === 'timed-out' || spawnError) {
            if (!stopping) {
              stopping = true
              stopAll('cancelled', task)
            }
          }
          resolve(result)
        }

        child.once('error', error => finish(null, null, error))
        child.once('close', (code, signal) => finish(code, signal))
      })
    }

    const results = await Promise.all(tasks.map(task => task.result))
    return {
      ok: !firstFailure && results.every(result => result.state === 'passed' && result.code === 0),
      firstFailure,
      interrupted: stopping,
      durationMs: Date.now() - startedAt,
      results
    }
  } finally {
    clearTimeout(globalTimer)
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
  }
}

export function formatDuration (durationMs) {
  const seconds = durationMs / 1000
  return seconds >= 60 ? `${(seconds / 60).toFixed(2)}m` : `${seconds.toFixed(2)}s`
}
