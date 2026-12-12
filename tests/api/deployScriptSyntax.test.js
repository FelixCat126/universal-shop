/**
 * 部署脚本的语法与写法门禁（第 86 轮）
 * =========================================
 *
 * 这一轮在部署脚本里抓到两类**只有真跑才会暴露**的 bug：
 *
 *   1. 坏的参数替换：`DEPLOYED_MIGRATIONS="${( ... )}"` —— 本意是命令替换 `$( ... )`。
 *      `bash -n` **查不出来**（它是运行期展开错误），真跑到那一行会
 *      `bad substitution` 直接中止部署；而包里只要含不可逆迁移就会走到那一行。
 *   2. `$var` 紧跟全角字符：UTF-8 locale 下 bash 会把全角字节并进变量名，
 *      `set -u` 直接退出 —— 部署在服务器上中止（macOS 上不一定复现）。
 *
 * 两条都是「本地看着没事、上服务器才炸」，所以用静态门禁钉住。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** 允许用环境变量指向别处的脚本副本（反向验证时用 /tmp 里的副本） */
const ROOT = process.env.DEPLOY_SCRIPTS_DIR ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPTS = ['scripts/deploy-aliyun.sh', 'scripts/deploy-on-server.sh', 'scripts/deploy-lock.sh', 'package.sh']

describe('部署脚本语法（bash -n）', () => {
  for (const rel of SCRIPTS) {
    it('DS-1 ' + rel + ' 通过 bash -n', () => {
      const file = path.join(ROOT, rel)
      expect(fs.existsSync(file), rel + ' 不存在').toBe(true)
      // 语法错会抛；这里只要求不抛
      execFileSync('bash', ['-n', file], { stdio: 'pipe' })
    })
  }
})

describe('部署脚本里的两类坏写法', () => {
  it('DS-2 没有 "${( ... )}" 这种坏参数替换（bash 会 bad substitution 直接中止部署）', () => {
    const hits = []
    for (const rel of SCRIPTS) {
      const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (line.trim().startsWith('#')) return // 注释里会引用这个写法做说明
        if (line.includes('${(')) hits.push(rel + ':' + (i + 1) + ': ' + line.trim())
      })
    }
    expect(hits, '发现坏的参数替换写法（应写成 $( ... )）').toEqual([])
  })

  it('DS-4 内嵌 node 脚本（$(cat <<\'NODE_EOF\' …)）里不得出现单引号', () => {
    // bash 3.2 解析命令替换时会把 heredoc 里的单引号当成引号开始 → 一路找到文件尾，
    // 报 `unexpected EOF while looking for matching '`；而默认 bash 5.x 能过，
    // 所以 `bash -n` 查不出来（RP-13 只在 macOS 上才会暴露）。这里做静态检查，CI 也能抓。
    const file = path.join(ROOT, 'scripts/deploy-on-server.sh')
    const src = fs.readFileSync(file, 'utf8')
    const start = src.indexOf("<<'NODE_EOF'")
    expect(start, '找不到 NODE_EOF heredoc（脚本结构变了？）').toBeGreaterThan(-1)
    const bodyStart = src.indexOf('\n', start) + 1
    const end = src.indexOf('\nNODE_EOF', bodyStart)
    expect(end, '找不到 NODE_EOF 结束标记').toBeGreaterThan(bodyStart)
    const body = src.slice(bodyStart, end)
    const hits = []
    body.split('\n').forEach((line, i) => {
      if (line.includes("'")) hits.push('第 ' + (i + 1) + ' 行: ' + line.trim())
    })
    expect(hits, '内嵌 node 脚本里出现了单引号（bash 3.2 会解析失败）').toEqual([])
  })

  it('DS-5 PM2 切换块：必须比对 cwd，路径不一致时 delete + start，一致才 reload --update-env', () => {
    // 这段就是第 86 轮在生产上把部署卡住的地方（reload 不改 script/cwd → 仍跑旧代码）。
    // 以前没有任何门禁覆盖它 —— 改坏了要等下一次部署才知道。
    const src = fs.readFileSync(path.join(ROOT, 'scripts/deploy-on-server.sh'), 'utf8')
    expect(src, '必须比对 pm_cwd（只比 script path 会漏掉 cwd 没变的情况）').toMatch(/pm_cwd/)
    const del = src.indexOf('pm2 delete universal-shop')
    const start = src.indexOf('pm2 start ecosystem.config.cjs', del)
    expect(del, '路径不一致时必须 pm2 delete（reload 不会改 script/cwd）').toBeGreaterThan(-1)
    expect(start, 'delete 之后必须 pm2 start ecosystem.config.cjs').toBeGreaterThan(del)
    expect(src, '路径一致时必须带 --update-env reload').toMatch(/pm2 reload ecosystem\.config\.cjs --update-env/)
  })

  it('DS-6 macOS 打包不让 node-pre-gyp 无限等待 GitHub 预编译包', () => {
    const src = fs.readFileSync(path.join(ROOT, 'package.sh'), 'utf8')
    const npmCi = src.indexOf('if npm ci')
    const darwin = src.indexOf('if [[ "$(uname -s)" == "Darwin" ]]')
    const sourceFlag = src.indexOf('export npm_config_build_from_source=true')
    expect(npmCi, '找不到 npm ci 调用').toBeGreaterThan(-1)
    expect(darwin, 'macOS 必须在安装依赖前切到本地源码编译').toBeGreaterThan(-1)
    expect(sourceFlag, '缺少 node-pre-gyp 的 build-from-source 开关').toBeGreaterThan(darwin)
    expect(sourceFlag, '源码编译开关必须在 npm ci 之前生效').toBeLessThan(npmCi)
  })

  it('DS-7 npm ci 失败诊断只能选择当前项目 cwd 的日志', () => {
    const src = fs.readFileSync(path.join(ROOT, 'package.sh'), 'utf8')
    expect(src).toContain('grep -qF "verbose cwd ${PKG_SELF_DIR}"')
    expect(src).toContain('while IFS= read -r candidate')
    expect(src, '不能再拿全机最新日志冒充本项目日志').not.toContain('latest_log="$(ls -t')
  })

  it('DS-3 没有「$var 紧跟全角字符」（UTF-8 locale 下会被并进变量名，set -u 直接退出）', () => {
    // 不用 [^\x00-\x7F] 这种控制字符区间（eslint no-control-regex 会拦），
    // 改成「先找出 $var，再看它后面那个字符是不是非 ASCII」
    const varRe = /\$[A-Za-z_][A-Za-z0-9_]*/g
    const hits = []
    for (const rel of SCRIPTS) {
      const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (line.trim().startsWith('#')) return
        varRe.lastIndex = 0
        let m
        while ((m = varRe.exec(line)) !== null) {
          const next = line[m.index + m[0].length]
          if (next && next.charCodeAt(0) > 127) {
            hits.push(rel + ':' + (i + 1) + ': ' + line.trim())
            break
          }
        }
      })
    }
    expect(hits, '发现 $var 紧跟非 ASCII 字符（应写成 ${var}）').toEqual([])
  })
})
