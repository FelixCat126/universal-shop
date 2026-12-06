/**
 * 巡检脚本的「假数据」门禁（第 86 轮 M1 / M2 / M4）
 * =====================================================
 *
 * 巡检里有三处判据**曾经恒绿** —— 它们不报红不是因为没问题，
 * 而是因为**根本没测到东西**（判据名不副实）：
 *
 *   M1  日志目录大小：用 `du -sk` 对**软链**恒返回 0
 *       → 新结构里 `<root>/logs` 是指向共享目录的软链
 *       → 「日志涨到 10GB」这一项永远显示 0 → 永远绿
 *   M2  备份空壳：只扫 backups/**顶层**的 *.sql.gz
 *       → 每日备份其实是 `backups/<时间戳>/shop.sql.gz`
 *       → 第 71 轮在生产踩到的 20 字节 gzip 空壳**正是在每日备份里** → 扫不到
 *   M4  崩溃重启增量：把**空基线**当成 0
 *       → 增量 = 累计重启数（实测已到 202）→ 永久误红「崩溃 200 次」
 *
 * 这里全部用**造出来的数据**钉死：数据一变，判定必须跟着变。
 * 每条断言都写死具体数值 —— 不做「数组非空」这种恒真断言。
 */
import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** 允许用环境变量指向别处的脚本副本（反向验证时用 /tmp 里的副本） */
const SCRIPT = process.env.HEALTHCHECK_SCRIPT_PATH ||
  path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), 'scripts/production-health-check.mjs')

const {
  readDirSize,
  findBackupShells,
  readCrashRestartsSinceBaseline,
  parseRestartBaseline,
  findLegacyTempFiles
} = await import(pathToFileURL(SCRIPT).href)

/** 所有夹具都放在一个临时目录里，测完删掉 */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'health-fakedata-'))

afterAll(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* 临时目录，删不掉也无所谓 */ }
})

/** 造一个 gzip 文件（内容够小 → 解压后 <1KB → 算「空壳」） */
function writeGzip (file, bytes = 1) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, zlib.gzipSync(Buffer.alloc(bytes, 0x61)))
}

describe('M1 日志目录大小：软链必须被解引用（du -skL）', () => {
  it('M1-1 指向真实目录的软链，大小必须非 0（du -sk 恒为 0）', () => {
    const real = path.join(TMP, 'm1-real-logs')
    fs.mkdirSync(real, { recursive: true })
    fs.writeFileSync(path.join(real, 'out.log'), Buffer.alloc(100 * 1024, 0x61))

    const link = path.join(TMP, 'm1-logs')
    fs.symlinkSync(real, link, 'dir')

    const bytes = readDirSize(link)
    expect(bytes, 'readDirSize 拿不到大小（返回 null）—— du 调用失败了？').not.toBeNull()
    expect(typeof bytes).toBe('number')
    // 100KB 的日志文件 → 至少要报出 100KB（du -sk 只报链接自身 = 0）
    expect(bytes).toBeGreaterThanOrEqual(100 * 1024)
  })

  it('M1-2 真实目录（非软链）同样要能测出大小（两种写法口径一致）', () => {
    const real = path.join(TMP, 'm1-plain-logs')
    fs.mkdirSync(real, { recursive: true })
    fs.writeFileSync(path.join(real, 'out.log'), Buffer.alloc(100 * 1024, 0x61))

    const bytes = readDirSize(real)
    expect(bytes).not.toBeNull()
    expect(bytes).toBeGreaterThanOrEqual(100 * 1024)
  })
})

