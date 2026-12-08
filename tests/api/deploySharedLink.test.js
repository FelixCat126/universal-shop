/**
 * 共享数据软链（部署）第 92 轮事故的护栏
 * ==========================================
 *
 * 事故：scripts/deploy-on-server.sh 里 link_shared 写死 `ln -s "../../$1"` ——
 * 对 database / logs / ssl（直接挂在 release 下）是对的，但 public/uploads 多嵌套一层，
 * 少一层 .. → 指向 releases/public/uploads（不存在）→ express.static 断链 →
 * **商品图全部 404**，而部署照样成功、巡检 15 项全绿。
 *
 * 这里守三件事：
 *   SL-1 建链库对**嵌套名**（public/uploads）也能建出可达的链（真跑 bash，不是看文本）
 *   SL-2 部署脚本必须 source 建链库，且不许再出现写死的 `../../`
 *   SL-3 生产巡检必须有「上传静态目录」这一项（不许被顺手删掉）
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const LIB = path.join(ROOT, 'scripts/lib/link-shared.sh')
const DEPLOY = path.join(ROOT, 'scripts/deploy-on-server.sh')
const HEALTH = path.join(ROOT, 'scripts/production-health-check.mjs')

describe('共享数据软链护栏', () => {
  it('SL-1 建链库对嵌套名（public/uploads）也必须建出可达的链', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'link-shared-'))
    try {
      const deploy = path.join(tmp, 'deploy')
      const release = path.join(tmp, 'releases', '20260101000000-abc1234')
      fs.mkdirSync(path.join(deploy, 'public/uploads/products'), { recursive: true })
      fs.mkdirSync(path.join(deploy, 'database'), { recursive: true })
      fs.mkdirSync(release, { recursive: true })
      fs.writeFileSync(path.join(deploy, 'public/uploads/products/a.webp'), 'img')

      const script = [
        'set -euo pipefail',
        'source "$1"',
        'link_shared database "$2" "$3"',
        'link_shared public/uploads "$2" "$3"',
        'cat "$3/public/uploads/products/a.webp"'
      ].join('\n')
      const out = execFileSync('bash', ['-c', script, 'bash', LIB, deploy, release], { encoding: 'utf8' })
      expect(out.trim(), '嵌套名建出来的链必须真能读到共享数据里的文件').toBe('img')
      expect(fs.existsSync(path.join(release, 'database')), 'database 链也要可达').toBe(true)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('SL-2 部署脚本必须 source 建链库，且不许再写死 ../../', () => {
    const src = fs.readFileSync(DEPLOY, 'utf8')
    expect(src).toMatch(/source "\$\{DEPLOY_SCRIPT_DIR\}\/lib\/link-shared\.sh"/)
    // 只盯共享数据那一处：legacy 版本登记（ln -s "../../${base}"）链接的是顶层条目，深度是对的
    expect(src, '共享数据软链不许再写死相对路径（嵌套名会断链）').not.toMatch(/ln -s "\.\.\/\$1"/)
    expect(src).toMatch(/link_shared "public\/uploads" "\$\{DEPLOY_PATH\}" "\$\{RELEASE_DIR\}"/)
  })

  it('SL-3 生产巡检必须有「上传静态目录」这一项', () => {
    const src = fs.readFileSync(HEALTH, 'utf8')
    expect(src).toMatch(/name: '上传静态目录'/)
    expect(src, '必须真的检查 public/uploads 是否可达').toMatch(/public\/uploads/)
  })
})
