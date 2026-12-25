import crypto from 'crypto'
import sharp from 'sharp'
import { createSharedStore } from './sharedState.js'
import { logger } from './logger.js'
import { JWT_SECRET } from '../config/jwtSecret.js'

/**
 * 自包含滑块拼图验证码（服务端 sharp 光栅合成，无外部图片/Redis 依赖）
 *
 * 安全演进（深度扫面批次增强）：
 * - token = base64url( ts | nonce | hmac(secret, ts|nonce) )，不含正确答案；
 *   正确答案 targetX 存在服务端 captcha-answers store，验证后删除。
 * - **不再向客户端下发纵向坐标 `y`**：`piece` 由服务端预先绘制在 300×150 全宽透明画布的
 *   正确高度上（拼图纹理直接从背景 `(targetX, y)` 处抠出，初始显示在 `x=0`），
 *   前端只需按水平滑动距离平移整张透明画布。机器无法再读到 `y` 后做单行模板匹配。
 * - **随机轮廓**：圆角主体 + 随机凸榫（圆并集）− 随机凹口（dest-out 挖空），每次形状不同；
 *   拼图块直接从背景真实纹理裁剪（带均匀轮廓亮边），不能用固定颜色/固定模板分割。
 * - **错行假缺口干扰**：额外绘制一个纵向与真实缺口错开（轮廓绝不重叠）、形状也与真缺口不同的
 *   假缺口（暗化纹理 + 同款亮环）。人眼沿拼图块所在水平轨道找契合缺口，不受异行干扰；
 *   简单“找画面里唯一暗块/亮环”的脚本必须同时解形状与纹理匹配。
 * - nonce 一次性消费（原子 setIfAbsent），TTL 5 分钟；答案容差 ±6px 保持真人友好。
 */

const CAPTCHA_SECRET_PLACEHOLDERS = new Set([
  'your-secret-key-here',
  'your-very-secure-captcha-secret-32+chars'
])

export function resolveCaptchaSecret (env = process.env) {
  const raw = env.CAPTCHA_SECRET == null ? '' : String(env.CAPTCHA_SECRET).trim()
  if (raw && !CAPTCHA_SECRET_PLACEHOLDERS.has(raw) && raw.length >= 32) {
    return raw
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'CAPTCHA_SECRET 环境变量未设置或长度不足 32 字符（且不能为占位值），生产环境无法启动'
    )
  }

  // 非生产：派生（不是复用，也没有任何写死的密钥）
  const base = (env.JWT_SECRET == null ? '' : String(env.JWT_SECRET).trim()) || JWT_SECRET
  const derived = crypto
    .createHmac('sha256', base)
    .update('universal-shop:CAPTCHA_SECRET')
    .digest('hex')
  logger.warn('未配置 CAPTCHA_SECRET，已从 JWT_SECRET 派生验证码签名密钥（仅限非生产环境）；正式部署请显式配置')
  return derived
}

const SECRET = resolveCaptchaSecret()

const TTL_MS = 5 * 60 * 1000

// 画布与拼图尺寸
const WIDTH = 300
const HEIGHT = 150
const PIECE_BOX = 48 // 拼图局部外框边长（含最大榫头与亮边，轮廓最外像素不越界）
const RING_PAD = 4
const RING_CANVAS = PIECE_BOX + RING_PAD * 2
const MAX_X = WIDTH - PIECE_BOX // 滑块可拖到的最大 x（252）：拖到 maxX 时拼图外框恰好贴齐背景右缘
const TARGET_X_MIN = 66 // 与初始位置 x=0 的拼图留出充足间距，绝不重叠
const TARGET_X_MAX = 236 // targetX + PIECE_BOX <= 284，缺口完整落在背景内
const Y_MIN = 14
const Y_MAX = HEIGHT - PIECE_BOX - 14 // 88
const TOLERANCE = 6 // 滑块 x 与缺口 targetX 的判定容差（像素）

const usedNonces = createSharedStore('captcha-used')
// 验证码答案：只存服务端，token 里不带
const captchaAnswers = createSharedStore('captcha-answers')

const sign = (payload) =>
  crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')

