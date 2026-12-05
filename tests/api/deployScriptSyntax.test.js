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
const SCRIPTS = ['scripts/deploy-aliyun.sh', 'scripts/deploy-on-server.sh', 'package.sh']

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
