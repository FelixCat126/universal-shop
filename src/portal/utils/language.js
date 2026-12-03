import { ref } from 'vue'
import { resolveLocale, DEFAULT_LOCALE } from '../i18n/index.js'

// 当前语言状态（与localStorage同步）
//
// ⚠️ 第 78 轮：这里的默认值以前是 'th-TH'，而 i18n 实例的默认值是 'zh-CN'
// —— 同一页面上「界面语言」和「商品字段语言」各走各的默认值：
// 首帧界面是中文，商品名却按泰文去取 `name_th`。
// 现在统一成 i18n 的默认值，并且**只认白名单里的语言码**
// （localStorage 里的值可能已经被写坏了）。
const currentLanguage = ref(resolveLocale(localStorage.getItem('language'), DEFAULT_LOCALE))

/**
 * 获取当前语言的值
 * 用于处理后端返回的多语言字段数据
 * @param {Object} item - 包含多语言字段的对象
 * @param {string} field - 基础字段名（如 'name', 'description'）
 * @returns {string} 当前语言对应的值
 */
const getCurrentLanguageValue = (item, field) => {
  if (!item) return ''

  const currentLang = getCurrentLanguage()

  // 如果是泰语且存在泰语字段，返回泰语版本
  if (currentLang === 'th-TH' && item[`${field}_th`]) {
    return item[`${field}_th`]
  }

  // 如果是英语且存在英语字段，返回英语版本
  if (currentLang === 'en-US' && item[`${field}_en`]) {
    return item[`${field}_en`]
  }

  // 否则返回中文版本或基础字段
  return item[`${field}_zh`] || item[field] || ''
}

// 设置当前语言（同时更新localStorage）
const setCurrentLanguage = (lang) => {
  // 脏值不落盘：写坏了就再也回不来了（第 78 轮的事故）
  const safe = resolveLocale(lang, '')
  if (!safe) return
  currentLanguage.value = safe
  localStorage.setItem('language', safe)

  // 触发自定义事件，通知其他组件语言变化
  window.dispatchEvent(new CustomEvent('language-changed', {
    detail: { language: safe }
  }))
}

// 获取当前语言
const getCurrentLanguage = () => {
  // 确保与localStorage保持同步（脏值按白名单回退）
  const stored = resolveLocale(localStorage.getItem('language'), DEFAULT_LOCALE)
  if (stored !== currentLanguage.value) {
    currentLanguage.value = stored
  }
  return currentLanguage.value
}

// 监听localStorage变化，保持同步
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'language' && e.newValue) {
      currentLanguage.value = e.newValue
    }
  })
}

export default getCurrentLanguageValue
export { setCurrentLanguage, getCurrentLanguage, currentLanguage }