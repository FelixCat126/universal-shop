#!/usr/bin/env node
import fs from 'node:fs/promises'
import path from 'node:path'
import { runProcessGroup, formatDuration } from './process-runner.mjs'

const ROOT = process.cwd()
const VITEST = path.join(ROOT, 'node_modules/vitest/vitest.mjs')
const mode = process.argv[2] || 'regression'
const forwarded = process.argv.slice(3)
const runId = `${process.pid}-${Date.now()}`
const reportDir = path.join(ROOT, 'test-results', 'regression', runId)

if (!['regression', 'full'].includes(mode)) {
  console.error(`未知模式 ${mode}：只支持 regression / full`)
  process.exitCode = 2
} else {
  await main()
}

async function main () {
  await fs.mkdir(reportDir, { recursive: true })
  const startedAt = Date.now()
  const integrationReport = path.join(reportDir, 'integration.json')
  const apiReport = path.join(reportDir, 'api.json')
  const vueReport = path.join(reportDir, 'vue.json')
  console.log(`▶ 严格回归：integration 先行且与 Vue 并行，随后 API（run=${runId}）`)

  // 高并发 integration 不与 API 抢 PG 连接；Vue 不连数据库，可以安全并行。
  const first = await runProcessGroup([
    vitestTask('integration', 'vitest.config.js', ['tests/integration'], integrationReport),
    vitestTask('vue', 'vitest.vue.config.js', ['tests/vue'], vueReport)
  ])
  await printReport('integration', integrationReport)
  await printReport('vue', vueReport)
  printSummary('regression', first)
  if (!first.ok || !await reportsSucceeded([integrationReport, vueReport])) {
    process.exitCode = 1
    return
  }

  const api = await runProcessGroup([
    vitestTask('api', 'vitest.config.js', ['tests/api'], apiReport)
  ])
  await printReport('api', apiReport)
  printSummary('regression', api)
  if (!api.ok || !await reportsSucceeded([apiReport])) {
    process.exitCode = 1
    return
  }

  if (mode === 'full') {
    console.log('▶ 构建屏障：回归全绿后构建三端')
    const build = await runProcessGroup([{
      label: 'build',
      command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
      args: ['run', 'build:all'],
      timeoutMs: 10 * 60 * 1000
    }])
    printSummary('build', build)
    if (!build.ok) {
      process.exitCode = 1
      return
    }

    const e2e = await runProcessGroup([{
      label: 'e2e',
      command: process.execPath,
      args: [path.join(ROOT, 'scripts/test/run-e2e.mjs'), ...forwarded],
      timeoutMs: 30 * 60 * 1000,
      stopSignal: 'SIGINT'
    }])
    printSummary('e2e', e2e)
    if (!e2e.ok) process.exitCode = 1
  }

  console.log(`▶ ${mode} 总耗时 ${formatDuration(Date.now() - startedAt)}；报告 ${reportDir}`)
}

function vitestTask (label, config, paths, report) {
  return {
    label,
    command: process.execPath,
    args: [
      VITEST, 'run', '--config', config,
      '--reporter=default', '--reporter=json', `--outputFile=${report}`,
      ...paths
    ],
    env: { TEST_RUN_ID: `${runId}-${label}` },
    timeoutMs: 15 * 60 * 1000
  }
}

async function printReport (label, file) {
  try {
    const report = JSON.parse(await fs.readFile(file, 'utf8'))
    console.log(
      `  ${label}: files=${report.testResults?.length || 0} suites=${report.numTotalTestSuites} ` +
      `tests=${report.numTotalTests} passed=${report.numPassedTests} failed=${report.numFailedTests}`
    )
  } catch (error) {
    console.error(`  ${label}: JSON 报告不可用：${error.message}`)
  }
}

async function reportsSucceeded (files) {
  for (const file of files) {
    try {
      const report = JSON.parse(await fs.readFile(file, 'utf8'))
      if (!report.success || report.numTotalTests <= 0 || report.numTotalTestSuites <= 0) return false
    } catch {
      return false
    }
  }
  return true
}

function printSummary (label, result) {
  for (const task of result.results) {
    console.log(`  ${label}/${task.label}: ${task.state} code=${task.code} duration=${formatDuration(task.durationMs)}`)
  }
}
