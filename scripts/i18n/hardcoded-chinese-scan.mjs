#!/usr/bin/env node
/**
 * 硬编码中文扫描
 *
 * ## 为什么需要它
 *
 * 第 78 轮查出：管理端的**泰文/英文语言包从来没被真正加载过** ——
 * 也就是说那些「已经翻好、只是没接上」的文案，白维护了几个月。
 *
 * 反过来还有另一半风险：**没走 i18n 的硬编码中文**。
 * 语言包再完美，界面里写死的「操作」「保存」也会在切到泰文时留在原地 ——
 * 变成"泰语界面里夹着一个中文按钮"。
 *
 * 这份扫描找的就是这些。门禁见 `tests/vue/hardcodedChinese.test.js`。
 *
 * ## 判据
 *
 * 扫 `.vue` 文件的：
 *   · **模板文本节点**（`>中文<`）
 *   · **静态属性值**（`placeholder="中文"` / `title=` / `aria-label=` / `alt=` …）
 *
 * 排除：
 *   · 注释（HTML 注释与 JS 的行/块注释）
 *   · **绑定属性**（`:placeholder="t('x')"`）—— 里面的中文是表达式的回退值，
 *     不是写死的文案（第一版就栽在这，满屏假阳性）
 *   · `<script>` 里的字符串（那是数据，不是模板文案）
 *
 * ## 用法
 *
 *   node scripts/audit/hardcoded-chinese-scan.mjs
 *   node scripts/audit/hardcoded-chinese-scan.mjs --app admin
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const APPS = ['portal', 'partner', 'admin']

/** 会显示给用户的属性 */
export const USER_FACING_ATTRS = [
  'placeholder', 'title', 'aria-label', 'label', 'alt', 'content',
  'confirm-button-text', 'empty-text'
]

function collectFiles (dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'i18n') continue
      collectFiles(full, acc)
    } else if (/\.vue$/.test(entry.name)) {
      acc.push(full)
    }
  }
  return acc
}

/** 去掉注释，避免把注释里的中文当成文案 */
function stripComments (src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 只看 <template> 段（脚本里的字符串不是"模板文案"） */
function templateOf (src) {
  const i = src.indexOf('<template>')
  if (i < 0) return ''
  const j = src.lastIndexOf('</template>')
  return src.slice(i, j > 0 ? j : src.length)
}

/**
 * 扫一个端，返回硬编码中文的清单。
 * @param {string} app portal / partner / admin
 * @returns {Array<{file:string,kind:string,text:string}>}
 */
export function scanHardcodedChinese (app) {
  const dir = path.join(ROOT, 'src', app, 'views')
  const files = [
    ...collectFiles(dir),
    ...collectFiles(path.join(ROOT, 'src', app, 'components'))
  ]

  const hits = []
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8')
    const tpl = stripComments(templateOf(raw))

    // 1) 模板文本节点：>中文<
    const textRe = />([^<>{}]*[㐀-鿿][^<>{}]*)</g
    let m
    while ((m = textRe.exec(tpl)) !== null) {
      hits.push({
        file: path.relative(ROOT, file),
        kind: '文本',
        text: m[1].trim().slice(0, 60)
      })
    }

    // 2) 面向用户的**静态**属性
    for (const attr of USER_FACING_ATTRS) {
      const re = new RegExp(`(?<![:\\w-])${attr}\\s*=\\s*"([^"]*[㐀-鿿][^"]*)"`, 'g')
      while ((m = re.exec(tpl)) !== null) {
        hits.push({
          file: path.relative(ROOT, file),
          kind: attr,
          text: m[1].trim().slice(0, 60)
        })
      }
    }

    // 3) **脚本里**写死的中文提示：ElMessage('图片上传成功') / toast.error('…')
    //    （第一个参数是字面量中文 —— 拼接的后半段不算）
    const script = stripComments(raw.slice(raw.indexOf('</template>') + 1))
    const msgRe = /\b(?:ElMessage|ElMessageBox|toast|notify)\s*\.\s*\w+\s*\(\s*(['"])([^'"]*[㐀-鿿][^'"]*)\1/g
    while ((m = msgRe.exec(script)) !== null) {
      hits.push({
        file: path.relative(ROOT, file),
        kind: '提示',
        text: m[2].trim().slice(0, 60)
      })
    }
  }
  return hits
}

/* ---------------- CLI ---------------- */
const isCli = process.argv[1] && process.argv[1].endsWith('hardcoded-chinese-scan.mjs')
if (isCli) {
  const args = process.argv.slice(2)
  const appArg = args.includes('--app') ? args[args.indexOf('--app') + 1] : null
  const apps = appArg ? [appArg] : APPS

  let total = 0
  for (const app of apps) {
    const hits = scanHardcodedChinese(app)
    total += hits.length
    console.log(`\n===== ${app} =====`)
    console.log(`硬编码中文 ${hits.length} 处`)
    const byFile = new Map()
    for (const h of hits) {
      if (!byFile.has(h.file)) byFile.set(h.file, [])
      byFile.get(h.file).push(h)
    }
    for (const [file, list] of byFile) {
      console.log(`  ${file}`)
      for (const h of list) console.log(`      [${h.kind}] ${h.text}`)
    }
  }
  console.log(`\n合计：${total} 处`)
}
