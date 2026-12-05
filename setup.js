#!/usr/bin/env node

import DataSeeder from './src/server/seeds/index.js'

console.log('🚀 初始化 Universal Shop...')

async function setup() {
  try {
    await DataSeeder.run()
    
    console.log('')
    console.log('🎉 Universal Shop 初始化完成！')
    console.log('现在可以运行 npm run dev 启动开发服务器')
    console.log('')
    console.log('🔐 管理员账号：admin')
    console.log('   密码：上面 seed 阶段已随机生成并打印（也可用 INIT_ADMIN_PASSWORD / LOCAL_ADMIN_PASSWORD 指定）')
    console.log('   ⚠️ 登录后请立即修改；生产环境不要用 npm run setup（用 scripts/production-deploy-setup.mjs）')
    
  } catch (error) {
    console.error('❌ 初始化失败:', error)
    process.exit(1)
  }
}

setup()