describe('M2 备份空壳：必须扫到 backups/<时间戳>/shop.sql.gz', () => {
  it('M2-1 每日备份目录里的空壳必须被报出来', () => {
    const backupDir = path.join(TMP, 'm2-backups')
    writeGzip(path.join(backupDir, '20261129-024333', 'shop.sql.gz'), 1)

    const shells = findBackupShells(backupDir)
    expect(shells).toContain('20261129-024333/shop.sql.gz')
    expect(shells.length).toBe(1)
  })

  it('M2-2 顶层（部署前快照）的空壳也要被报出来', () => {
    const backupDir = path.join(TMP, 'm2-backups-top')
    writeGzip(path.join(backupDir, 'pg-dump.predeploy.20261129.sql.gz'), 1)

    const shells = findBackupShells(backupDir)
    expect(shells).toEqual(['pg-dump.predeploy.20261129.sql.gz'])
  })

  it('M2-3 两层子目录里的空壳也要被报出来', () => {
    const backupDir = path.join(TMP, 'm2-backups-deep')
    writeGzip(path.join(backupDir, '20261129-024333', 'inner', 'shop.sql.gz'), 1)

    const shells = findBackupShells(backupDir)
    expect(shells).toEqual([path.join('20261129-024333', 'inner', 'shop.sql.gz')])
  })

  it('M2-4 内容够大的备份**不能**被当成空壳', () => {
    const backupDir = path.join(TMP, 'm2-backups-ok')
    writeGzip(path.join(backupDir, '20261129-024333', 'shop.sql.gz'), 4096)

    const shells = findBackupShells(backupDir)
    expect(shells).toEqual([])
  })

  it('M2-5 空壳太多时最多报 50 个（防扫描拖垮巡检）', () => {
    const backupDir = path.join(TMP, 'm2-backups-many')
    for (let i = 0; i < 60; i++) {
      writeGzip(path.join(backupDir, `2026112${i % 10}-` + '0'.repeat(4) + String(i).padStart(2, '0'), 'shop.sql.gz'), 1)
    }
    const shells = findBackupShells(backupDir)
    expect(shells.length).toBe(50)
  })
})

describe('M4 崩溃重启增量：空基线 = 未知（null），不是 0', () => {
  /** 造一个带基线文件的根目录 */
  function rootWithBaseline (content) {
    const root = fs.mkdtempSync(path.join(TMP, 'm4-'))
    fs.mkdirSync(path.join(root, 'logs'), { recursive: true })
    fs.writeFileSync(path.join(root, 'logs/pm2-restart-baseline.txt'), content, 'utf8')
    return root
  }

  it('M4-1 空基线文件 → null（跳过），不能当成 0（否则增量 = 累计 → 永久误红）', () => {
    const root = rootWithBaseline('')
    expect(readCrashRestartsSinceBaseline(root, 202)).toBe(null)
  })

  it('M4-2 只有空白/换行的基线 → 同样是 null', () => {
    const root = rootWithBaseline('\n  \n')
    expect(readCrashRestartsSinceBaseline(root, 202)).toBe(null)
  })

  it('M4-3 基线不是数字 → null', () => {
    const root = rootWithBaseline('not-a-number')
    expect(readCrashRestartsSinceBaseline(root, 202)).toBe(null)
  })

  it('M4-4 旧格式（纯数字）→ 增量按基线算', () => {
    const root = rootWithBaseline('202')
    expect(readCrashRestartsSinceBaseline(root, 202)).toBe(0)
    expect(readCrashRestartsSinceBaseline(root, 205)).toBe(3)
  })

  it('M4-5 新格式（数字 + 时间戳注释）→ 增量按基线算', () => {
    const root = rootWithBaseline('202\n# baseline written at 2026-12-05T15:04:05Z\n')
    expect(readCrashRestartsSinceBaseline(root, 202)).toBe(0)
    expect(readCrashRestartsSinceBaseline(root, 205)).toBe(3)
  })

  it('M4-6 拿不到当前重启数 → null', () => {
    const root = rootWithBaseline('202')
    expect(readCrashRestartsSinceBaseline(root, null)).toBe(null)
  })

  it('M4-7 没有基线文件 → null', () => {
    const empty = fs.mkdtempSync(path.join(TMP, 'm4-nobase-'))
    expect(readCrashRestartsSinceBaseline(empty, 202)).toBe(null)
  })

  it('M4-8 parseRestartBaseline：三种格式各自的值', () => {
    expect(parseRestartBaseline('')).toBe(null)
    expect(parseRestartBaseline('   ')).toBe(null)
    expect(parseRestartBaseline(null)).toBe(null)
    expect(parseRestartBaseline('abc')).toBe(null)
    expect(parseRestartBaseline('202')).toBe(202)
    expect(parseRestartBaseline('202\n# baseline written at 2026-12-05T15:04:05Z')).toBe(202)
    expect(parseRestartBaseline('\n\n202\n# baseline written at 2026-12-05T15:04:05Z')).toBe(202)
  })
})

