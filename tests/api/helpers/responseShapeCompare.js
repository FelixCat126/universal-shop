/**
 * 响应形状 / 类型比对（OS-1 与 WS-1 共用）
 * ==========================================
 *
 * 为什么要抽出来：GET 门禁（tests/api/openapiResponseShape.test.js）和写接口门禁
 * （tests/api/openapiWriteResponseShape.test.js）比的是同一件事 ——
 * 「docs/openapi.json 登记的响应」↔「真实响应」。两处各写一份比对逻辑，
 * 迟早会漂移成「一边严一边松」，而松的那边会变成假门禁。
 *
 * 比对口径（第 88 轮：从两层扩到**递归**）：
 *   1. 顶层：文档声明的键必须是真实响应的子集；真实响应的非信封键必须在文档里。
 *   2. 逐层往下：对象比键集合，数组比**第一个元素**；只要文档登记了下一层的
 *      properties / items 就继续递归 —— data.items[].product 这一层也在范围内。
 *   3. 类型：标量（string / number / integer / boolean）比文档声明 vs 运行时 typeof；
 *      容器（object / array）也比 —— 文档说对象、运行时给数组，同样算不一致。
 *      null / undefined 跳过（可空或未返回）。
 *   4. 停止条件：文档没登记下一层结构（裸 object）→ 不比；
 *      超过 MAX_DEPTH → 记进 skipped（不静默丢弃）；
 *      同一条路径上重复出现同一个 $ref（自引用 schema）→ 停止递归，防死循环。
 *
 * 例外白名单由调用方传入（每条必须带 reason + reviewBy，由各自的用例把关）。
 * level 用**路径**表示：'top' / 'data' / 'data[]' / 'data.items[]' / 'data.items[].product'。
 */

/** 信封层字段：成功响应不一定带 message / code（只有出错时才有） */
export const ENVELOPE_FIELDS = new Set(['success', 'message', 'code'])

/** 递归比对的最大深度（超过就记进 skipped，不静默丢弃） */
export const MAX_DEPTH = 12

/** Express 路径 :id → OpenAPI 路径 {id} */
export function toOpenApiPath (p) {
  return p.replace(/:([A-Za-z_]\w*)/g, '{$1}')
}

/**
 * 解 $ref / allOf，拿到平铺后的 schema。
 *
 * @param {object} schema
 * @param {object} schemas 全部组件 schema
 * @param {Set<string>} [seen] 防环
 * @returns {object|null}
 */
export function resolveSchema (schema, schemas, seen) {
  seen = seen || new Set()
  if (!schema || typeof schema !== 'object') return null
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop()
    if (seen.has(name)) return null
    seen.add(name)
    const base = resolveSchema(schemas[name], schemas, new Set(seen))
    // $ref 旁边还写了同级字段（routeSchemas 里常见：`{ ...ref('Product'), description }`，
    // 有时还会补 properties）—— 同级字段不能丢，否则那些补充声明永远不被核对。
    const siblings = { ...schema }
    delete siblings.$ref
    if (!base) return Object.keys(siblings).length > 0 ? siblings : null
    if (!siblings.properties && !siblings.items && !siblings.allOf) return base
    return {
      ...base,
      ...siblings,
      properties: { ...(base.properties || {}), ...(siblings.properties || {}) },
      ...(siblings.items ? { items: siblings.items } : {}),
      ...(base.items && !siblings.items ? { items: base.items } : {}),
      ...(siblings.allOf ? { allOf: [...(base.allOf || []), ...siblings.allOf] } : {})
    }
  }
  if (Array.isArray(schema.allOf)) {
    const merged = { type: 'object', properties: {}, required: [] }
    for (const part of schema.allOf) {
      const r = resolveSchema(part, schemas, new Set(seen))
      if (!r) continue
      if (r.properties) Object.assign(merged.properties, r.properties)
      if (r.required) merged.required.push(...r.required)
    }
    return merged
  }
  return schema
}

/**
 * 文档只写了「data 是个对象」、没写里面有什么（SuccessEnvelope / 各种 data: object）时，
 * 真实响应不带 data 也算一致 —— 因为文档本来就没描述 data 的内容。
 * 反过来，只要文档登记了 data 的 properties / items，就必须真的出现。
 */
