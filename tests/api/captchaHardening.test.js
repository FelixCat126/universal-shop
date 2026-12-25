/**
 * 滑块验证码几何与防机器增强测试（CAP-GEO）
 *
 * 每个断言都针对一个具体的攻击面或可证伪性质，而不是“返回了字符串就过”：
 *   CAP-GEO-1  响应绝不包含 y；piece 为全宽透明画布且拼图实体确实画在不同纵向高度
 *   CAP-GEO-2  piece 里的纹理就是缺口处真实纹理（暗化比例 ≈0.38 像素级吻合），且正确 answer 验证通过
 *   CAP-GEO-3  随机轮廓非固定模板：连续样本的形状签名显著多样
 */
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { issueCaptcha, verifyCaptcha, _getCaptchaAnswerForTests } from '@server/utils/captcha.js'

const decodePng = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64')

async function pieceOpaqueBounds (pieceBuf) {
  const { data, info } = await sharp(pieceBuf).raw().toBuffer({ resolveWithObject: true })
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const a = data[(y * info.width + x) * info.channels + 3]
      if (a > 128) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return { minX, minY, maxX, maxY, width: info.width, height: info.height, channels: info.channels, raw: data }
}

describe('滑块验证码几何与防机器增强', () => {
  it('CAP-GEO-1 响应不泄露 y，piece 为全宽透明画布且拼图画在不同高度', async () => {
    const yCenters = new Set()
    for (let i = 0; i < 8; i++) {
      const c = await issueCaptcha()
      expect('y' in c, '响应里不能再出现 y 字段').toBe(false)
      expect(JSON.stringify(c)).not.toMatch(/"y"\s*:/)
      const b = await pieceOpaqueBounds(decodePng(c.piece))
      expect(b.width).toBe(c.width)
      expect(b.height).toBe(c.height)
      // 拼图实体在画布左侧起始位置（含亮环不超出外框），纵向在合法区间内
      expect(b.maxX).toBeLessThan(60)
      expect(b.minY).toBeGreaterThanOrEqual(6)
      expect(b.maxY).toBeLessThan(c.height - 4)
      yCenters.add(Math.round((b.minY + b.maxY) / 2 / 10))
    }
    expect(yCenters.size, '8 次出图的纵向位置应足够多样（服务端确实画在不同高度）').toBeGreaterThanOrEqual(3)
  })

  it('CAP-GEO-2 piece 纹理与缺口原纹理严格对位（暗化系数 ≈0.38），拖到 targetX 可通过', async () => {
    for (let round = 0; round < 3; round++) {
      const c = await issueCaptcha()
      const targetX = await _getCaptchaAnswerForTests(c.token)
      expect(targetX).toBeTypeOf('number')

      const bgBuf = decodePng(c.bg)
      const pieceBuf = decodePng(c.piece)
      const bgRes = await sharp(bgBuf).raw().toBuffer({ resolveWithObject: true })
      const pcRes = await sharp(pieceBuf).raw().toBuffer({ resolveWithObject: true })
      const bgRaw = bgRes.data
      const pcRaw = pcRes.data
      const bc = bgRes.info.channels
      const pc = pcRes.info.channels

      let sumBgLuma = 0
      let sumPcLuma = 0
      let count = 0
      // 只取拼图内部实心像素（alpha=255 且非白色外环：RGB 不全 > 245），避开亮环自身
      for (let y = 6; y < c.height - 6; y++) {
        for (let x = 4; x < 44; x++) {
          const pi = (y * c.width + x) * pc
          if (pcRaw[pi + 3] < 255) continue
          if (pcRaw[pi] > 245 && pcRaw[pi + 1] > 245 && pcRaw[pi + 2] > 245) continue
          const gx = targetX + x
          const bi = (y * c.width + gx) * bc
          const bLuma = 0.299 * bgRaw[bi] + 0.587 * bgRaw[bi + 1] + 0.114 * bgRaw[bi + 2]
          const pLuma = 0.299 * pcRaw[pi] + 0.587 * pcRaw[pi + 1] + 0.114 * pcRaw[pi + 2]
          sumBgLuma += bLuma
          sumPcLuma += pLuma
          count++
        }
      }
      expect(count).toBeGreaterThan(200)
      const ratio = sumBgLuma / sumPcLuma
      // 缺口是原纹理 linear(0.38, 0) 暗化得到的 → 比值必须在 0.38 附近（约 0.33~0.43）；
      // 若拼图块画错了高度，比值的偏离会非常大（≈1.0），必红。
      expect(ratio, `bg/piece 亮度比应接近缺口暗化系数 0.38，实测 ${ratio.toFixed(3)}`).toBeGreaterThan(0.32)
      expect(ratio).toBeLessThan(0.44)

      expect(await verifyCaptcha(c.token, targetX)).toBe(true)
    }
  })

  it('CAP-GEO-3 拼图轮廓每次随机变化，不再是固定模板形状', async () => {
    const sigs = new Set()
    for (let i = 0; i < 8; i++) {
      // 相对拼图自身外框左上角对齐采样（消除纵向位置差异，只比较形状本身）
      const c = await issueCaptcha()
      const b = await pieceOpaqueBounds(decodePng(c.piece))
      const bx0 = Math.max(0, b.minX - 2)
      const by0 = Math.max(0, b.minY - 2)
      let bits = ''
      for (let dy = 0; dy < 52; dy += 3) {
        for (let dx = 0; dx < 52; dx += 3) {
          const px = bx0 + dx
          const py = by0 + dy
          const inside = px < c.width && py < c.height ? b.raw[(py * c.width + px) * b.channels + 3] > 128 : false
          bits += inside ? '1' : '0'
        }
      }
      sigs.add(bits)
    }
    expect(sigs.size, '8 个样本中至少应有 4 种不同轮廓').toBeGreaterThanOrEqual(4)
  })
})
