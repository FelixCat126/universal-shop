/**
 * 覆盖率门禁自身的守卫测试（第 73 轮：改成校验**生效**的那份配置）
 * ===========================================================
 *
 * 背景：这道门禁曾经**完全空转** —— 配置写成了
 *   thresholds: { global: {...}, 'src/server/controllers/': {...} }
 * 而 Vitest 1.6 只认**顶层数字键** + 带 `**` 的 glob：
 *   - `global` 被当成 glob 模式，匹配不到任何文件 → 该分组为空 → 直接跳过
 *   - 'src/server/controllers/'（尾斜杠）同样匹配不到文件
 * 结果：branches 64% < 写的 70%，CI 照样绿 —— 门禁是假的。
 *
 * 门禁本身没有测试，就意味着有人再写错格式时没人会发现。
 * 这里把它钉住：
 *   CG-1 顶层必须有数字键（statements/branches/functions/lines）
 *   CG-2 不能出现 `global` 子对象（Vitest 1.6 不认，会被当成 glob）
 *   CG-3 每个 glob 键都必须真的匹配到文件（否则是死门槛）
 *   CG-4 门槛值不能是 0（0 意味着永不失败）
 *
 * ⚠️ 第 73 轮：**校验的对象换了**
 *   以前这里 `import config from '../../vitest.config.js'` ——
 *   但 `npm run test:coverage` 和 `scripts/ci-run-tests.mjs` 用的其实是
 *   **vitest.coverage.config.js**（它把 coverage.include 收窄成"只统计 src/server 下的 .js"）。
 *   于是门禁校验的是**没人用的那份配置**：
 *   生效配置里的 include 要是哪天写错了、或者 include 收窄到某个空目录，
 *   门槛照样"通过"（一个文件都没匹配到 → 没有覆盖率 → 也不违反阈值）。
 *   现在改为校验 **vitest.coverage.config.js**（真正生效的那份）。
 *
 * 另外钉住两条"配置与实际用法一致"的约束：
 *   CG-5 生效配置的 include 必须明确、且每个 glob 都真的匹配到文件
 *   CG-6 生效配置必须从基础配置派生（阈值不能各写一份）
 *   CG-7 CI 执行器用的必须是这份生效配置
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import baseConfig from '../../vitest.config.js'
import coverageConfig from '../../vitest.coverage.config.js'

/** **生效**的覆盖率配置（test:coverage / ci-run-tests.mjs 用的就是它） */
const effective = coverageConfig.test.coverage
const thresholds = effective.thresholds
const include = effective.include
const ROOT = path.resolve(process.cwd())

/**
 * 把 glob 还原成"它指向的目录"。
 *   - 'src/server/controllers/**' → 'src/server/controllers'
 *   - "src/server/ 下面所有 .js" 这种写法 → 'src/server'
 *   （注意：块注释里不能出现连续的 星号+斜杠 —— 那会提前结束注释）
 */
function globToDir (glob) {
  const withoutExt = glob.replace(/\.(js|vue|ts|jsx|tsx|mjs|cjs)$/, '')
  return withoutExt.split('/**')[0].replace(/\/$/, '')
}

/** glob 关心的扩展名：带 .js 后缀的 → ['.js']；不带后缀的 → ['.js'] */
function globExts (glob) {
  const m = glob.match(/\.(js|vue|ts|jsx|tsx|mjs|cjs)$/)
  return m ? ['.' + m[1]] : ['.js']
}

/** 递归数目录里的文件（限深度，避免把整个仓库扫一遍） */
function countFiles (dir, exts, depth = 4) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let n = 0
  for (const e of entries) {
    if (e.isDirectory()) {
      if (depth > 0) n += countFiles(path.join(dir, e.name), exts, depth - 1)
    } else if (exts.some(ext => e.name.endsWith(ext))) {
      n++
    }
  }
  return n
}

