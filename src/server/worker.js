import 'dotenv/config'
import './models/index.js'
import sequelize from './config/database.js'
import { logger } from './utils/logger.js'
import { startOrderTimeoutSweeper } from './services/orderTimeoutService.js'
import { startGuestAccountCleanup } from './services/guestAccountCleanup.js'
import { startRetentionCleanup } from './services/retentionService.js'
import { startExportJobWorker } from './services/exportJobService.js'

const timers = []
let shuttingDown = false

async function startWorker () {
  await sequelize.authenticate()
  logger.info('Worker 进程数据库连接成功，启动后台任务...')

  timers.push(startOrderTimeoutSweeper())
  timers.push(startGuestAccountCleanup())
  timers.push(startExportJobWorker())
  timers.push(startRetentionCleanup())

  logger.info('Worker 进程所有后台任务已启动', { count: timers.length })
}

async function shutdown (signal) {
  if (shuttingDown) return
  shuttingDown = true
  logger.info(`Worker 进程收到 ${signal}，停止后台定时任务...`)

  for (const timer of timers) {
    if (timer && typeof timer.stop === 'function') {
      try {
        timer.stop()
      } catch (err) {
        logger.error('停止 Worker 定时任务失败', { err: err?.message })
      }
    } else if (timer) {
      clearInterval(timer)
    }
  }

  await sequelize.close().catch(() => {})
  process.exit(0)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

startWorker().catch((err) => {
  logger.error('Worker 进程启动失败', { err: err?.message, stack: err?.stack })
  process.exit(1)
})
