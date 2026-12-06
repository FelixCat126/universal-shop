/**
 * 前后端字段契约扫描器（跨文件）
 * ================================================================
 *
 * ## 为什么要有这个文件
 *
 * CT-1 之前只做**同文件**扫描：在同一个文件里找 api.get('/x')，
 * 再看它后面 700 字符里有没有 data.data.Y。于是：
 *
 *   - 管理端调用在 src/admin/api/*.js、字段读取在 src/admin/views/*.vue
 *     —— 跨文件，永远配不上对 → 管理端 100% 不可见；
 *   - 实测只认出 11 个调用点、3 个进入可核对清单，而这 3 个全部拿不到 200
 *     （api.post 的接口被当成 GET 打、用户接口拿管理员 token）
 *     → checked.length === 0 → 断言恒真 → 护栏形同虚设。
 *
 * 这里改成**跨文件关联**：
 *
 *   1. 扫 src/{admin,portal}/api/*.js，建「导出函数 → (方法, URL)」的表；
 *   2. 扫三端的 views/**、stores/**、components/**，找这些导出函数的
 *      **调用点**，并抽出调用点后面读了哪些响应字段；
 *   3. 由测试文件拿真实后端去调那个接口，比对字段是否存在。
 *
 * 合作方端不用 axios（fetch + 自建 api() 包装），单独识别。
 */

import fs from 'node:fs'
import path from 'node:path'

/** 会定义"接口封装"的目录（相对仓库根） */
export const API_MODULE_DIRS = ['src/admin/api', 'src/portal/api']

/** 会调用接口的目录（三端全扫） */
export const CALLER_DIRS = ['src/admin', 'src/portal', 'src/partner']

/** 扫描时跳过的目录 */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'i18n', '__snapshots__', 'coverage', 'assets'])

/** JS 数组/对象自带的成员 —— 不是接口字段，不能拿去核对 */
export const JS_MEMBERS = new Set([
  'length', 'map', 'forEach', 'filter', 'find', 'findIndex', 'some', 'every', 'reduce',
  'then', 'catch', 'finally', 'toString', 'includes', 'indexOf', 'slice', 'splice',
  'join', 'push', 'pop', 'shift', 'unshift', 'trim', 'split', 'replace', 'keys', 'values',
  'entries', 'at', 'flat', 'flatMap', 'sort', 'reverse', 'concat',
  'toFixed', 'charAt', 'substring', 'substr', 'match', 'test', 'toLowerCase', 'toUpperCase'
])

/** 信封层字段（success / message / code）—— 不是业务字段，不做契约核对 */

/** 响应对象上**不属于响应体**的东西（axios 的 headers/status、fetch 的 ok/json...） */
export const NON_BODY = new Set(['headers', 'status', 'statusText', 'config', 'request', 'ok', 'json', 'text', 'blob', 'arrayBuffer', 'redirected', 'type', 'url', 'body', 'bodyUsed'])
export const ENVELOPE_FIELDS = new Set(['success', 'message', 'code'])

/** 反引号（用码点构造，源码里不直接写反引号） */
const BACKTICK = String.fromCharCode(96)

/** 模板字符串的反引号换成单引号 —— 长度不变，索引还能用 */
function normalize (src) {
  return src.split(BACKTICK).join("'")
}

/** 递归列出目录下的 .js / .vue 文件 */
export function walkFiles (dir, out = []) {
  let entries
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return out
  }
  for (const f of entries) {
    if (SKIP_DIRS.has(f)) continue
    const p = path.join(dir, f)
    let st
    try {
      st = fs.statSync(p)
    } catch {
      continue
    }
    if (st.isDirectory()) walkFiles(p, out)
    else if (/\.(js|vue)$/.test(f)) out.push(p)
  }
  return out
}

/** 从 '{' 的位置开始找配对的 '}' */
function matchBrace (src, openIdx) {
  let depth = 0
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i]
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** 把对象体按顶层逗号切成一个个属性 */
function splitProps (body) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '{' || c === '(' || c === '[') depth++
    else if (c === '}' || c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      parts.push(body.slice(start, i))
      start = i + 1
    }
  }
  parts.push(body.slice(start))
  return parts.map(p => p.trim()).filter(Boolean)
}

