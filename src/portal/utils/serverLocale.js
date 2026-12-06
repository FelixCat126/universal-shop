/**
 * 门户给「服务端消息降级」用的 locale（第 86 轮）。
 *
 * 为什么不能直接 `localStorage.getItem('language')`：
 *   i18n 那边是 `resolveLocale(localStorage.getItem('language'))`（脏值会被归一，缺失回落默认），
 *   拦截器如果拿原始值，降级判定就会和界面语言错位 —— 脏值时泰文界面可能仍显示中文。
 */
import { resolveLocale } from '../i18n/index.js'

export function getPortalServerLocale () {
  return resolveLocale(localStorage.getItem('language'))
}
