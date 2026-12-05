/**
 * 不许预置明文弱口令（第 84 轮）
 * ================================
 *
 * 仓库里长期写着 admin / 123456：弱口令扫描会红、违反 README「不预置任何明文账号」，
 * 而且**全新安装**（package.sh 生成的 install.sh 会跑 `npm run setup`）会直接建出弱口令超管。
 *
 *   ND-1 seeder / setup.js / package.sh 里不许再出现被引号包住的 123456
 *   ND-2 seeder 必须支持 INIT_ADMIN_PASSWORD，并且有随机生成
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.cwd())

describe('不许预置明文弱口令', () => {
  it('ND-1 三个文件里不许出现被引号包住的 123456', () => {
    for (const f of ['src/server/seeds/index.js', 'setup.js', 'package.sh']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
      expect(src, f + ' 里还有硬编码的默认口令').not.toMatch(/['"`]123456['"`]/)
    }
  })

  it('ND-2 seeder 必须支持 INIT_ADMIN_PASSWORD 且有随机生成', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/server/seeds/index.js'), 'utf8')
    expect(src, '新建管理员必须支持 INIT_ADMIN_PASSWORD').toMatch(/INIT_ADMIN_PASSWORD/)
    expect(src, '必须有随机口令生成').toMatch(/randomBytes|randomAdminPassword/)
  })
})