/** 从 idx 开始读一个引号字符串，返回 { value, end }；不是字符串则返回 null */
function readQuoted (src, idx) {
  while (idx < src.length && /\s/.test(src[idx])) idx++
  const q = src[idx]
  if (q !== '"' && q !== "'") return null
  let i = idx + 1
  let value = ''
  while (i < src.length) {
    const c = src[i]
    if (c === '\\') {
      value += src[i + 1] || ''
      i += 2
      continue
    }
    if (c === q) return { value, end: i + 1 }
    value += c
    i++
  }
  return null
}

/** 去掉一段文本开头的注释（行注释或块注释） */
function stripLeadingComments (text) {
  let s = text.trim()
  for (;;) {
    if (s.startsWith('//')) {
      const nl = s.indexOf('\n')
      if (nl < 0) return ''
      s = s.slice(nl + 1).trim()
    } else if (s.startsWith('/*')) {
      const end = s.indexOf('*/')
      if (end < 0) return ''
      s = s.slice(end + 2).trim()
    } else return s
  }
}

/** 展开 URL 模板里的模块常量（${API_BASE_URL} → /users） */
function expandConsts (url, consts) {
  return url.replace(/[$][{]([A-Za-z_$][\w$]*)[}]/g, (all, name) => (name in consts ? consts[name] : all))
}

