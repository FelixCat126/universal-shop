import { describe, it, expect } from 'vitest'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { grantPurchasePoints } from '@server/services/pointsService.js'

describe('积分到账通知的事务边界', () => {
  it('PN-1 调用方事务提交前不通知，afterCommit 后才通知', async () => {
    const sequelize = TestDatabase.getSequelize()
    const { User, Notification } = sequelize.models
    const user = await User.create(await TestDataFactory.createUser())
    const transaction = await sequelize.transaction()

    try {
      await grantPurchasePoints(user.id, null, 7, { transaction })
      expect(await Notification.count(), '提交前不得让用户看到未提交积分').toBe(0)
      await transaction.commit()
      expect(await Notification.count(), '提交后必须产生积分到账通知').toBe(1)
    } finally {
      if (!transaction.finished) await transaction.rollback()
    }
  })

  it('PN-2 调用方事务回滚时不发送积分到账通知', async () => {
    const sequelize = TestDatabase.getSequelize()
    const { User, Notification } = sequelize.models
    const user = await User.create(await TestDataFactory.createUser())
    const transaction = await sequelize.transaction()

    try {
      await grantPurchasePoints(user.id, null, 9, { transaction })
      await transaction.rollback()
      expect(await Notification.count()).toBe(0)
    } finally {
      if (!transaction.finished) await transaction.rollback()
    }
  })
})