const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url')
const b64uDec = (s) => Buffer.from(s, 'base64url').toString('utf8')

/** 由种子字符串派生确定性伪随机数发生器（mulberry32） */
function rngFromSeed (seedText) {
  const digest = crypto.createHash('sha256').update(String(seedText)).digest()
  let seed = digest.readUInt32BE(0) >>> 0
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 生成随机拼图轮廓描述：四边各自独立为 凸榫(out) / 凹口(in) / 平边(flat)，
 * 保证至少有 1 个凸榫，形状多变且不会自相交（全部用圆/圆角矩形布尔叠加生成蒙版）。
 */
function makeShapeSpec (rand) {
  const sides = ['top', 'right', 'bottom', 'left']
  let outCount = 0
  const all = sides.map(side => {
    const r = rand()
    const mode = r < 0.4 ? 'out' : r < 0.65 ? 'in' : 'flat'
    if (mode === 'out') outCount++
    return {
      side,
      mode,
      off: Math.round((rand() - 0.5) * 4),
      r: mode === 'out' ? 6.0 + rand() * 1.2 : 5.2 + rand() * 0.8
    }
  })
  if (outCount === 0) {
    const i = Math.floor(rand() * 4)
    all[i] = { ...all[i], mode: 'out', r: 6.4 }
  }
  return { cornerR: 4 + Math.floor(rand() * 3), tabs: all.filter(t => t.mode !== 'flat') }
}

/** 形状签名（用于确保假缺口形状与真缺口不同） */
function shapeSignature (spec) {
  return spec.tabs.map(t => `${t.side}:${t.mode}`).join(',') + `|${spec.tabs.length}|${spec.cornerR > 5 ? 'r1' : 'r0'}`
}

/** 由轮廓描述构造 48×48 alpha 蒙版与精确贴合外轮廓的白色亮环（两者均在 48×48 同一坐标系） */
async function buildMaskAndRing (spec) {
  const B = PIECE_BOX
  const shapes = [`<rect x="11" y="11" width="26" height="26" rx="${spec.cornerR}" fill="#fff"/>`]
  const holes = []
  for (const t of spec.tabs) {
    const base = { top: [24, 11], right: [37, 24], bottom: [24, 37], left: [11, 24] }[t.side]
    const offX = (t.side === 'top' || t.side === 'bottom') ? t.off : 0
    const offY = (t.side === 'left' || t.side === 'right') ? t.off : 0
    if (t.mode === 'out') {
      const dx = t.side === 'left' ? -2 : t.side === 'right' ? 2 : 0
      const dy = t.side === 'top' ? -2 : t.side === 'bottom' ? 2 : 0
      shapes.push(`<circle cx="${base[0] + offX + dx}" cy="${base[1] + offY + dy}" r="${t.r.toFixed(2)}" fill="#fff"/>`)
    } else {
      const dx = t.side === 'left' ? -1.5 : t.side === 'right' ? 1.5 : 0
      const dy = t.side === 'top' ? -1.5 : t.side === 'bottom' ? 1.5 : 0
      holes.push(`<circle cx="${base[0] + offX + dx}" cy="${base[1] + offY + dy}" r="${t.r.toFixed(2)}" fill="#000"/>`)
    }
  }
  const svgOf = (inner) =>
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${B}" height="${B}">${inner}</svg>`)

  let mask = await sharp(svgOf(shapes.join(''))).png().toBuffer()
  if (holes.length) {
    mask = await sharp(mask).composite([{ input: svgOf(holes.join('')), blend: 'dest-out' }]).png().toBuffer()
  }

  // 亮环 = 四向/斜向平移的白色剪影并集 − 居中剪影，最后裁回精确的 B×B 坐标系
  // （注意 sharp 的 extract 在 composite 前执行，所以先落成 Buffer 再 extract，且全部 left/top 非负）
  const whiteSolid = await sharp({
    create: { width: B, height: B, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } }
  }).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
  const S = RING_CANVAS
  const PAD = RING_PAD
  const shifts = [[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2], [-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]
  const ringUnion = await sharp({
    create: { width: S, height: S, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } }
  }).composite(shifts.map(([dx, dy]) => ({
    input: whiteSolid,
    left: Math.round(PAD + dx),
    top: Math.round(PAD + dy)
  }))).png().toBuffer()
  const maskPadded = await sharp({
    create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  }).composite([{ input: mask, left: PAD, top: PAD }]).png().toBuffer()
  const ringBig = await sharp(ringUnion)
    .composite([{ input: maskPadded, blend: 'dest-out' }]).png().toBuffer()
  const ring = await sharp(ringBig)
    .extract({ left: PAD, top: PAD, width: B, height: B })
    .png().toBuffer()
  return { mask, ring }
}