describe('M5 遗留临时文件：现行命名必须被认出来（第 86 轮修的假绿）', () => {
  it('M5-1 点号式暂存目录与上传的产物包都要被报出来', () => {
    // 现行暂存目录是 mktemp -d /tmp/universal-shop-deploy.XXXXXX（**点号**），
    // 上传产物是 universal-shop-v<版本>-<sha>.tar.gz —— 旧正则只认 `universal-shop-deploy-`（短横线），
    // 于是新增残留永远看不见，这项会永远停在旧数字上（假绿）。
    const stageDir = '/tmp/universal-shop-deploy.TESTONLY86'
    const tarball = '/tmp/universal-shop-v9.9.9-testonly86.tar.gz'
    fs.mkdirSync(stageDir, { recursive: true })
    fs.writeFileSync(tarball, 'x')
    try {
      const found = findLegacyTempFiles(TMP)
      expect(found, '点号式暂存目录没被认出来').toContain(stageDir)
      expect(found, '上传的产物包没被认出来').toContain(tarball)
    } finally {
      try { fs.rmSync(stageDir, { recursive: true, force: true }) } catch { /* 清理失败不影响断言 */ }
      try { fs.rmSync(tarball, { force: true }) } catch { /* 同上 */ }
    }
  })
})

describe('M2b 备份空壳的 50 上限：超了必须能被说出来（不能静默漏检）', () => {
  it('M2b-1 超过 50 个备份文件时 truncated 必须为 true', () => {
    const backupDir = path.join(TMP, 'm2b-backups-many')
    for (let i = 0; i < 51; i++) {
      writeGzip(path.join(backupDir, `2026120${i % 10}-` + String(i).padStart(4, '0'), 'shop.sql.gz'), 1)
    }
    const shells = findBackupShells(backupDir)
    expect(shells.length).toBe(50)
    // 没有这个标记的话，报告写「没有空壳文件」其实只是「没看到第 51 个之后」—— 假绿
    expect(shells.truncated, '超过 50 个时必须标记 truncated').toBe(true)
  })

  it('M2b-2 不超过 50 个时 truncated 必须是 false', () => {
    const backupDir = path.join(TMP, 'm2b-backups-few')
    for (let i = 0; i < 3; i++) {
      writeGzip(path.join(backupDir, `2026120${i}-0000`, 'shop.sql.gz'), 1)
    }
    const shells = findBackupShells(backupDir)
    expect(shells.length).toBe(3)
    expect(shells.truncated).toBe(false)
  })

  it('M2b-4 解压后超过 1MB 的备份**不能**被当成空壳（execFileSync 默认 maxBuffer 只有 1MB）', () => {
    // 第 86 轮在生产上踩过：生产转储解压后 1.16MB > 默认 maxBuffer 1MB → ENOBUFS →
    // 被 catch 当成 0 字节 → 巡检误报 41 个空壳 + 「部署前快照没有回滚点」。
    const backupDir = path.join(TMP, 'm2b-backups-big')
    writeGzip(path.join(backupDir, '20261206-024042', 'shop.sql.gz'), 2 * 1024 * 1024)
    const shells = findBackupShells(backupDir)
    expect(shells, '2MB 的备份被误判成空壳了').toEqual([])
  })

  it('M2b-3 truncated 不能污染数组比较与 JSON（必须是不可枚举属性）', () => {
    const backupDir = path.join(TMP, 'm2b-backups-json')
    writeGzip(path.join(backupDir, '20261201-0000', 'shop.sql.gz'), 1)
    const shells = findBackupShells(backupDir)
    expect(shells).toEqual(['20261201-0000/shop.sql.gz'])
    expect(JSON.stringify(shells)).not.toContain('truncated')
    expect(Object.keys(shells)).not.toContain('truncated')
  })
})
