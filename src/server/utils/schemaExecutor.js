/**
 * 结构准备（prepareSchema）的执行器
 * =============================
 *
 * ## 为什么需要它
 *
 * pg_advisory_lock 是**连接级**的锁：结构准备必须与拿锁在**同一条连接**上执行，
 * 否则锁形同虚设（多实例并发部署时照样互相踩表）。
 *
 * app.js 的启动链（runSchemaPhase）会：
 *   1. 从池子里取一条**专属连接**并在它上面拿锁；
 *   2. 造一个"绑定到这条连接"的 sequelize 门面（query 一律走这条连接）；
 *   3. 把这个门面 bind 到本模块 → prepareSchema 里的所有查询都落在同一条连接上。
 *
 * 用模块级绑定（而不是给 20 个函数逐个加参数）是为了改动最小。
 */
import sequelize from '../config/database.js'

/** 当前使用的 sequelize 句柄 */
let execSequelize = sequelize

/** 把结构准备绑定到指定连接上的门面（见 app.js 的 runSchemaPhase） */
export function bindSchemaExecutor (bound) {
  execSequelize = bound
}

/** 恢复默认执行器 */
export function resetSchemaExecutor () {
  execSequelize = sequelize
}

/** 取当前执行器 */
export function getSchemaExecutor () {
  return execSequelize
}