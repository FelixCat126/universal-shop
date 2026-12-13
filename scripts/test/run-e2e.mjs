#!/usr/bin/env node
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Client } from 'pg'
import { runProcessGroup, formatDuration } from './process-runner.mjs'

const ROOT = process.cwd()
const PLAYWRIGHT = path.join(ROOT, 'node_modules/playwright/cli.js')
const forwarded = process.argv.slice(2)
const shards = Number(process.env.E2E_SHARDS || 8)
const runId = `${process.pid}-${Date.now()}`
const runDir = path.join(ROOT, 'test-results', 'e2e', runId)
const blobRoot = path.join(runDir, 'blob')
const mergedBlob = path.join(runDir, 'all-blob-reports')
const mergedJson = path.join(runDir, 'report.json')
const listJson = path.join(runDir, 'list.json')
const schemas = []

if (!Number.isInteger(shards) || shards < 1 || shards > 8) {
  console.error('E2E_SHARDS 必须是 1~8 的整数')
  process.exitCode = 2
} else {
  await main().catch(error => {
    console.error(`❌ E2E 编排失败：${error.stack || error}`)
    process.exitCode = 1
  })
}

async function main () {
  const startedAt = Date.now()
  await fs.mkdir(blobRoot, { recursive: true })
  console.log(`▶ E2E：${shards} 个隔离分片，run=${runId}`)

  const listed = await runProcessGroup([{
    label: 'list',
    command: process.execPath,
    args: [PLAYWRIGHT, 'test', '--list', '--reporter=json', ...forwarded],
    env: { PLAYWRIGHT_JSON_OUTPUT_NAME: listJson },
    timeoutMs: 60_000
  }], { onLine: () => {} })
  if (!listed.ok) throw new Error('Playwright --list 失败，未启动任何测试分片')
  const expectedManifest = manifest(JSON.parse(await fs.readFile(listJson, 'utf8')))
  if (!expectedManifest.length) throw new Error('Playwright --list 为 0 条，拒绝把空跑当成功')
  console.log(`  待执行清单：${expectedManifest.length} 个“用例 × project”项`)

  const ports = await freePorts(shards)
  const definitions = []
  for (let shard = 1; shard <= shards; shard++) {
    const schema = `t_${process.pid}_${Date.now()}_e2e_${shard}`
    schemas.push(schema)
    definitions.push({
      label: `shard-${shard}`,
      command: process.execPath,
      args: [PLAYWRIGHT, 'test', `--shard=${shard}/${shards}`, ...forwarded],
      env: {
        E2E_PORT: String(ports[shard - 1]),
        E2E_SCHEMA: schema,
        E2E_OUTPUT_DIR: path.join(runDir, 'output', `shard-${shard}`),
        PLAYWRIGHT_BLOB_OUTPUT_DIR: path.join(blobRoot, `shard-${shard}`),
        LOG_FILE: path.join(ROOT, 'logs', `e2e-server-${runId}-${shard}.log`),
        EXPORT_DIR: path.join(runDir, 'exports', `shard-${shard}`),
        REDIS_URL: ''
      },
      timeoutMs: 30 * 60 * 1000,
      // Playwright 用 SIGINT 走正常收尾，才会连带关闭独立进程组里的 webServer。
      stopSignal: 'SIGINT'
    })
  }

  let result
  try {
    result = await runProcessGroup(definitions)
  } finally {
    await cleanupSchemas()
  }
  for (const task of result.results) {
    console.log(`  ${task.label}: ${task.state} code=${task.code} duration=${formatDuration(task.durationMs)}`)
  }

  await collectBlobs()
  const merge = await runProcessGroup([{
    label: 'merge',
    command: process.execPath,
    args: [PLAYWRIGHT, 'merge-reports', '--reporter=json,html', mergedBlob],
    env: {
      PLAYWRIGHT_JSON_OUTPUT_NAME: mergedJson,
      PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(runDir, 'html'),
      PLAYWRIGHT_HTML_OPEN: 'never'
    },
    timeoutMs: 120_000
  }])
  if (!merge.ok) throw new Error('分片报告合并失败')

  const actual = JSON.parse(await fs.readFile(mergedJson, 'utf8'))
  const actualManifest = manifest(actual)
  const missing = expectedManifest.filter(id => !actualManifest.includes(id))
  const unexpected = actualManifest.filter(id => !expectedManifest.includes(id))
  const stats = actual.stats || {}
  console.log(
    `  合并结果：expected=${stats.expected} skipped=${stats.skipped} ` +
    `unexpected=${stats.unexpected} flaky=${stats.flaky} manifest=${actualManifest.length}`
  )
  console.log(`  HTML: ${path.join(runDir, 'html', 'index.html')}`)
  console.log(`  JSON: ${mergedJson}`)
  console.log(`▶ E2E 总墙钟 ${formatDuration(Date.now() - startedAt)}`)

  const countsMatch = actualManifest.length === expectedManifest.length
  const manifestMatches = missing.length === 0 && unexpected.length === 0 && countsMatch
  const statsClean = stats.unexpected === 0 && stats.flaky === 0
  if (!result.ok || !manifestMatches || !statsClean) {
    if (missing.length) console.error(`  缺少 ${missing.length} 项：${missing.slice(0, 3).join(', ')}`)
    if (unexpected.length) console.error(`  多出 ${unexpected.length} 项：${unexpected.slice(0, 3).join(', ')}`)
    process.exitCode = 1
  }
}

function manifest (report) {
  const ids = []
  const visit = suite => {
    for (const spec of suite.specs || []) {
      for (const test of spec.tests || []) ids.push(`${spec.id}:${test.projectName}`)
    }
    for (const child of suite.suites || []) visit(child)
  }
  for (const suite of report.suites || []) visit(suite)
  return ids.sort()
}

async function freePorts (count) {
  const ports = []
  for (let i = 0; i < count; i++) {
    const server = net.createServer()
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    ports.push(server.address().port)
    await new Promise(resolve => server.close(resolve))
  }
  return ports
}

async function collectBlobs () {
  await fs.mkdir(mergedBlob, { recursive: true })
  let count = 0
  for (let shard = 1; shard <= shards; shard++) {
    const dir = path.join(blobRoot, `shard-${shard}`)
    for (const file of await zipFiles(dir)) {
      await fs.copyFile(file, path.join(mergedBlob, `${shard}-${path.basename(file)}`))
      count++
    }
  }
  if (!count) throw new Error('没有任何 blob 报告，不能判定测试成功')
}

async function zipFiles (dir) {
  const result = []
  let entries = []
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return result
    throw error
  }
  for (const entry of entries) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) result.push(...await zipFiles(file))
    else if (entry.name.endsWith('.zip')) result.push(file)
  }
  return result
}

async function cleanupSchemas () {
  if (process.env.E2E_KEEP_SCHEMA === '1' || !schemas.length) return
  const connectionString = process.env.DATABASE_URL_TEST || 'postgres://shop:shop@127.0.0.1:5432/shop_test'
  const client = new Client({ connectionString })
  try {
    await client.connect()
    for (const schema of schemas) {
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      const dbName = new URL(connectionString).pathname.split('/').filter(Boolean).pop() || 'shop_test'
      await fs.rm(path.join(os.tmpdir(), `.shop-test-schema-${dbName}-${schema}.marker`), { force: true })
    }
  } catch (error) {
    console.warn(`⚠️ E2E schema 清理失败（不掩盖测试结果）：${error.message}`)
  } finally {
    await client.end().catch(() => {})
  }
}
