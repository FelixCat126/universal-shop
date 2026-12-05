#!/usr/bin/env node

/**
 * 生产数据不变量校验（只读 CLI）
 *
 * 用途：定时/手动检查「账实是否相符」——
 *   积分余额 = 流水累计、订单金额 = 明细之和、库存不为负、
 *   已用券挂得上订单、已支付订单有支付时间……
 *
 * **只读**：全程只有 SELECT，绝不写库。
 *
 * 用法：
 *   # 校验测试库
 *   DATABASE_URL_TEST=postgres://... npm run check:invariants
 *
 *   # 校验生产库（必须显式确认，防止手滑在生产上跑重查询）
 *   DATABASE_URL=postgres://... npm run check:invariants -- --allow-production
 *
 *   # 指定 schema（测试库用；生产是 public，不用传）
 *   npm run check:invariants -- --schema=myschema
 *
 *   # 调整"近期严格"类检查的窗口天数（默认 30）
 *   npm run check:invariants -- --recent-days=7
 *
 * 退出码：
 *   0 = 全部通过
 *   1 = 有数据违规
 *   2 = 参数/环境不对（没跑起来）
 *   3 = **查询本身失败**（连不上库 / 没权限）—— 跟"数据有问题"是两回事
 *   4 = **部分检查超时**（其余通过）—— 跟"数据有问题"也是两回事（第 86 轮新增）
 *
 * 为什么单独给超时一个码：每条检查现在有独立的 statement_timeout（默认 30s），
 * 单条查不动时结果里 `violations: -1` + `status: 'timeout'`。
 * 以前它和"连接/权限问题"混在同一个退出码 3 里，巡检会报红并写"连接/权限问题"——
 * 读起来像数据库坏了，其实只是数据量涨上去后某条反连接跑不完。
 *
 * ## ⚠️ 为什么自己读 .env（第 70 轮）
 *
 * 这个脚本**原来不读 .env**（加载 .env 的是 app.js，而脚本只 import
 * config/database.js）→ 在服务器上直接跑，它拿**空的环境变量**去连 →
 * `password authentication failed for user "shop"` →
 * 25 项检查全部"查询失败"，而汇总行写着"**25 项检查未通过**"，
 * 读起来像**生产数据崩了**（其实只是一次连接串没传对）。
 *
 * 所以：脚本自己 `import 'dotenv/config'`，跟应用、跟其它脚本
 * （backup-db / restore-db / force-password-reset …）保持一致。
 */

import 'dotenv/config'
import { checkDataInvariants } from '../src/server/utils/dataInvariants.js'

const args = process.argv.slice(2)
const allowProduction = args.includes('--allow-production')
const jsonOut = args.includes('--json')
const only = (args.find(a => a.startsWith('--only=')) || '').replace('--only=', '')
/**
 * --run=<name1,name2,...>：**只跑**这几条检查（真的少跑 → 少占数据库）。
 *
 * 与 --only 的区别（很重要，别混）：
 *   --only=xxx  只是**过滤输出**（检查照跑全量）→ 不省任何开销；
 *   --run=xxx   **只跑**列出来的检查 → 真的少跑查询。
 *
 * 为什么要有（第 86 轮 M12）：全量 25 条里有 8 条是**无过滤的反连接**
 * （order_items→orders / order_items→products / after_sales→orders /
 *   after_sales→users / carts→products / point_transactions→users /
 *   orders→users / partner_orders→partners）→ 每次都做全表 hash anti-join，
 *   开销随订单量线性增长。数据涨上去以后，巡检会超时 ——
 *   于是要么只跑最关键的几条，要么把窗口缩小（--recent-days）。
 *
 * ⚠️ 实现说明：CHECKS 是 utils/dataInvariants.js 导出的**同一个数组**，
 *    checkDataInvariants() 遍历的就是它 —— 这里就地过滤它。
 *    本进程内没有别的消费者（CLI 是独立进程），所以安全。
 */