function isBareDataSchema (raw, schemas) {
  const s = resolveSchema(raw, schemas)
  if (!s || typeof s !== 'object') return true
  if (s.type && s.type !== 'object') return false
  return !s.properties && !s.items
}

/** 运行时的「类型名」（数组与 null 单独算） */
function typeName (v) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

const SCALARS = ['string', 'number', 'integer', 'boolean']

/**
 * 造一个比对器。
 *
 * @param {Array<{op:string, level:string, key:string, kind:string, reason:string, reviewBy:string}>} exceptions
 */
export function makeShapeChecker (exceptions = [], options = {}) {
  const { requireDeclared = true } = options
  /** 这个键在当前上下文里是否命中白名单 */
  const isExcepted = (ctx, key, kind) => exceptions.some(e =>
    e.op === ctx.op &&
    e.level === ctx.level &&
    e.kind === kind &&
    (e.key === key || e.key === '*')
  )

  /** 标量类型比对（声明 vs 运行时 typeof） */
  function scalarProblem (declaredType, value, label) {
    const actual = typeof value
    const expected = declaredType === 'integer' ? 'number' : declaredType
    if (actual === expected) return null
    return label + ' 文档声明 ' + declaredType + '，真实响应是 ' + actual +
      '（' + JSON.stringify(value).slice(0, 40) + '）'
  }

  /**
   * 递归比一个节点。
   *
   * @param {object} declaredRaw 该节点的文档 schema（可能是 $ref / allOf）
   * @param {*} realValue 真实值
   * @param {object} ctx { op, path, schemas, depth, refStack, problems, skipped }
   */
  function compareNode (declaredRaw, realValue, ctx) {
    const declared = resolveSchema(declaredRaw, ctx.schemas)
    if (!declared || typeof declared !== 'object') return
    const label = ctx.op + ' ' + ctx.path
    const declaredType = declared.type

    // 容器类型核对：文档说 object / array，运行时得真的是
    if (realValue !== null && realValue !== undefined) {
      if (declaredType === 'object' && typeName(realValue) !== 'object') {
        ctx.problems.push(label + ' 文档声明 object，真实响应是 ' + typeName(realValue) +
          '（' + JSON.stringify(realValue).slice(0, 40) + '）')
        return
      }
      if (declaredType === 'array' && typeName(realValue) !== 'array') {
        ctx.problems.push(label + ' 文档声明 array，真实响应是 ' + typeName(realValue) +
          '（' + JSON.stringify(realValue).slice(0, 40) + '）')
        return
      }
    }

    // 数组：比第一个元素
    if (Array.isArray(realValue)) {
      const itemRaw = declared.items
      if (itemRaw === undefined) {
        ctx.skipped.push(ctx.op + ' ' + ctx.path + '（文档没登记数组元素结构）')
        return
      }
      if (!realValue.length) {
        ctx.skipped.push(ctx.op + ' ' + ctx.path + '（空数组，核不了元素字段）')
        return
      }
      const itemSchema = resolveSchema(itemRaw, ctx.schemas)
      if (itemSchema && SCALARS.includes(itemSchema.type)) {
        const p = scalarProblem(itemSchema.type, realValue[0], label + '[]')
        if (p) ctx.problems.push(p)
        return
      }
      return compareNode(itemRaw, realValue[0], {
        ...ctx,
        path: ctx.path + '[]',
        depth: ctx.depth + 1
      })
    }

    // 对象：比键集合 + 逐字段（标量比类型，容器递归）
    if (realValue && typeof realValue === 'object') {
      const props = declared.properties
      if (!props) return // 裸对象：文档没描述内容，不比
      const declaredKeys = Object.keys(props)
      const realKeys = Object.keys(realValue)

      const requiredKeys = Array.isArray(declared.required) ? declared.required : []
      for (const key of declaredKeys) {
        if (isExcepted({ op: ctx.op, level: ctx.path }, key, 'conditional')) continue
        if (!requireDeclared && !requiredKeys.includes(key)) continue
        if (!realKeys.includes(key)) {
          ctx.problems.push(label + '.' + key + ' 文档声明了，但真实响应里没有')
        }
      }
      for (const key of realKeys) {
        if (isExcepted({ op: ctx.op, level: ctx.path }, key, 'extra')) continue
        if (!declaredKeys.includes(key)) {
          ctx.problems.push(label + '.' + key + ' 真实响应里有，但文档没声明')
        }
      }

      for (const [key, rawSchema] of Object.entries(props)) {
        if (!(key in realValue)) continue
        const value = realValue[key]
        if (value === null || value === undefined) continue
        const sub = resolveSchema(rawSchema, ctx.schemas)
        if (!sub) continue

        if (SCALARS.includes(sub.type)) {
          const p = scalarProblem(sub.type, value, label + ' ' + key)
          if (p && !isExcepted({ op: ctx.op, level: ctx.path }, key, 'type')) ctx.problems.push(p)
          continue
        }

        // 容器 → 递归
        if (ctx.depth >= MAX_DEPTH) {
          ctx.skipped.push(ctx.op + ' ' + ctx.path + '.' + key + '（超过最大比对深度 ' + MAX_DEPTH + '）')
          continue
        }
        const refName = rawSchema && rawSchema.$ref ? rawSchema.$ref.split('/').pop() : null
        if (refName && ctx.refStack.has(refName)) {
          ctx.skipped.push(ctx.op + ' ' + ctx.path + '.' + key + '（schema 自引用，已停止递归）')
          continue
        }
        compareNode(rawSchema, value, {
          ...ctx,
          path: ctx.path + '.' + key,
          depth: ctx.depth + 1,
          refStack: refName ? new Set([...ctx.refStack, refName]) : ctx.refStack
        })
      }
    }
  }

  /**
   * 比一个完整响应。
   *
   * @param {object} args
   * @param {string} args.op 'METHOD /path'（Express 写法）
   * @param {object} args.declared 已解引用的成功响应 schema（必须有 properties）
   * @param {object} args.body 真实响应体
   * @param {object} args.schemas 组件 schema 全集
   * @returns {{ problems: string[], skipped: string[] }}
   */
  function compareResponse ({ op, declared, body, schemas }) {
    const problems = []
    const skipped = []

    // 顶层：键集合 + 标量类型（信封字段单独处理）
    const topDeclared = Object.keys(declared.properties).filter(k => !ENVELOPE_FIELDS.has(k))
    const topReal = Object.keys(body)
    for (const key of topDeclared) {
      if (isExcepted({ op, level: 'top' }, key, 'conditional')) continue
      if (key === 'data' && isBareDataSchema(declared.properties.data, schemas)) continue
      if (!topReal.includes(key)) {
        problems.push(op + ' 顶层 ' + key + ' 文档声明了，但真实响应里没有')
      }
    }
    for (const key of topReal) {
      if (isExcepted({ op, level: 'top' }, key, 'extra')) continue
      if (!ENVELOPE_FIELDS.has(key) && !topDeclared.includes(key)) {
        problems.push(op + ' 顶层 ' + key + ' 真实响应里有，但文档没声明')
      }
    }
    for (const [key, rawSchema] of Object.entries(declared.properties)) {
      if (!(key in body)) continue
      const value = body[key]
      if (value === null || value === undefined) continue
      const sub = resolveSchema(rawSchema, schemas)
      if (!sub || !SCALARS.includes(sub.type)) continue
      const p = scalarProblem(sub.type, value, op + ' 顶层 ' + key)
      if (p && !isExcepted({ op, level: 'top' }, key, 'type')) problems.push(p)
    }

    // 顶层容器字段（data / pagination / …）递归下去
    for (const [key, rawSchema] of Object.entries(declared.properties)) {
      if (ENVELOPE_FIELDS.has(key)) continue
      if (!(key in body)) continue
      const value = body[key]
      if (value === null || value === undefined) continue
      const sub = resolveSchema(rawSchema, schemas)
      if (!sub || SCALARS.includes(sub.type)) continue
      if (sub.type !== 'object' && sub.type !== 'array' && !sub.properties && !sub.items) continue
      compareNode(rawSchema, value, {
        op,
        path: key === 'data' ? 'data' : 'top.' + key,
        schemas,
        depth: 1,
        refStack: new Set(rawSchema && rawSchema.$ref ? [rawSchema.$ref.split('/').pop()] : []),
        problems,
        skipped
      })
    }

    return { problems, skipped }
  }

  return { isExcepted, compareNode, compareResponse }
}
