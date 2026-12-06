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
  it('ND-1 三个文件里不许出现被引号包住的常见弱口令', () => {
    // 第 86 轮扩名单：以前只查 123456，admin123 / password / 12345678 之类都能过。
    // ⚠️ 不含 `admin` / `password`：它们在种子里是**合法的用户名 / 字段名**（`username: 'admin'`、
    //   `attributes: [..., 'password', ...]`），当弱口令查会误报。只列不可能是标识符的纯弱口令。
    const WEAK = ['123456', '12345678', '123456789', 'admin123', 'qwerty', '111111', 'abc123', '123123', '666666']
    for (const f of ['src/server/seeds/index.js', 'setup.js', 'package.sh']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
      for (const weak of WEAK) {
        // 引号字符类用十六进制转义（\x27 单引号 / \x22 双引号 / \x60 反引号），避免引号嵌套
        expect(src, f + ' 里还有硬编码的默认弱口令：' + weak)
          .not.toMatch(new RegExp('[\x27\x22\x60]' + weak + '[\x27\x22\x60]'))
      }
    }
  })

  it('ND-2 seeder 必须支持 INIT_ADMIN_PASSWORD 且有随机生成', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/server/seeds/index.js'), 'utf8')
    expect(src, '新建管理员必须支持 INIT_ADMIN_PASSWORD').toMatch(/INIT_ADMIN_PASSWORD/)
    expect(src, '必须有随机口令生成').toMatch(/randomBytes|randomAdminPassword/)
  })
})
