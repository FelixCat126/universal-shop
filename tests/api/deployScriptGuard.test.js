/**
 * 部署脚本的护栏（第 44 轮；第 84 轮按新的 releases 结构更新）
 * ============================================================
 *
 * ## 最初发现的 bug
 *
 * 旧部署用 rsync -a --delete 直接覆盖 DEPLOY_PATH。--delete 会删掉
 * "本地包里没有、服务器上有"的文件 —— .deploy_initialized 就是这样一个文件：
 * 它标记"这个目录已经初始化过了"，脚本靠它区分首次与增量部署。
 * 它不在包里、也没在排除清单里 → 每次部署都被删掉 → 每一次部署都被当成首次部署。
 *
 * ## 第 84 轮的结构变化
 *
 * 部署改成 releases/<版本>/ + current 软链：rsync 目标从 DEPLOY_PATH 变成 RELEASE_DIR，
 * 并且**不再用 --delete**（版本目录是新建的，不会带进上一版的残留；共享数据
 * .env / database / logs / ssl / public/uploads 留在 DEPLOY_PATH，各版本软链过去）。
 *
 * ## 用例
 *
 *   DS-1 服务器专属文件不进包；用 --delete 时必须全部排除；rsync 目标不能是 DEPLOY_PATH
 *   DS-2 排除清单里不能有通配（会把要同步的代码也排除掉）
 *   DS-3 脚本里的注释必须用 #（bash 会把 JS 风格的块注释当命令执行 —— 第 41 轮的事故）
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPT = path.join(ROOT, 'scripts/deploy-on-server.sh')

/**
 * 服务器上**本地包里没有**、但必须留在服务器上的文件/目录。
 *
 * 每加一个"部署过程自己产生的文件"，都要往这里加一条 ——
 * 否则它可能被复制进版本目录（没有 --delete 时）或被删掉（有 --delete 时）。
 */
const SERVER_ONLY_ENTRIES = [
  '.deploy_initialized', // 首次/增量部署标记（最初那个 bug 的主角）
  '.deps-hash',          // 依赖指纹
  '.env',                // 生产配置（密钥、DSN）
  'database/',           // 备份
  'public/uploads/',     // 用户上传的图片
  'logs/',               // 运行日志
  'ssl/',                // 证书
  'node_modules/',       // 依赖（服务器上按平台装）
  '.pg_migration_done'   // SQLite→PG 迁移标记
]

/** 无论有没有 --delete，这几样都绝不能被复制进版本目录 */
const NEVER_COPY = ['.env', 'database/', 'public/uploads/', 'logs/', 'ssl/', 'node_modules/']

/**
 * 找出 rsync 那条命令（含换行续接）。
 *
 * 目标变量名不写死（RELEASE_DIR / DEPLOY_PATH 都认），并且**两种引号写法都认**：
 *   "\${SOURCE_DIR}/" 与 "\$SOURCE_DIR/"、"\${RELEASE_DIR}/" 与 "\$RELEASE_DIR/"
 * （老版本只认带花括号那一种 → 脚本换个写法，护栏就直接失效）
 *
 * @returns {{text: string, targetVar: string}|null}
 */
function findRsync (script) {
  const m = /rsync\s+-a\b[\s\S]*?(?:"\$\{SOURCE_DIR\}\/"|"\$SOURCE_DIR\/")\s+(?:"\$\{([A-Z_]+)\}\/"|"\$([A-Z_]+)\/")/.exec(script)
  if (!m) return null
  return { text: m[0], targetVar: m[1] || m[2] }
}

const covers = (excludes, entry) =>
  excludes.some(x => x === entry || x === entry.replace(/\/$/, '') || x + '/' === entry)