/** 抓出源码里所有 api.<verb>('<url>') 调用 */
function findApiCalls (src) {
  const out = []
  const re = /\bapi\s*\.\s*(get|post|put|patch|delete)\s*\(/g
  let m
  while ((m = re.exec(src))) {
    const q = readQuoted(src, m.index + m[0].length)
    if (!q) continue
    out.push({ verb: m[1].toLowerCase(), url: q.value, index: m.index })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* ① 接口封装表：导出名 → (方法, URL)                                  */
/* ------------------------------------------------------------------ */

/**
 * 扫 src/{admin,portal}/api/*.js，建「模块 → 导出 → 方法 → 接口」表。
 *
 * @param {string} root 仓库根目录
 * @returns {Map<string, object>} 模块绝对路径 → 模块描述
 */
export function collectApiSurface (root) {
  const surface = new Map()

  for (const dir of API_MODULE_DIRS) {
    const abs = path.join(root, dir)
    if (!fs.existsSync(abs)) continue
    for (const f of fs.readdirSync(abs)) {
      if (!f.endsWith('.js')) continue
      const file = path.join(abs, f)
      const src = normalize(fs.readFileSync(file, 'utf8'))

      /** 导出名 → 该导出提供的接口列表 */
      const byExport = {}
      /** 默认导出指向哪些具名导出 */
      const defaultNames = []
      /** 默认导出是不是 axios 实例（各端 api 目录下的 index.js 那种） */
      let defaultIsAxios = false

      const calls = findApiCalls(src)
      // 模块级常量（用于展开 URL 模板里的 ${API_BASE_URL} 之类）
      const consts = {}
      const constRe = /(?:^|\n)\s*const\s+([A-Za-z_$][\w$]*)\s*=\s*(['"])([^'"]*)\2/g
      let cm2
      while ((cm2 = constRe.exec(src))) consts[cm2[1]] = cm2[3]

      const declRe = /export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*/g
      let dm
      while ((dm = declRe.exec(src))) {
        const name = dm[1]
        const valueStart = dm.index + dm[0].length
        const after = src.slice(valueStart)

        if (after.startsWith('{')) {
          const end = matchBrace(src, valueStart)
          const body = end > 0 ? src.slice(valueStart + 1, end) : ''
          const endpoints = []
          for (const rawProp of splitProps(body)) {
            const prop = stripLeadingComments(rawProp)
            if (!prop) continue
            const propName = prop.match(/^([A-Za-z_$][\w$]*)/)
            if (!propName) continue
            const hit = findApiCalls(prop)[0]
            if (!hit) continue
            endpoints.push({
              exportName: name,
              methodName: propName[1],
              method: hit.verb,
              url: expandConsts(hit.url, consts)
            })
          }
          byExport[name] = endpoints
        } else {
          // 函数式导出：export const getOrders = (params) => api.get('/admin/orders')
          const hit = calls.find(c => c.index > dm.index)
          if (hit) {
            byExport[name] = [{ exportName: name, methodName: name, method: hit.verb, url: expandConsts(hit.url, consts) }]
          }
        }
      }

      const defRe = /export\s+default\s+/g
      let em
      while ((em = defRe.exec(src))) {
        const after = src.slice(em.index + em[0].length).trim()
        if (after.startsWith('{')) {
          const rel = src.slice(em.index + em[0].length)
          const openIdx = em.index + em[0].length + rel.indexOf('{')
          const end = matchBrace(src, openIdx)
          const body = end > 0 ? src.slice(openIdx + 1, end) : ''
          for (const prop of splitProps(body)) {
            const propName = prop.match(/^([A-Za-z_$][\w$]*)/)
            if (propName) defaultNames.push(propName[1])
          }
        } else {
          const nameMatch = after.match(/^([A-Za-z_$][\w$]*)/)
          if (nameMatch) defaultNames.push(nameMatch[1])
        }
      }

      if (path.basename(file) === 'index.js') defaultIsAxios = true

      surface.set(file, { file, byExport, defaultNames, defaultIsAxios })
    }
  }

  return surface
}

/** 由模块 + 导出名推出它提供的接口列表 */
function resolveEndpoints (mod, exportName) {
  if (exportName === 'default') {
    const out = []
    for (const name of mod.defaultNames) {
      for (const e of mod.byExport[name] || []) out.push(e)
    }
    return out
  }
  return mod.byExport[exportName] || []
}

/* ------------------------------------------------------------------ */
/* ② 调用点                                                            */
/* ------------------------------------------------------------------ */

/** 解析一个文件里的 import，建立「本地名 → (模块路径, 导出名)」表 */
function parseImports (src) {
  const map = new Map()
  const re = /import\s+([^'"]+?)\s+from\s+['"]([^'"]+)['"]/g
  let m
  while ((m = re.exec(src))) {
    const clause = m[1]
    const spec = m[2]
    const braceIdx = clause.indexOf('{')
    let head = clause
    let namedPart = ''
    if (braceIdx >= 0) {
      head = clause.slice(0, braceIdx)
      namedPart = clause.slice(braceIdx + 1, clause.lastIndexOf('}'))
    }
    const defName = head.replace(/,/g, '').trim()
    if (defName && /^[A-Za-z_$][\w$]*$/.test(defName)) {
      map.set(defName, { spec, exportName: 'default' })
    }
    for (const part of namedPart.split(',')) {
      const t = part.trim()
      if (!t) continue
      const asMatch = t.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/)
      if (asMatch) map.set(asMatch[2], { spec, exportName: asMatch[1] })
      else if (/^[A-Za-z_$][\w$]*$/.test(t)) map.set(t, { spec, exportName: t })
    }
  }
  return map
}

/** 解析相对 import 到绝对路径 */
function resolveImport (file, spec) {
  if (!spec.startsWith('.')) return null
  return path.resolve(path.dirname(file), spec)
}/**
 * 收集"调用点后面读了哪些响应字段"。
 *
 * 支持三种写法：
 *   ① const response = await api.get(...)   → response.data.data.users
 *   ② const { data } = await api.get(...)   → data.data.users
 *   ③ const res = await store.api(...)      → const json = await res.json() → json.data.x
 *
 * 另外还认「别名」：const data = response.data.data 之后读 data.list。
 *
 * @returns {Array<{segments: string[], optional: boolean}>} body 里的字段路径
 */
function extractFieldPaths (src, callIdx, windowSize = 900, endIdx) {
  const before = src.slice(Math.max(0, callIdx - 260), callIdx)
  const limit = endIdx === undefined ? src.length : Math.min(callIdx + windowSize, endIdx)
  const after = src.slice(callIdx, limit)

  const paths = new Map()

  /** 记录一条 body 路径 */
  const add = (segments, optional) => {
    const segs = segments.filter(s => s !== '')
    if (!segs.length) return
    // 去掉末尾的 JS 自带成员（length / map ...）
    const s = segs.slice()
    while (s.length && JS_MEMBERS.has(s[s.length - 1])) s.pop()
    if (!s.length) return
    // 信封层字段不核对
    if (s.length === 1 && ENVELOPE_FIELDS.has(s[0])) return
    const key = s.join('.')
    if (!paths.has(key)) paths.set(key, { segments: s, optional: Boolean(optional) })
  }

  // ① 赋值给变量的形式
  const assignRe = /const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?([^\n]*)$/
  const assignMatch = before.match(assignRe)
  let respVar = null
  let bodyVar = null
  if (assignMatch) {
    respVar = assignMatch[1]
    // const { data } = await ...   /   const { data: x } = await ...
    const destruct = assignMatch[2].match(/^\{\s*data\s*(?::\s*([A-Za-z_$][\w$]*))?\s*\}/)
    if (destruct) {
      bodyVar = destruct[1] || 'data'
      respVar = null
    }
  }

  // ② fetch 风格：const res = await api('/x') → const json = await res.json()
  if (respVar) {
    const jsonRe = new RegExp('const\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*await\\s+' + respVar + '\\.json\\(\\)')
    const jsonMatch = after.match(jsonRe)
    if (jsonMatch) bodyVar = jsonMatch[1]
  }

  // ③ 别名：const data = response.data.data  → 之后读 data.xxx
  const aliases = new Map()
  if (respVar) {
    const aliasRe = new RegExp('const\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*' + respVar + '\\.data(\\s*\\??\\.\\s*data)?', 'g')
    let am
    while ((am = aliasRe.exec(after))) {
      aliases.set(am[1], am[2] ? ['data'] : [])
    }
  }

  // ④ 找出所有点链
  const chainRe = /\b([A-Za-z_$][\w$]*)((?:\s*\??\.\s*[A-Za-z_$][\w$]*)+)/g
  let cm
  while ((cm = chainRe.exec(after))) {
    const head = cm[1]
    const rest = cm[2].replace(/\s*\?\?\s*/g, '')
    const segs = rest.split('.').map(x => x.trim().replace(/^\?+/, '').replace(/\?+$/, '').trim()).filter(Boolean)
    const optional = /\?\./.test(cm[2])

    if (respVar && head === respVar) {
      // response.headers / response.status 不是响应体里的字段
      if (segs.length && NON_BODY.has(segs[0])) continue
      // response.data.data.users → body 路径 ['data','users']
      const body = segs[0] === 'data' ? segs.slice(1) : segs
      add(body, optional)
    } else if (bodyVar && head === bodyVar) {
      add(segs, optional)
    } else if (aliases.has(head)) {
      add(aliases.get(head).concat(segs), optional)
    }
  }

  return [...paths.values()]
}

/**
 * 找出所有调用点。
 *
 * @param {string} root 仓库根
 * @param {Map} surface 接口封装表
 * @returns {Array<object>} 调用点列表
 */
/** 按目录判断三端归属（决定用哪种令牌调这个接口） */
function scopeOfPath (p) {
  const s = String(p)
  if (s.includes(path.sep + 'admin' + path.sep)) return 'admin'
  if (s.includes(path.sep + 'partner' + path.sep)) return 'partner'
  if (s.includes(path.sep + 'portal' + path.sep)) return 'portal'
  return 'unknown'
}

/** 按 URL 判断归属 */
function scopeOfUrl (url) {
  if (url.startsWith('/api/admin/')) return 'admin'
  if (url.startsWith('/api/partner/')) return 'partner'
  return 'portal'
}

export function findCallSites (root, surface) {
  const callSites = []

  for (const dir of CALLER_DIRS) {
    const abs = path.join(root, dir)
    if (!fs.existsSync(abs)) continue
    for (const file of walkFiles(abs)) {
      // 接口封装目录本身是"定义"，不是"调用"
      if (file.includes(path.sep + 'api' + path.sep)) continue
      const src = normalize(fs.readFileSync(file, 'utf8'))
      const imports = parseImports(src)
      /** 本文件的所有调用点（排序后按位置截断字段读取窗口） */
      const fileSites = []

      /** 本地名 → 该 api 模块的描述 + 导出名 */
      const localModules = new Map()
      for (const [local, entry] of imports) {
        const resolved = resolveImport(file, entry.spec)
        if (!resolved) continue
        const mod = surface.get(resolved)
        if (!mod) continue
        localModules.set(local, { mod, exportName: entry.exportName })
      }

      // ① 对象式调用：userAPI.getAllUsers(...)  /  api.get('/x')
      const callRe = /\b([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g
      let cm
      while ((cm = callRe.exec(src))) {
        const target = localModules.get(cm[1])
        if (!target) continue

        if (target.exportName === 'default' && target.mod.defaultIsAxios) {
          // axios 实例：api.get('/x')
          const hit = findApiCalls(src.slice(cm.index, cm.index + 200))[0]
          if (!hit) continue
          fileSites.push(makeSite(file, src, cm.index, hit.method, hit.url, 'axios', scopeOfPath(file)))
          continue
        }

        const endpoints = resolveEndpoints(target.mod, target.exportName)
        const hit = endpoints.find(e => e.methodName === cm[2])
        if (!hit) continue
        fileSites.push(makeSite(file, src, cm.index, hit.method, hit.url, 'object', scopeOfPath(target.mod.file)))
      }

      // ② 函数式调用：getOrders(params)
      const fnRe = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g
      let fm
      while ((fm = fnRe.exec(src))) {
        const target = localModules.get(fm[1])
        if (!target) continue
        const endpoints = resolveEndpoints(target.mod, target.exportName)
        const hit = endpoints.find(e => e.methodName === fm[1] && e.exportName === fm[1])
        if (!hit) continue
        fileSites.push(makeSite(file, src, fm.index, hit.method, hit.url, 'function', scopeOfPath(target.mod.file)))
      }

      // ③ 合作方端：fetch 包装（store.api('/x') / 局部的 api('/x')）
      for (const p of findPartnerCalls(file, src)) fileSites.push(p)

      // ④ 管理端 store 的 apiRequest（原生 fetch，URL 自带 /api 前缀）
      const storeReqRe = /\.\s*apiRequest\s*\(\s*(['"])([^'"]*)\1([^)]*)\)/g
      let sm
      while ((sm = storeReqRe.exec(src))) {
        const m = sm[3].match(/method\s*:\s*['"]([A-Za-z]+)['"]/)
        // adminStore.apiRequest 只在管理端用 → 按调用文件判归属（URL 未必带 /api/admin）
        fileSites.push(makeSite(file, src, sm.index, (m ? m[1] : 'get').toLowerCase(), sm[2], 'fetch', scopeOfPath(file)))
      }

      // 字段读取窗口到"下一个调用点"为止：
      // 否则后一个接口的读取会被算到前一个接口头上
      // （"列表接口读了 unread"其实来自紧接着的 unread-count 调用）。
      fileSites.sort((a, b) => a.index - b.index)
      for (let i = 0; i < fileSites.length; i++) {
        const end = i + 1 < fileSites.length ? fileSites[i + 1].index : undefined
        fileSites[i].paths = extractFieldPaths(src, fileSites[i].index, 900, end)
      }
      callSites.push(...fileSites)
    }
  }

  return callSites
}

function makeSite (file, src, index, method, url, style, scope) {
  return {
    file,
    index,
    method,
    url,
    style,
    scope: scope || scopeOfUrl(url),
    paths: []
  }
}

/**
 * 合作方端的 fetch 包装：store.api('/addresses') → /api/partner/addresses。
 *
 * 合作方端不用 axios（自己写的 fetch 包装 + 本地响应处理），
 * 之前的三端扫描完全看不到它 —— 这里单独识别。
 */
function findPartnerCalls (file, src) {
  const out = []
  if (!file.includes(path.sep + 'partner' + path.sep)) return out

  const methodOf = (tail) => {
    const m = tail.match(/method\s*:\s*['"]([A-Za-z]+)['"]/)
    return m ? m[1].toLowerCase() : 'get'
  }

  const record = (index, url, tail, prefix) => {
    out.push({
      file,
      index,
      method: methodOf(tail),
      url: prefix + (url.startsWith('/') ? url : '/' + url),
      style: 'fetch',
      paths: []
    })
  }

  // store.api('/x') / partnerStore.api('/x')
  const objRe = /\b(?:[A-Za-z_$][\w$]*)\s*\.\s*api\s*\(\s*(['"])([^'"]*)\1([^)]*)\)/g
  let m
  while ((m = objRe.exec(src))) {
    if (m[2].includes('$' + '{')) continue
    record(m.index, m[2], m[3], '/api/partner')
  }

  // 合作方 store 里局部的 api('/x')（不是 store.api）
  const localRe = /(?<![\w$.])api\s*\(\s*(['"])([^'"]*)\1([^)]*)\)/g
  while ((m = localRe.exec(src))) {
    if (m[2].includes('$' + '{')) continue
    record(m.index, m[2], m[3], '/api/partner')
  }

  // 原生 fetch：合作方登录等直接打后端的调用（URL 自带 /api 前缀）
  const fetchRe = /\bfetch\s*\(/g
  while ((m = fetchRe.exec(src))) {
    const tail = src.slice(m.index, m.index + 220)
    const urlMatch = tail.match(/(['"])(\/api\/[^'"]*)\1/)
    if (!urlMatch) continue
    record(m.index, urlMatch[2], tail, '')
  }

  return out
}

/* ------------------------------------------------------------------ */
/* ③ 在真实响应里找字段                                                 */
/* ------------------------------------------------------------------ */

/**
 * 在响应体里按路径找字段。
 *
 * @param {any} body 响应体
 * @param {string[]} segments 路径段（data / users / 0 ...）
 * @returns {{ok: boolean, reason?: string, at?: string, actual?: string[]}}
 */
export function resolveInBody (body, segments) {
  let cur = body
  for (const seg of segments) {
    if (cur === null || cur === undefined) {
      return { ok: false, reason: 'missing-parent', at: seg }
    }
    if (Array.isArray(cur)) {
      if (/^\d+$/.test(seg)) {
        cur = cur[Number(seg)]
        continue
      }
      if (cur.length === 0) return { ok: false, reason: 'empty-array', at: seg }
      cur = cur[0]
      if (cur === null || cur === undefined) {
        return { ok: false, reason: 'missing-parent', at: seg }
      }
    }
    if (typeof cur !== 'object') {
      return { ok: false, reason: 'not-object', at: seg }
    }
    if (!(seg in cur)) {
      return { ok: false, reason: 'missing-key', at: seg, actual: Object.keys(cur).slice(0, 20) }
    }
    cur = cur[seg]
  }
  return { ok: true }
}

/** 把 URL 模板里的占位符列出来（${...} / :id） */
export function placeholdersOf (urlTemplate) {
  const out = []
  const re = /[$][{]([^}]+)[}]|:([A-Za-z_]\w*)/g
  let m
  while ((m = re.exec(urlTemplate))) out.push(m[1] || m[2])
  return out
}


/**
 * 核对一组字段路径。
 *
 * 规则：
 *   - 路径能在响应体里找到 → 通过；
 *   - 父节点在、叶子不在，但**同一父节点下的另一个被读字段存在** →
 *     说明前端写的是二选一（a ?? b / a || b）→ 不算不一致；
 *   - 数组为空 → 无法核对（不算失败，但要报出来）；
 *   - 其余 → 不一致（前端读了后端根本不返回的字段）。
 *
 * @param {any} body 响应体
 * @param {Array<{segments: string[]}>} paths 字段路径
 * @returns {{problems: object[], verified: string[], unverifiable: string[]}}
 */
export function verifyPaths (body, paths) {
  const problems = []
  const verified = []
  const unverifiable = []

  const results = new Map()
  for (const p of paths) {
    const key = p.segments.join('.')
    results.set(key, resolveInBody(body, p.segments))
  }

  for (const p of paths) {
    const key = p.segments.join('.')
    const r = results.get(key)
    if (r.ok) {
      verified.push(key)
      continue
    }
    if (r.reason === 'empty-array') {
      unverifiable.push(key + '（数组为空，核不了）')
      continue
    }
    if (r.reason === 'missing-key') {
      // 可选链读取（data?.x / data.x?.y）：后端不返回也不算不一致（第 86 轮：
      // 以前 optional 被收集了却从没用过 → 可选字段被当成必需，将来后端省略它就误报）。
      if (p.optional) {
        verified.push(key + '（可选链读取，未返回不算不一致）')
        continue
      }
      const parent = p.segments.slice(0, -1)
      const parentOk = parent.length === 0 || resolveInBody(body, parent).ok
      if (parentOk) {
        // ⚠️ 规则保持宽松（第 86 轮试过收紧、实测会误报 9 处）：
        //   前端大量使用**跨语句**的双形态兜底（`const pg = data.pagination` + `pg?.total ?? data.total`），
        //   同表达式配对识别不到它 → 收紧后 CT-1 会把这些兼容写法判成「读了后端不返回的字段」并卡住 CI。
        //   代价是可能漏报真不匹配（已知缺口，证据见 docs 84.11）。
        const siblings = paths.filter(q => {
          if (q.segments.length !== p.segments.length) return false
          if (q.segments.slice(0, -1).join('.') !== parent.join('.')) return false
          if (q.segments.join('.') === key) return false
          return resolveInBody(body, q.segments).ok
        })
        if (siblings.length) {
          verified.push(key + '（备选：' + siblings.map(x => x.segments.join('.')).join(' / ') + '）')
          continue
        }
      }
    }
    problems.push({ path: key, reason: r.reason, at: r.at, actual: r.actual })
  }

  return { problems, verified, unverifiable }
}

/** 一次扫描：接口封装表 + 调用点 */
export function scanFrontend (root) {
  const surface = collectApiSurface(root)
  const callSites = findCallSites(root, surface)
  return { surface, callSites }
}