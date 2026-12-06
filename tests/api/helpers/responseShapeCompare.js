/**
 * 响应形状 / 类型比对（OS-1 与 WS-1 共用）
 * ==========================================
 *
 * 为什么要抽出来：GET 门禁（tests/api/openapiResponseShape.test.js）和写接口门禁
 * （tests/api/openapiWriteResponseShape.test.js）比的是**同一件事** ——
 * 「docs/openapi.json 登记的响应」↔「真实响应」。两处各写一份比对逻辑，
 * 迟早会漂移成"一边严一边松"，而松的那边会变成假门禁。
 *
 * 比对口径（两层 + 类型）：
 *   1. 顶层：文档声明的键必须是真实响应的子集；真实响应的非信封键必须在文档里。
 *   2. data 层：data 是对象 → 比 data 的键集合；data 是数组 → 比 data[0] 的键集合。
 *   3. 类型：标量字段（string / number / integer / boolean）比文档声明 vs 运行时 typeof。
 *      null / undefined 跳过（可空或未返回）；对象 / 数组不比（深层结构不在范围内）。
 *
 * 例外白名单由调用方传入（每条必须带 reason + reviewBy，由各自的用例把关）。
 */

/** 信封层字段：成功响应不一定带 message / code（只有出错时才有） */
export const ENVELOPE_FIELDS = new Set(['success', 'message', 'code'])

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
    return resolveSchema(schemas[name], schemas, new Set(seen))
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
 * 真实响应**不带 data** 也算一致 —— 因为文档本来就没描述 data 的内容。
 * 反过来，只要文档登记了 data 的 properties / items，就必须真的出现。
 */
function isBareDataSchema (raw, schemas) {
  const s = resolveSchema(raw, schemas)
  if (!s || typeof s !== 'object') return true
  if (s.type && s.type !== 'object') return false
  return !s.properties && !s.items
}

/**
 * 造一个比对器。
 *
 * @param {Array<{op:string, level:string, key:string, kind:string, reason:string, reviewBy:string}>} exceptions
 */
export function makeShapeChecker (exceptions = []) {
  /** 这个键在当前上下文里是否命中白名单 */
  const isExcepted = (ctx, key, kind) => exceptions.some(e =>
    e.op === ctx.op &&
    e.level === ctx.level &&
    e.kind === kind &&
    (e.key === key || e.key === '*')
  )

  /** 标量字段的类型比对 */
  function compareTypes (declaredProps, realObj, ctx) {
    const problems = []
    if (!declaredProps || !realObj || typeof realObj !== 'object') return problems
    for (const [key, rawSchema] of Object.entries(declaredProps)) {
      const schema = resolveSchema(rawSchema, ctx.schemas)
      const declared = schema && schema.type
      if (!['string', 'number', 'integer', 'boolean'].includes(declared)) continue
      if (!(key in realObj)) continue
      const value = realObj[key]
      if (value === null || value === undefined) continue
      const actual = typeof value
      const expected = declared === 'integer' ? 'number' : declared
      if (actual === expected) continue
      if (isExcepted(ctx, key, 'type')) continue
      problems.push(
        ctx.label + ' ' + key + ' 文档声明 ' + declared + '，真实响应是 ' + actual +
        '（' + JSON.stringify(value).slice(0, 40) + '）'
      )
    }
    return problems
  }

  /** 一层字段集合比对 */
  function compareLevel (declaredProps, realObj, ctx) {
    const problems = []
    const declaredKeys = Object.keys(declaredProps || {})
    const realKeys = Object.keys(realObj || {})

    for (const key of declaredKeys) {
      if (isExcepted(ctx, key, 'conditional')) continue
      if (!realKeys.includes(key)) {
        problems.push(ctx.label + '.' + key + ' 文档声明了，但真实响应里没有')
      }
    }
    for (const key of realKeys) {
      if (isExcepted(ctx, key, 'extra')) continue
      if (!declaredKeys.includes(key)) {
        problems.push(ctx.label + '.' + key + ' 真实响应里有，但文档没声明')
      }
    }
    return problems
  }

  /**
   * 比一个完整响应。
   *
   * @param {object} args
   * @param {string} args.op 'METHOD /path'（Express 写法）
   * @param {object} args.declared 已解引用的 200 响应 schema（必须有 properties）
   * @param {object} args.body 真实响应体
   * @param {object} args.schemas 组件 schema 全集
   * @returns {{ problems: string[], skipped: string[] }}
   */
  function compareResponse ({ op, declared, body, schemas }) {
    const problems = []
    const skipped = []

    // 顶层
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
    problems.push(...compareTypes(declared.properties, body, {
      op,
      level: 'top',
      label: op + ' 顶层',
      schemas
    }))

    // data 层
    if (!('data' in body)) return { problems, skipped }
    const dataDeclared = resolveSchema(declared.properties.data, schemas)
    const realData = body.data
    if (Array.isArray(realData)) {
      if (!realData.length) {
        skipped.push(op + '（data 是空数组，核不了元素字段）')
        return { problems, skipped }
      }
      const itemSchema = resolveSchema(dataDeclared?.items, schemas)
      if (!itemSchema || !itemSchema.properties) {
        skipped.push(op + '（data 是数组，但文档没登记元素 schema）')
        return { problems, skipped }
      }
      problems.push(...compareLevel(itemSchema.properties, realData[0], {
        op,
        level: 'data[]',
        label: op + ' data[]'
      }))
      problems.push(...compareTypes(itemSchema.properties, realData[0], {
        op,
        level: 'data[]',
        label: op + ' data[]',
        schemas
      }))
    } else if (realData && typeof realData === 'object') {
      if (!dataDeclared || !dataDeclared.properties) {
        skipped.push(op + '（data 是对象，但文档没登记 data 的 schema）')
        return { problems, skipped }
      }
      problems.push(...compareLevel(dataDeclared.properties, realData, {
        op,
        level: 'data',
        label: op + ' data'
      }))
      problems.push(...compareTypes(dataDeclared.properties, realData, {
        op,
        level: 'data',
        label: op + ' data',
        schemas
      }))
    }

    return { problems, skipped }
  }

  return { isExcepted, compareTypes, compareLevel, compareResponse }
}
