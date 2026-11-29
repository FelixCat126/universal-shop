/**
 * 扫一遍管理端：模板里用的组件是不是都"可见"（导入了 / 注册了 / 本地定义）。
 *
 * 为什么需要这个检查（第 74 轮）：
 * - `<script setup>` 的文件：模板里用的组件只要**导入**就行；
 * - 普通 `<script>` + `setup()` 的文件：组件还必须**注册进 components: {}**，
 *   否则 Vue 在运行时报 "Couldn't resolve component"（**构建不报错**）。
 *
 * 这个坑在换图标时特别容易踩：我把 Element Plus 的 import 删了，
 * 却忘了 `components: {}` 里还挂着那些名字 → 模块一求值就抛 ReferenceError
 * → 整页路由加载失败（白屏），而且**只在浏览器里才看得见**。
 *
 * 用法：node scripts/check-admin-icon-usage.mjs
 * 退出码：0 = 没问题；1 = 有悬空引用
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ADMIN = path.join(ROOT, 'src/admin')

function walk (dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (e.name.endsWith('.vue')) out.push(p)
  }
  return out
}

/** 取出模板部分（第一个 <template> 到对应 </template>） */
function templateOf (src) {
  const i = src.indexOf('<template>')
  if (i < 0) return ''
  const j = src.indexOf('</template>', i)
  return src.slice(i, j)
}

/** 脚本部分 */
function scriptOf (src) {
  const blocks = [...src.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
  return blocks.map(m => m[1]).join('\n')
}

const problems = []

for (const file of walk(ADMIN)) {
  const src = fs.readFileSync(file, 'utf8')
  const tpl = templateOf(src)
  const script = scriptOf(src)
  const isSetup = /<script\s+setup/.test(src)

  // 模板里用到的组件标签（大驼峰开头）
  const used = new Set()
  for (const m of tpl.matchAll(/<([A-Z][A-Za-z0-9]*)\b/g)) used.add(m[1])

  // 脚本里"可见"的名字
  const visible = new Set()
  for (const m of script.matchAll(/import\s+([A-Za-z0-9_$]+)\s+from/g)) visible.add(m[1])
  for (const m of script.matchAll(/import\s*\{([^}]*)\}/g)) {
    for (const n of m[1].split(',')) {
      const name = n.split(/\s+as\s+/).pop().trim()
      if (name) visible.add(name)
    }
  }
  // 本地定义（const/function/let）
  for (const m of script.matchAll(/(?:const|let|function)\s+([A-Za-z0-9_$]+)/g)) visible.add(m[1])
  // components: { ... } 里注册的
  const compBlock = script.match(/components\s*:\s*\{([\s\S]*?)\n\s*\}/)
  if (compBlock) {
    for (const m of compBlock[1].matchAll(/([A-Za-z0-9_$]+)\s*,?/g)) visible.add(m[1])
  }

  for (const name of used) {
    // 内置/全局组件白名单
    if (['Transition', 'TransitionGroup', 'KeepAlive', 'Teleport', 'Suspense', 'RouterLink', 'RouterView', 'component'].includes(name)) continue
    if (visible.has(name)) continue
    problems.push({ file: file.replace(ROOT + '/', ''), name, isSetup })
  }
}

if (!problems.length) {
  console.log('✅ 管理端模板里用到的组件全部可见（导入 / 注册 / 本地定义）')
} else {
  console.log(`❌ 发现 ${problems.length} 处悬空组件引用：`)
  for (const p of problems) {
    console.log(`   ${p.file}  →  <${p.name}>  ${p.isSetup ? '(script setup)' : '(普通 script → 必须在 components 里注册)'}`)
  }
}
process.exitCode = problems.length ? 1 : 0