describe('部署脚本护栏', () => {
  const script = fs.readFileSync(SCRIPT, 'utf8')

  it('DS-1 服务器专属文件一律不进包；目标不能是 DEPLOY_PATH', () => {
    const found = findRsync(script)
    expect(found, '没找到 rsync 命令 —— 脚本结构变了？').toBeTruthy()
    const rsyncCmd = found.text

    const excludes = [...rsyncCmd.matchAll(/--exclude\s+'([^']+)'/g)].map(x => x[1])
    expect(excludes.length, 'rsync 应当有排除清单').toBeGreaterThan(0)

    const leaked = NEVER_COPY.filter(e => !covers(excludes, e))
    expect(
      leaked,
      '这些服务器专属文件没排除 → 会被复制进版本目录：' + leaked.join(', ')
    ).toEqual([])

    /**
     * ⚠️ 无条件断言（不再只在 --delete 时才查）。
     *
     * 以前这段挂在 if (usesDelete) 里，而第 84 轮的脚本**已经不用 --delete**
     * 了（改成 releases/<版本>/ + current 软链）→ 这个分支成了**死代码**，
     * 「SERVER_ONLY_ENTRIES 必须全部排除」这条规则实际上没人守。
     * 现在：不管用不用 --delete，服务器专属文件都不许进包。
     */
    const missing = SERVER_ONLY_ENTRIES.filter(e => !covers(excludes, e))
    expect(
      missing,
      '这些服务器专属文件没有排除 → 会被复制进版本目录：\n  ' + missing.join('\n  ')
    ).toEqual([])

    // 覆盖式部署（目标 = DEPLOY_PATH）没有回滚点；第 84 轮已改成版本目录
    expect(
      found.targetVar,
      'rsync 目标不能是 DEPLOY_PATH 本身（会覆盖上一版本、失去回滚点）—— 应指向 releases/<版本>/'
    ).not.toBe('DEPLOY_PATH')
    // 两种写法都要挡住（脚本换写法不能绕过这条）
    expect(
      /"\$\{DEPLOY_PATH\}\/"/.test(rsyncCmd),
      'rsync 目标不能是 DEPLOY_PATH 本身（会覆盖上一版本、失去回滚点）—— 应指向 releases/<版本>/'
    ).toBe(false)
    expect(
      /"\$DEPLOY_PATH\/"/.test(rsyncCmd),
      'rsync 目标不能是 DEPLOY_PATH 本身（会覆盖上一版本、失去回滚点）—— 应指向 releases/<版本>/'
    ).toBe(false)
  })

  it('DS-2 排除清单里不能有通配（会把要同步的代码也排除掉）', () => {
    const found = findRsync(script)
    expect(found).toBeTruthy()
    const excludes = [...found.text.matchAll(/--exclude\s+'([^']+)'/g)].map(x => x[1])
    const wildcards = excludes.filter(e => e.includes('*') || e === '.' || e === './')
    expect(
      wildcards,
      '排除项里出现通配会把要同步的代码一起排掉：' + wildcards.join(', ')
    ).toEqual([])
  })

  it('DS-3 bash 脚本里的注释必须用 #（JS 风格块注释会被 bash 当命令执行）', () => {
    /**
     * 第 41 轮的事故：脚本里写了 JS 风格的块注释（斜杠星号开头、星号斜杠结尾），
     * bash 把它当成命令执行 → "/bin: Is a directory" → 部署中断、服务停着。
     *
     * 判定：行首（缩进后）出现块注释的开始记号或结束记号，就是可疑写法。
     *
     * ⚠️ 本文件自己的注释里也**不能**出现那两个记号的字面量 ——
     * 否则会提前终止注释（写这个测试时真踩过一次）。
     */
    const lines = script.split('\n')
    const offenders = []
    lines.forEach((line, i) => {
      const t = line.trim()
      if (t.startsWith('/**') || t === '*/' || t.startsWith('/*')) {
        offenders.push('第 ' + (i + 1) + ' 行: ' + t.slice(0, 60))
      }
    })
    expect(
      offenders,
      'bash 脚本里的注释必须用 # ：\n  ' + offenders.join('\n  ')
    ).toEqual([])
  })
})
