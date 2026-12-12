/**
 * 仓库泄密扫面门禁（第 111 轮）
 * ==============================
 *
 * ## 为什么要有
 *
 * 密钥进仓库是最难撤回的事故 —— git 历史里永远挖得出来。
 * 本门禁静态扫**被 git 追踪的文件**：
 *   · SC-1 不追踪任何 .env（deploy.env / .env 含真实凭据）
 *   · SC-2 无私钥块（-----BEGIN ... PRIVATE KEY-----）
 *   · SC-3 src/ 无「明文密码/密钥赋值」
 *   · SC-4 deploy.env.example 只含占位符（防有人把真值填进 example）
 *
 * ## 已知白名单（有意、仅测试环境，写明理由）
 *
 *   · tests/ 里的 E2E 凭据（E2eAdmin#2026 等）—— 只打本地测试环境
 *   · scripts/bench-api.mjs 与 vitest/playwright 配置里的默认 JWT 密钥
 *     —— 仅在环境变量未设置时兜底使用，生产 .env 必有真值覆盖
 *
 * ## 用例
 *
 *   SS-1 git 不追踪 .env
 *   SS-2 无私钥块
 *   SS-3 src/ 无明文凭据赋值
 *   SS-4 deploy.env.example 无真值
 */
import { describe, it, expect } from 'vitest'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')

/** git 追踪的文件清单（含空格转义还原） */
function trackedFiles () {
  const out = execSync('git ls-files -z', { cwd: ROOT, encoding: 'buffer' })
  return out.toString('utf8').split('\0').filter(Boolean)
}

describe('仓库泄密扫面', () => {
  it('SS-1 git 不追踪 .env（deploy.env.example 除外）', () => {
    const files = trackedFiles()
    const bad = files.filter(
      (f) => /(^|\/)\.env($|\.)/.test(f) || /deploy\.env$/.test(f)
    )
    expect(
      bad.join('\n'),
      'git 正在追踪含真实凭据可能性的 .env 文件（密钥进了历史就撤不回）：\n' + bad.join('\n')
    ).toBe('')
  })

  it('SS-2 仓库无私钥块', () => {
    const files = trackedFiles().filter((f) =>
      /\.(js|mjs|ts|json|md|pem|key|conf|txt|example)$/.test(f)
    )
    const hits = []
    for (const f of files) {
      const full = path.join(ROOT, f)
      if (!fs.existsSync(full)) continue
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(fs.readFileSync(full, 'utf8'))) {
        hits.push(f)
      }
    }
    expect(
      hits.join('\n'),
      '仓库里有私钥块（立即轮换该密钥并从历史清除）：\n' + hits.join('\n')
    ).toBe('')
  })

  it('SS-3 src/ 无明文凭据赋值', () => {
    const files = trackedFiles().filter(
      (f) => f.startsWith('src/') && !f.includes('/i18n/')
    )
    const findings = []
    for (const f of files) {
      const full = path.join(ROOT, f)
      if (!fs.existsSync(full)) continue
      const src = fs.readFileSync(full, 'utf8')
      // password/secret/... = '不透明长 token'（无空格）才算可疑。
      // i18n 标签（'Change Password' 带空格、是自然语言）不是凭据。
      // ⚠️ 每行新建非全局正则：/g 的 String.match 返回全匹配数组、无捕获组
      const re = new RegExp(
        '(?:password|passwd|secret|api[_-]?key|private[_-]?key)\\s*[:=]\\s*[\'"]([^\'"]{12,})[\'"]',
        'i'
      )
      for (const line of src.split('\n')) {
        const t = line.trim()
        if (/^[*/]/.test(t)) continue
        const m = t.match(re)
        // 泰语不使用词间空格 —— 泰文字符一律视为自然语言（i18n 标签）
        if (
          m &&
          !m[1].includes(' ') &&
          !/[\u4e00-\u9fae\u0e00-\u0e7f]/.test(m[1])
        ) {
          findings.push(`${f}: ${t.slice(0, 90)}`)
        }
      }
    }
    expect(
      findings.join('\n'),
      'src/ 出现明文凭据赋值（真实凭据必须走环境变量）：\n' + findings.join('\n')
    ).toBe('')
  })

  it('SS-4 deploy.env.example 只含占位符', () => {
    const example = fs.readFileSync(
      path.join(ROOT, 'deploy.env.example'),
      'utf8'
    )
    // 只拦「真实值形态」：真实 IPv4 / 真实域名（非 example/your 占位符）
    // 注释里的示例命令（占位符'强密码'）不算 —— 只拦真实值形态
    const mustBePlaceholder = [
      /DEPLOY_HOST=\d+\.\d+\.\d+\.\d+/,
      /DEPLOY_PUBLIC_URL=https:\/\/(?!your-)/
    ]
    const hits = mustBePlaceholder
      .filter((re) => re.test(example))
      .map((re) => `example 命中真实值形态：${re}`)
    expect(
      hits.join('\n'),
      'deploy.env.example 出现了疑似真值的配置（example 必须全是占位符）：\n' + hits.join('\n')
    ).toBe('')
  })
})