const runOnly = (args.find(a => a.startsWith('--run=')) || '').replace('--run=', '')
// 生产用 public；测试库里表在各自的 schema 里，跑之前用 --schema 指定
const schema = (args.find(a => a.startsWith('--schema=')) || '').replace('--schema=', '')
// 近期窗口天数（"近期严格"类检查的范围）
const recentDays = Number((args.find(a => a.startsWith('--recent-days=')) || '').replace('--recent-days=', '') || 30)
/**
 * --self-test：验证**每条检查自己还会不会响**。
 *
 * 为什么要这个模式：一条"永远绿"的检查比没有检查更危险 ——
 * 它给人虚假的安全感，真出问题那天它不报警；
 * 更糟的是它可能**误报**（把合法数据判成违规），把真问题淹没。
 *
 * 这个模式对每条带 selfTest 的检查：造一份违规数据 → 跑这条检查 → 必须抓到。
 * 抓不到就说明它已经变成假检查了（口径变了、外键加了、检查写错了）。
 *
 * ⚠️ 只能在**测试库**上跑（它会写数据）。
 */
const selfTest = args.includes('--self-test')

const isProd = process.env.NODE_ENV === 'production'

/** 生产库需要显式确认：这些查询在数据量大时并不轻 */
if (isProd && !allowProduction) {
  console.error('❌ 生产环境需要显式确认：请追加 --allow-production')
  console.error('   （这些检查是只读的，但在生产上跑仍会产生数据库负载）')
  process.exit(2)
}

/**
 * ⚠️ 硬闸：自证模式会 **TRUNCATE 表 + 写入违规数据**。
 *
 * 它**绝不能**在生产库上跑 —— --allow-production 只代表"允许只读重查询"，
 * 不代表"允许清库"。这里单独拦一次，不给任何绕过参数。
 *
 * 判定方式：只有 NODE_ENV=test（连 DATABASE_URL_TEST）或显式 --confirm-write 才放行。
 * 其它一律拒绝 —— 因为在 NODE_ENV 未设置时，连接串可能来自 DATABASE_URL，
 * 那可能就是生产库（脚本无法从连接串本身判断是不是生产）。
 */
if (selfTest) {
  if (isProd) {
    console.error('❌ 自证模式（--self-test）会清空表并写入违规数据，禁止在生产环境运行')
    console.error('   请在测试库上执行：NODE_ENV=test DATABASE_URL_TEST=... node scripts/check-data-invariants.mjs --self-test')
    process.exit(2)
  }
  if (process.env.NODE_ENV !== 'test' && !args.includes('--confirm-write')) {
    console.error('❌ 自证模式（--self-test）会清空表并写入违规数据')
    console.error('   当前 NODE_ENV=' + (process.env.NODE_ENV || '(未设置)') + '，连接串可能来自 DATABASE_URL（可能是生产库）')
    console.error('   请改用测试库：NODE_ENV=test DATABASE_URL_TEST=... node scripts/check-data-invariants.mjs --self-test')
    console.error('   （确实知道目标库可清空时，可追加 --confirm-write）')
    process.exit(2)
  }
}

const { default: sequelize } = await import('../src/server/config/database.js')
/**
 * 必须加载模型：自定义检查项（如默认口令比对）要用 sequelize.models，
 * 而模型是在 models/index.js 里注册到 sequelize.models 上的 ——
 * 只 import config/database.js 的话 sequelize.models 是**空对象**，
 * 表现为"Cannot read properties of undefined (reading 'findAll')"。
 * （测试环境因为同进程里 app.js 已经加载过模型而侥幸通过。）
 */
await import('../src/server/models/index.js')

