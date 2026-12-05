/**
 * 管理端列表页「请求序号守卫」门禁（第 8 轮）
 * ===============================================
 *
 * ## 为什么要有这条
 *
 * 列表页的两种写法，差别很大：
 *
 *   · `if (loading.value) return` —— **在途就丢弃新请求**
 *     用户改了筛选条件，旧请求还在飞 → 新请求被整个丢掉 →
 *     表格显示**旧筛选结果**，而筛选器上显示的是**新条件**（对不上）。
 *
 *   · 序号守卫（`const seq = ++loadSeq` + `if (seq !== loadSeq) return`）
 *     —— **丢弃过期响应**，新请求照常发出去。
 *
 * 第 8 轮把管理端 12 个列表页统一成了后者。这条测试守住它，
 * 免得以后新写一个列表页又用回前一种。
 *
 * ## 白名单
 *
 * 只有**表单提交**（不是列表加载）的页面可以没有序号守卫。
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const VIEWS_DIR = path.join(ROOT, 'src/admin/views');

/** 允许没有序号守卫的页面（表单提交，不是列表加载） */
const NO_SEQ_GUARD = [
  'Login.vue',
  'Password.vue'
];

/** 去掉注释（注释里提到旧写法不算数） */
function stripComments (src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*')) return line.replace(/[^\n]/g, ' ');
      return line;
    })
    .join('\n');
}

describe('admin.loadSeq', () => {
  it('列表页不能「在途就丢弃新请求」', () => {
    const problems = []
    for (const file of fs.readdirSync(VIEWS_DIR).filter((f) => f.endsWith('.vue'))) {
      const src = stripComments(fs.readFileSync(path.join(VIEWS_DIR, file), 'utf8'));
      if (/if \(loading\.value\) return/.test(src)) {
        problems.push(file + ': 出现了「在途就丢弃新请求」（if (loading.value) return）—— ' +
          '新筛选条件会被整个丢掉，表格与筛选器对不上。要改成序号守卫');
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('');
  });

  it('做列表加载的页面必须有请求序号守卫', () => {
    const problems = []
    for (const file of fs.readdirSync(VIEWS_DIR).filter((f) => f.endsWith('.vue'))) {
      if (NO_SEQ_GUARD.includes(file)) continue;
      const src = stripComments(fs.readFileSync(path.join(VIEWS_DIR, file), 'utf8'));
      // 页面里有没有「列表加载」（会置 loading / isLoading）
      const doesLoad = /loading\.value = true|isLoading\.value = true/.test(src);
      if (!doesLoad) continue;
      const hasGuard = /\+\+\w*[Ss]eq/.test(src) && /seq !== \w*[Ss]eq/.test(src);
      if (!hasGuard) {
        problems.push(file + ': 有列表加载但没有请求序号守卫 —— ' +
          '连续筛选/翻页时慢响应会覆盖新结果');
      }
    }
    expect(problems.join('\n'), problems.join('\n')).toBe('');
  });

  it('白名单里的页面都还在（别让它变成空条目）', () => {
    const problems = NO_SEQ_GUARD.filter((f) => !fs.existsSync(path.join(VIEWS_DIR, f)));
    expect(problems.join('\n'), problems.join('\n')).toBe('');
  });
});