/** 构造带随机波形与色块的富纹理背景场景（保证任意 48×48 裁剪块都有纹理特征） */
async function buildScenePng (nonce) {
  const rand = rngFromSeed(`${nonce}:scene`)
  const h0 = Math.floor(rand() * 360)
  const h1 = (h0 + 80 + Math.floor(rand() * 60)) % 360
  let deco =
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    `<stop offset="0" stop-color="hsl(${h0},75%,55%)"/><stop offset="1" stop-color="hsl(${h1},75%,45%)"/>` +
    `</linearGradient></defs><rect width="${WIDTH}" height="${HEIGHT}" fill="url(#g)"/>`
  for (let i = 0; i < 5; i++) {
    const y0 = (rand() * HEIGHT).toFixed(1)
    const y1 = (rand() * HEIGHT).toFixed(1)
    const mid = (((Number(y0) + Number(y1)) / 2) - 30 + rand() * 20).toFixed(1)
    const h = Math.floor(rand() * 360)
    deco += `<path d="M -20 ${y0} Q 100 ${mid} 320 ${y1}" stroke="hsl(${h},80%,62%)" stroke-width="${(18 + rand() * 20).toFixed(1)}" fill="none" opacity="0.45"/>`
  }
  for (let i = 0; i < 14; i++) {
    deco += `<circle cx="${(rand() * WIDTH).toFixed(1)}" cy="${(rand() * HEIGHT).toFixed(1)}" r="${(10 + rand() * 24).toFixed(1)}" fill="hsl(${Math.floor(rand() * 360)},78%,60%)" opacity="${(0.22 + rand() * 0.25).toFixed(2)}"/>`
  }
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${deco}</svg>`)).png().toBuffer()
}

/** 从背景真实纹理裁出一块并套用形状蒙版（brightness < 1 用于缺口暗化） */
async function makeMaskedCrop (scenePng, x, y, mask, brightness) {
  const B = PIECE_BOX
  let crop = await sharp(scenePng).extract({ left: x, top: y, width: B, height: B }).toBuffer()
  if (brightness !== 1) crop = await sharp(crop).linear(brightness, 0).png().toBuffer()
  return sharp(crop).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
}

/** 选择假缺口位置：与真实缺口纵向中心错开 ≥42px（轮廓绝不重叠），避开所有边缘 */
function pickDecoyY (y) {
  const aboveMax = y - 42
  const belowMin = y + 42
  const bands = []
  if (aboveMax >= 8) bands.push([8, aboveMax])
  if (belowMin <= 94) bands.push([belowMin, 94])
  // 由 y 范围推导保证 bands 至少有一个非空区间
  const band = bands[crypto.randomInt(0, bands.length)]
  return crypto.randomInt(band[0], band[1] + 1)
}

/**
 * 生成滑块拼图验证码：返回 { token, bg, piece, width, height, pieceWidth, maxX, expires_in_ms }
 * 注意：**不返回 `y`**。piece 为 width×height 的全宽透明画布，拼图已画在正确高度、横坐标 0 处。
 */
export async function issueCaptcha () {
  const targetX = crypto.randomInt(TARGET_X_MIN, TARGET_X_MAX + 1)
  const y = crypto.randomInt(Y_MIN, Y_MAX + 1)
  const ts = Date.now()
  const nonce = crypto.randomBytes(16).toString('hex')
  const payload = `${ts}|${nonce}`
  const token = b64u(`${payload}|${sign(payload)}`)

  await captchaAnswers.set(nonce, { targetX, ts }, TTL_MS)

  const realSpec = makeShapeSpec(rngFromSeed(`${nonce}:real-shape`))
  const realSig = shapeSignature(realSpec)
  let decoySpec = makeShapeSpec(rngFromSeed(`${nonce}:decoy-shape:1`))
  for (let k = 2; shapeSignature(decoySpec) === realSig && k < 8; k++) {
    decoySpec = makeShapeSpec(rngFromSeed(`${nonce}:decoy-shape:${k}`))
  }

  const decoyX = crypto.randomInt(TARGET_X_MIN, TARGET_X_MAX)
  const decoyY = pickDecoyY(y)

  const scenePng = await buildScenePng(nonce)
  const [realAssets, decoyAssets] = await Promise.all([
    buildMaskAndRing(realSpec),
    buildMaskAndRing(decoySpec)
  ])

  const [holePatch, decoyHolePatch, piecePatch] = await Promise.all([
    makeMaskedCrop(scenePng, targetX, y, realAssets.mask, 0.38),
    makeMaskedCrop(scenePng, decoyX, decoyY, decoyAssets.mask, 0.38),
    makeMaskedCrop(scenePng, targetX, y, realAssets.mask, 1)
  ])

  const [bgBuf, pieceBuf] = await Promise.all([
    sharp(scenePng).composite([
      { input: holePatch, left: targetX, top: y },
      { input: realAssets.ring, left: targetX, top: y },
      { input: decoyHolePatch, left: decoyX, top: decoyY },
      { input: decoyAssets.ring, left: decoyX, top: decoyY }
    ]).png().toBuffer(),
    sharp({
      create: { width: WIDTH, height: HEIGHT, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
    }).composite([
      { input: piecePatch, left: 0, top: y },
      { input: realAssets.ring, left: 0, top: y }
    ]).png().toBuffer()
  ])

  return {
    token,
    bg: `data:image/png;base64,${bgBuf.toString('base64')}`,
    piece: `data:image/png;base64,${pieceBuf.toString('base64')}`,
    width: WIDTH,
    height: HEIGHT,
    pieceWidth: PIECE_BOX,
    maxX: MAX_X,
    expires_in_ms: TTL_MS
  }
}

/**
 * 仅供测试读取正确答案（生产代码不得调用）。
 * 未设置 ENABLE_CAPTCHA_TEST_API 时一律返回 null。
 */
export async function _getCaptchaAnswerForTests (token) {
  if (process.env.ENABLE_CAPTCHA_TEST_API !== '1') return null
  try {
    const raw = b64uDec(String(token))
    const parts = raw.split('|')
    if (parts.length !== 3) return null
    const record = await captchaAnswers.get(parts[1])
    return record ? Number(record.targetX) : null
  } catch {
    return null
  }
}

export async function verifyCaptcha (token, userAnswer) {
  if (!token || userAnswer === undefined || userAnswer === null) return false
  let raw
  try {
    raw = b64uDec(String(token))
  } catch {
    return false
  }
  const parts = raw.split('|')
  if (parts.length !== 3) return false
  const [tsStr, nonce, sig] = parts
  const ts = parseInt(tsStr, 10)
  if (!Number.isFinite(ts)) return false
  if (Date.now() - ts > TTL_MS) return false

  const expectedSig = sign(`${ts}|${nonce}`)
  if (
    Buffer.byteLength(expectedSig) !== Buffer.byteLength(sig) ||
    !crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(sig))
  ) {
    return false
  }

  // 一次性消费：无论答案对错都先核销 nonce，防同一 token 在 TTL 内穷举答案
  const consumed = await usedNonces.setIfAbsent(
    nonce,
    true,
    Math.max(1, ts + TTL_MS - Date.now())
  )
  if (!consumed) return false

  // 正确答案从服务端存储取（token 内不再携带）
  const record = await captchaAnswers.get(nonce)
  if (!record || !Number.isFinite(Number(record.targetX))) return false
  await captchaAnswers.delete(nonce)

  const answerNum = Number(userAnswer)
  if (!Number.isFinite(answerNum)) return false
  if (Math.abs(answerNum - Number(record.targetX)) > TOLERANCE) return false

  return true
}