try {
  if (schema) {
    await sequelize.query(`SET search_path TO "${schema}"`)
  }
  // 只跑指定的检查（--run=）→ 真的少跑查询，降低生产库开销
  if (runOnly) {
    const { CHECKS } = await import('../src/server/utils/dataInvariants.js')
    const wanted = new Set(runOnly.split(',').map(s => s.trim()).filter(Boolean))
    for (let i = CHECKS.length - 1; i >= 0; i--) {
      if (!wanted.has(CHECKS[i].name)) CHECKS.splice(i, 1)
    }
    if (!CHECKS.length) {
      console.error('❌ --run 指定的检查名一个都不存在：' + runOnly)
      console.error('   可用名称：' + (await import('../src/server/utils/dataInvariants.js')).CHECKS.map(c => c.name).join(', '))
      process.exit(2)
    }
    console.log('🎯 只跑 ' + CHECKS.length + ' 条检查：' + CHECKS.map(c => c.name).join(', '))
  }
  const results = await checkDataInvariants({ sequelize, recentDays })
  if (selfTest) {
    /**
     * 先跑迁移：自证模式直连的是测试库的 public schema（历史遗留），
     * 那里可能缺新加的列（例如 administrators.must_reset_password）。
     * 迁移是幂等的，跑一遍只会补齐、不会破坏。
     */
    try {
      const { runMigrations } = await import('../src/server/migrations/index.js')
      // 结构变更必须在**同一把咨询锁**下执行（第 86 轮）。
      // 以前这里是裸 runMigrations({ sequelize }) —— 拿的是池子里的连接，
      // 与部署 / 启动并发时两边的 DDL 会互相踩表。
      const { withSchemaLock } = await import('../src/server/utils/schemaLock.js')
      const r = await withSchemaLock(sequelize, (facade) => runMigrations({ sequelize: facade }))
      if (r.applied?.length) console.log('🧱 自证前补跑迁移：' + r.applied.join(', '))
    } catch (e) {
      console.error('❌ 自证前补跑迁移失败:', e.message)
      process.exit(2)
    }

    // 从 utils/dataInvariants.js 取 selfTest 定义
    const { CHECKS } = await import('../src/server/utils/dataInvariants.js')
    // 用项目自己的模型工厂（它连的是同一个库：NODE_ENV=test 时优先 DATABASE_URL_TEST）
    const models = (await import('../src/server/models/index.js')).default
    console.log('🧪 自证模式：逐条验证检查项还能不能抓到违规数据')
    console.log('='.repeat(60))
    let bad = 0
    for (const check of CHECKS) {
      if (check.defensive) {
        console.log(`  🛡️  ${check.name} —— 防御项：${check.defensiveReason}`)
        continue
      }
      if (!check.selfTest) {
        bad++
        console.log(`  ❌ ${check.name} —— 既无 selfTest 也未标 defensive（无法证明它会响）`)
        continue
      }
      // 每条检查前清库，避免上一条的数据干扰
      await sequelize.query(
        'TRUNCATE TABLE order_items, orders, carts, user_coupons, point_transactions, ' +
        'user_point_balances, after_sales, export_jobs, products, users, partners, ' +
        'administrators, coupon_templates RESTART IDENTITY CASCADE'
      )
      try {
        await check.selfTest(models)
        // custom 检查项（如 bcrypt 比对）没有 SQL，直接调它取违规行
        let list
        if (check.custom) {
          const { setInvariantSequelizeRef } = await import('../src/server/utils/dataInvariants.js')
          setInvariantSequelizeRef({ models })
          list = (await check.custom()) || []
        } else {
          const rows = await sequelize.query(check.sql, { replacements: { days: String(recentDays) } })
          list = Array.isArray(rows?.[0]) ? rows[0] : (Array.isArray(rows) ? rows : [])
        }
        if (list.length > 0) {
          console.log(`  ✅ ${check.name} —— 造的违规数据被抓到了（${list.length} 行）`)
        } else {
          bad++
          console.log(`  ❌ ${check.name} —— 造了违规数据却抓不到（❗ 永远绿的假检查）`)
        }
      } catch (e) {
        bad++
        console.log(`  ❌ ${check.name} —— 自证过程出错：${e.message}`)
      }
    }
    console.log('='.repeat(60))
    console.log(bad === 0 ? '✅ 全部检查项都能证明自己会响' : `❌ ${bad} 项检查有问题`)
    process.exitCode = bad === 0 ? 0 : 1
  } else {
  const filtered = only ? results.filter(r => r.name === only) : results

  if (jsonOut) {
    console.log(JSON.stringify(filtered, null, 2))
    // 超时（violations:-1 + status:'timeout'）**不算数据违规**，也不能和"连接/权限失败"混为一谈
    const isTimeout = (r) => r.timedOut === true || r.status === 'timeout'
    const hasViolation = filtered.some(r => r.violations > 0)
    const hasFailure = filtered.some(r => r.violations < 0 && !isTimeout(r))
    const hasTimeout = filtered.some(r => r.violations < 0 && isTimeout(r))
    process.exitCode = hasViolation ? 1 : (hasFailure ? 3 : (hasTimeout ? 4 : 0))
  } else {
    /**
     * 把「查询失败」和「数据违规」**分开**呈现（第 70 轮）。
     *
     * 之前两者混在一起，汇总行统一写"❌ N 项检查未通过" ——
     * 结果**连错库**时（连接串没传对）也是这句话，
     * 读起来像"生产数据崩了 25 项"，实际上**一项检查都没真正跑起来**。
     *
     * 现在：
     *   · 数据违规 → ❌ 逐条列出违规明细
     *   · 查询失败 → ⚠️ 归到一处，并说明"这不是数据问题"
     *   · 一项都没跑起来 → 明确说"无法完成校验"，退出码 3（≠ 1）
     */
    console.log('🔍 数据不变量校验')
    console.log('='.repeat(60))
    const isTimeout = (r) => r.timedOut === true || r.status === 'timeout'
    const violated = filtered.filter(r => r.violations > 0)
    const timedOut = filtered.filter(r => r.violations < 0 && isTimeout(r))
    const failed = filtered.filter(r => r.violations < 0 && !isTimeout(r))
    const passed = filtered.filter(r => r.violations === 0)

    for (const r of passed) {
      console.log(`  ✅ ${r.title}`)
    }
    for (const r of violated) {
      console.log(`  ❌ ${r.title} —— ${r.violations} 条违规（范围：${r.scope}）`)
      for (const d of r.detail) {
        console.log(`       ${JSON.stringify(d)}`)
      }
    }
    for (const r of failed) {
      console.log(`  ⚠️  ${r.title} —— 查询失败：${r.error}`)
    }
    for (const r of timedOut) {
      console.log(`  ⏱️  ${r.title} —— 超时（这次没查成，**不是数据违规**）：${r.error}`)
    }

    console.log('='.repeat(60))
    if (violated.length > 0) {
      console.log(`❌ ${violated.length} 项检查有数据违规`)
      if (failed.length > 0) {
        console.log(`⚠️ 另有 ${failed.length} 项查询失败（连接/权限问题，不是数据违规）`)
      }
      if (timedOut.length > 0) {
        console.log(`⏱️ 另有 ${timedOut.length} 项**超时**（这次没查成，不是数据违规）`)
      }
      process.exitCode = 1
    } else if (failed.length > 0) {
      const noneRan = passed.length === 0
      if (noneRan) {
        console.log('⚠️  没有任何一项检查真正跑起来 —— 这**不是数据有问题**，是查询没跑成功')
        console.log('    （多半是连接串/权限问题：脚本现在会自动读 .env，仍失败请检查 DATABASE_URL）')
      } else {
        console.log(`⚠️  ${failed.length} 项查询失败 —— 这**不是数据违规**，是查询没跑成功`)
        console.log(`    （其余 ${passed.length} 项已通过；连接/权限问题请检查 DATABASE_URL）`)
      }
      if (timedOut.length > 0) {
        console.log(`⏱️ 另有 ${timedOut.length} 项**超时**（这次没查成，不是数据违规）`)
      }
      // 退出码 3：与"数据违规"（1）区分开 —— 定时任务能分辨"数据坏了"和"查不了"
      process.exitCode = 3
    } else if (timedOut.length > 0) {
      console.log(`⏱️  ${timedOut.length} 项检查**超时** —— 这**不是数据违规**，是这次没查完`)
      console.log(`    （其余 ${passed.length} 项已通过；可用 --run= 缩小范围、--recent-days= 缩小窗口，`)
      console.log('     或调大 INVARIANTS_STATEMENT_TIMEOUT_MS）')
      // 退出码 4：只有超时、既无违规也无连接/权限失败 —— 巡检按黄灯处理，不报"数据坏了"
      process.exitCode = 4
    } else {
      console.log('✅ 全部通过')
      process.exitCode = 0
    }
  }
  }
} catch (err) {
  console.error('❌ 校验失败：', err?.message || err)
  process.exitCode = 1
} finally {
  await sequelize.close().catch(() => {})
}