describe('覆盖率门禁配置（校验生效的那份：vitest.coverage.config.js）', () => {
  it('CG-1 顶层必须是数字键（这才是 Vitest 1.6 认的全局门槛）', () => {
    expect(thresholds, '生效配置必须有 thresholds').toBeTruthy()
    for (const key of ['statements', 'branches', 'functions', 'lines']) {
      expect(typeof thresholds[key], `thresholds.${key} 必须是数字`).toBe('number')
    }
  })

  it('CG-2 不能用 global 子对象（会被当成 glob 匹配不到文件 → 门槛失效）', () => {
    expect(thresholds.global).toBeUndefined()
  })

  it('CG-3 每个 glob 键都要真的匹配到文件（死门槛等于没门槛）', () => {
    const globKeys = Object.keys(thresholds).filter(k => !['statements', 'branches', 'functions', 'lines', 'perFile', 'autoUpdate'].includes(k))
    expect(globKeys.length).toBeGreaterThan(0)

    for (const glob of globKeys) {
      // 把 'src/server/controllers/**' 还原成目录前缀再数文件
      const dir = globToDir(glob)
      const abs = path.join(ROOT, dir)
      expect(fs.existsSync(abs), `glob ${glob} 对应的目录不存在`).toBe(true)

      const files = countFiles(abs, globExts(glob))
      expect(files, `glob ${glob} 没有匹配到任何文件`).toBeGreaterThan(0)
    }
  })

  it('CG-4 门槛值不能是 0（0 意味着永不失败）', () => {
    const collect = (obj) => Object.entries(obj)
      .filter(([k]) => ['statements', 'branches', 'functions', 'lines'].includes(k))
      .flatMap(([, v]) => (typeof v === 'object' ? collect(v) : [[null, v]]))
    for (const [, v] of collect(thresholds)) {
      expect(v).toBeGreaterThan(0)
    }
  })

  /**
   * CG-5：include 必须**明确**且**真的匹配到文件**。
   *
   * 为什么重要：include 收窄错了（比如写成 src/server/model/** 手滑写成
   * src/server/model/），匹配不到任何文件 → 覆盖率为空 → 门槛"通过" ——
   * 又是空转。生效配置目前只覆盖**后端**（src/server 下的 .js），
   * 这是有意为之（前端组件测试在 vitest.vue.config.js 里单独跑，
   * 混进来会因为 environment 不同而整片失败）—— 这一点在
   * vitest.coverage.config.js 的注释里写明了，这里把它钉住。
   */
  it('CG-5 生效配置的 include 必须明确、每个 glob 都匹配到文件（当前口径：只覆盖后端）', () => {
    expect(Array.isArray(include), 'include 必须是数组').toBe(true)
    expect(include.length, 'include 不能为空（空 = 什么都没统计 = 门槛空转）').toBeGreaterThan(0)

    for (const glob of include) {
      expect(typeof glob, 'include 里每一项都必须是 glob 字符串').toBe('string')
      const dir = globToDir(glob)
      const abs = path.join(ROOT, dir)
      expect(fs.existsSync(abs), `include ${glob} 对应的目录不存在`).toBe(true)
      const files = countFiles(abs, globExts(glob))
      expect(files, `include ${glob} 没有匹配到任何文件`).toBeGreaterThan(0)
    }

    // 只覆盖后端：不含 portal / admin（前端另有一套配置）
    const frontends = include.filter(g => /src\/(portal|admin|partner)\//.test(g))
    expect(frontends, '生效配置只应覆盖后端（前端由 vitest.vue.config.js 负责）').toEqual([])
    expect(include.some(g => g.includes('src/server/')), '生效配置必须覆盖 src/server').toBe(true)
  })

  /**
   * CG-6：生效配置必须**从基础配置派生**。
   * 两份配置各写一份 thresholds → 迟早有一份被改掉而没人发现
   * （以前就是这个坑：门禁看的那份根本没人用）。
   */
  it('CG-6 生效配置必须从 vitest.config.js 派生（阈值只有一处来源）', () => {
    expect(effective.thresholds).toBe(baseConfig.test.coverage.thresholds)
    expect(effective.provider).toBe(baseConfig.test.coverage.provider)
    expect(effective.reporter).toEqual(baseConfig.test.coverage.reporter)
  })

  /**
   * CG-7：CI 执行器（scripts/ci-run-tests.mjs）必须用**这份**生效配置。
   * 门禁钉住的是 vitest.coverage.config.js；CI 要是还在用别的配置，
   * 门禁就又变成"校验没人用的那份"。
   */
  it('CG-7 CI 执行器用的必须是生效配置 vitest.coverage.config.js', () => {
    const ciRunner = fs.readFileSync(path.join(ROOT, 'scripts/ci-run-tests.mjs'), 'utf8')
    expect(ciRunner, 'scripts/ci-run-tests.mjs 必须引用 vitest.coverage.config.js')
      .toContain('vitest.coverage.config.js')
  })
})
