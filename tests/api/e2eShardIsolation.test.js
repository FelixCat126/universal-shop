import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8')
const config = read('playwright.config.js')
const server = read('tests/e2e/start-test-server.mjs')
const runner = read('scripts/test/run-e2e.mjs')

describe('E2E 分片隔离与报告门禁', () => {
  it('ES-1 每片独立端口与输出目录，片内仍单 worker', () => {
    expect(config).toContain("process.env.E2E_PORT || 3000")
    expect(config).toContain('baseURL: E2E_BASE_URL')
    expect(config).toContain("BIND_HOST: '127.0.0.1'")
    expect(config).toContain('outputDir: process.env.E2E_OUTPUT_DIR')
    expect(config).toContain('workers: 1')
    expect(config).toContain('fullyParallel: false')
    expect(config).toContain("REDIS_URL: ''")
  })

  it('ES-2 schema 在模型加载前绑定，裸 pg 建索引也切 search_path', () => {
    const binding = server.indexOf('TestDatabase.installSchemaHook(sequelize, E2E_SCHEMA)')
    const initialize = server.indexOf('await TestDatabase.initialize()')
    expect(binding).toBeGreaterThan(-1)
    expect(initialize).toBeGreaterThan(binding)
    expect(server).toContain('TestDatabase.patchDescribeTableQuery(sequelize)')
    expect(server).toContain('TestDatabase.setSchema(E2E_SCHEMA)')
    expect(server).toContain('await pgClient.query(`SET search_path TO "${E2E_SCHEMA || \'public\'}"`)')
    expect(server).toContain('非法 E2E_SCHEMA')
  })

  it('ES-3 官方分片、资源隔离、schema 回收与报告合并缺一不可', () => {
    expect(runner).toContain('`--shard=${shard}/${shards}`')
    expect(runner).toContain('E2E_SCHEMA: schema')
    expect(runner).toContain('E2E_PORT: String(ports[shard - 1])')
    expect(runner).toContain('EXPORT_DIR: path.join(runDir')
    expect(runner).toContain('PLAYWRIGHT_BLOB_OUTPUT_DIR')
    expect(runner).toContain("'merge-reports', '--reporter=json,html'")
    expect(runner).toContain('await cleanupSchemas()')
  })

  it('ES-4 合并清单必须与 --list 完全一致，不能用总数掩盖漏跑', () => {
    expect(runner).toContain('const expectedManifest = manifest')
    expect(runner).toContain('const actualManifest = manifest')
    expect(runner).toContain('missing.length === 0 && unexpected.length === 0 && countsMatch')
    expect(runner).toContain('!result.ok || !manifestMatches || !statsClean')
    expect(runner).toContain('`${spec.id}:${test.projectName}`')
  })

  it('ES-5 业务用例与独立 request context 不得写死共享 3000 端口', () => {
    const offenders = []
    const walk = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(file)
        else if (/\.(?:js|mjs)$/.test(entry.name) && file !== path.join(ROOT, 'tests/e2e/helpers/runtime.js')) {
          const source = fs.readFileSync(file, 'utf8')
          if (/127\.0\.0\.1:3000|localhost:3000/.test(source)) offenders.push(path.relative(ROOT, file))
        }
      }
    }
    walk(path.join(ROOT, 'tests/e2e'))
    expect(offenders).toEqual([])
    expect(read('tests/e2e/helpers/runtime.js')).toContain('process.env.E2E_PORT || 3000')
  })
})
