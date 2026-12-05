/**
 * 密钥的**常量时间**比较
 * ========================
 *
 * ## 为什么
 *
 * 普通的 `a !== b` 会在**第一个不同的字节**处提前返回 ——
 * 攻击者可以靠响应时间差逐字节猜出密钥（时序攻击）。
 * 对"初始化超级管理员口令"这种一次性密钥，必须用常量时间比较。
 *
 * ## 长度不等怎么办
 *
 * crypto.timingSafeEqual 要求两个 buffer **等长**，否则直接抛异常
 *（而抛异常与不抛异常的耗时差异，本身又是一次信息泄露）。
 * 所以这里先各自做一次 SHA-256 再比摘要：摘要长度固定（32 字节），
 * 长度不同也不会抛，长度信息也不会从比较过程里漏出去。
 */
import crypto from 'node:crypto'

/**
 * @param {unknown} provided 调用方给出的值
 * @param {unknown} expected 服务端期望的值
 * @returns {boolean} 是否相等（比较耗时与内容无关）
 */
export function safeCompareSecret (provided, expected) {
  const a = crypto.createHash('sha256').update(String(provided ?? ''), 'utf8').digest()
  const b = crypto.createHash('sha256').update(String(expected ?? ''), 'utf8').digest()
  return crypto.timingSafeEqual(a, b)
}