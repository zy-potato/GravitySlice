import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Download, QrCode, X } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { encode } from 'uqr'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'
import { copyText } from '@/app/profile/profilePath'
import {
  SHARE_CARD_QR_ECC,
  SHARE_CARD_QR_QUIET_MODULES,
  shareCardQrMarkRadius,
  type ShareCardPayload,
} from '@/lib/shareCard'

export interface ShareCardSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  payload: ShareCardPayload | null
}

/**
 * 导出图片恒用浅色令牌（DESIGN §1 浅色，与 src/styles/index.css :root 同值）：
 * 分享图会被发到微信等外部场景，不随查看者当前深浅色变化。
 */
const C = {
  bg: '#F7F7F5',
  surface: '#FFFFFF',
  text: '#111111',
  secondary: '#666666',
  subtle: 'rgba(0, 0, 0, 0.05)',
  line: 'rgba(0, 0, 0, 0.06)',
  lineStrong: 'rgba(0, 0, 0, 0.12)',
  accent: '#C2410C',
  paper: '#ECEBE6',
  texture: 'rgba(17, 17, 17, 0.05)',
} as const

const SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'
const font = (weight: number, px: number, family = SANS) => `${weight} ${px}px ${family}`

/** 与 BrandMark 同一几何（viewBox 176..848），Canvas 用 Path2D 复刻 */
const BRAND_ARC = 'M805.4 449.6 A300 300 0 1 1 574.4 218.6'

const W = 750
const PAD = 32
const CARD_X = PAD
const CARD_W = W - PAD * 2
const INNER = 52
const CX = CARD_X + INNER
const CW = CARD_W - INNER * 2
const FOOTER_H = 296
const NOTCH_R = 20
const QR_BOX = 228
const QR_RADIUS = 18
/** 画布按 2 倍绘制：750 宽版式导出 1500 宽 PNG，手机 3 倍屏上预览与发到微信后都不糊 */
const EXPORT_SCALE = 2

interface CardImages {
  avatar?: HTMLImageElement | null
  cover?: HTMLImageElement | null
}

/** 二维码白底框在版式（750 宽）坐标里的位置，预览叠矢量码用 */
interface QrRect {
  x: number
  y: number
  size: number
}

interface CardRender {
  canvas: HTMLCanvasElement
  /** 预览图就是导出画布本身（toDataURL），所见即所得（design-v1.3-4c M-7） */
  src: string
  height: number
  qr: QrRect
}

/** 不能出现在行首的标点（避头）与不能留在行尾的开括号（避尾） */
const NO_LINE_START = new Set([...'，。、！？；：,.!?;:）)」』】》〉〕’”…—～%·'])
const NO_LINE_END = new Set([...'（(「『【《〈〔‘“'])
/** 省略号前不留的标点 */
const TRAILING_PUNCT = /[，、；：,;:\s]+$/u
/**
 * 断行单位：拉丁字母数字串（含常见连接符）整词不拆；「#话题」整体不拆；空白单独一组；其余（中文等）逐字。
 * 单位本身比行还宽时再退回逐字。
 */
const UNIT_RE = /#[^\s#，。、！？；：,!?;:]{1,16}|[A-Za-z0-9@_\-.+/:']+|\s+|./gsu

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const fits = (value: string) => ctx.measureText(value).width <= maxWidth
  const units: string[] = []
  for (const unit of text.match(UNIT_RE) ?? []) {
    if (fits(unit)) units.push(unit)
    else units.push(...unit)
  }
  const lines: string[] = []
  let line: string[] = []
  let index = 0
  while (index < units.length) {
    const unit = units[index]!
    if (line.length === 0 && /^\s+$/u.test(unit)) {
      index += 1
      continue
    }
    if (line.length === 0 || fits(line.join('') + unit)) {
      line.push(unit)
      index += 1
      continue
    }
    // 放不下：先避头（下一单位以标点开头时把本行最后一个单位一起带下去），再避尾（本行以开括号结尾也带下去）
    const carry: string[] = []
    if (NO_LINE_START.has([...unit][0] ?? '') && line.length > 1) carry.unshift(line.pop()!)
    while (line.length > 1 && NO_LINE_END.has([...line[line.length - 1]!].at(-1) ?? '')) carry.unshift(line.pop()!)
    lines.push(line.join('').trimEnd())
    if (lines.length >= maxLines) return withEllipsis(ctx, lines, maxWidth)
    line = carry
  }
  if (line.length) lines.push(line.join('').trimEnd())
  return lines
}

/** 超过行数：最后一行收尾处的逗号顿号去掉，补「…」并保证不越界 */
function withEllipsis(ctx: CanvasRenderingContext2D, lines: string[], maxWidth: number): string[] {
  let chars = [...lines[lines.length - 1]!.replace(TRAILING_PUNCT, '')]
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > maxWidth) {
    chars = [...chars.slice(0, -1).join('').replace(TRAILING_PUNCT, '')]
  }
  lines[lines.length - 1] = `${chars.join('')}…`
  return lines
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const iw = img.naturalWidth
  const ih = img.naturalHeight
  if (!iw || !ih) return
  // object-fit: cover，居中安全裁切
  const scale = Math.max(w / iw, h / ih)
  const sw = w / scale
  const sh = h / scale
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h)
}

function drawBrandMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 672, size / 672)
  ctx.translate(-176, -176)
  ctx.strokeStyle = C.text
  ctx.lineWidth = 64
  ctx.lineCap = 'round'
  ctx.stroke(new Path2D(BRAND_ARC))
  ctx.fillStyle = C.text
  ctx.beginPath()
  ctx.arc(512, 512, 84, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = C.accent
  ctx.beginPath()
  ctx.arc(724.1, 299.9, 58, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/** 同心轨道 + 切片刻度底纹（4–6% 不透明度，无渐变炫光） */
function drawOrbitTexture(ctx: CanvasRenderingContext2D, cardY: number): void {
  const ox = CARD_X + CARD_W - 36
  const oy = cardY + 236
  ctx.save()
  ctx.strokeStyle = C.texture
  ctx.lineWidth = 2
  for (const r of [118, 198, 278, 358, 438]) {
    ctx.beginPath()
    ctx.arc(ox, oy, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  const tickR = 278
  for (let i = 0; i < 48; i += 1) {
    const a = (i / 48) * Math.PI * 2
    const len = i % 4 === 0 ? 18 : 9
    ctx.beginPath()
    ctx.moveTo(ox + Math.cos(a) * tickR, oy + Math.sin(a) * tickR)
    ctx.lineTo(ox + Math.cos(a) * (tickR + len), oy + Math.sin(a) * (tickR + len))
    ctx.stroke()
  }
  ctx.restore()
}

function pill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  opts: { font: string; height: number; padX: number; fill?: string; stroke?: string; color: string },
): number {
  ctx.font = opts.font
  const w = Math.ceil(ctx.measureText(text).width) + opts.padX * 2
  ctx.beginPath()
  ctx.roundRect(x, y, w, opts.height, opts.height / 2)
  if (opts.fill) {
    ctx.fillStyle = opts.fill
    ctx.fill()
  }
  if (opts.stroke) {
    ctx.strokeStyle = opts.stroke
    ctx.lineWidth = 1.5
    ctx.stroke()
  }
  ctx.fillStyle = opts.color
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + opts.padX, y + opts.height / 2 + 1)
  ctx.textBaseline = 'alphabetic'
  return w
}

/**
 * 画暖纸引言块（左侧细信号橙竖线）。返回块高度；lines 为空返回 0。
 */
function quoteBlock(ctx: CanvasRenderingContext2D, lines: string[], y: number, size: number, lineH: number): number {
  if (lines.length === 0) return 0
  const h = lines.length * lineH + 52
  ctx.fillStyle = C.paper
  ctx.beginPath()
  ctx.roundRect(CX, y, CW, h, 20)
  ctx.fill()
  ctx.fillStyle = C.accent
  ctx.beginPath()
  ctx.roundRect(CX + 22, y + 24, 4, h - 48, 2)
  ctx.fill()
  ctx.fillStyle = C.text
  ctx.font = font(400, size)
  let ly = y + 26 + lineH * 0.72
  for (const line of lines) {
    ctx.fillText(line, CX + 48, ly)
    ly += lineH
  }
  return h
}

/**
 * 两段式绘制：先量版面（measureText 与画布尺寸无关）累积绘制指令并算出总高度，
 * 再按内容高度定画布尺寸后一次性执行——避免短简介留大片空白、长内容压住票根区。
 */
function renderShareCard(
  payload: ShareCardPayload,
  matrix: boolean[][],
  images: CardImages,
): { canvas: HTMLCanvasElement; height: number; qr: QrRect } | null {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = 10
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const ops: Array<() => void> = []
  const cardY = PAD
  let y = cardY + 52

  // —— 品牌区：BrandMark + 主副标 + 极细描边胶囊标签 ——
  const brandTop = y
  ops.push(() => {
    drawBrandMark(ctx, CX, brandTop, 48)
    ctx.fillStyle = C.text
    ctx.font = font(600, 30)
    ctx.fillText('引力切片', CX + 66, brandTop + 24)
    ctx.fillStyle = C.secondary
    ctx.font = font(400, 18)
    ctx.fillText('GravitySlice', CX + 67, brandTop + 48)
    const label = payload.kind === 'profile' ? '个人名片' : '广场切片'
    ctx.font = font(500, 20)
    const lw = Math.ceil(ctx.measureText(label).width) + 36
    pill(ctx, CX + CW - lw, brandTop + 4, label, {
      font: font(500, 20),
      height: 40,
      padX: 18,
      stroke: C.lineStrong,
      color: C.secondary,
    })
  })
  y += 48 + 56

  if (payload.kind === 'profile') {
    // —— 大圆头像（已允许跨域的图）或暖纸首字徽章，外圈轨道 + 信号橙卫星点 ——
    const R = 80
    const acx = CX + R + 14
    const acy = y + R + 14
    const avatar = images.avatar ?? null
    const initial = [...payload.title][0] ?? '引'
    ops.push(() => {
      ctx.save()
      ctx.beginPath()
      ctx.arc(acx, acy, R, 0, Math.PI * 2)
      ctx.closePath()
      ctx.fillStyle = C.paper
      ctx.fill()
      if (avatar) {
        ctx.clip()
        drawCoverImage(ctx, avatar, acx - R, acy - R, R * 2, R * 2)
      } else {
        ctx.fillStyle = C.text
        ctx.font = font(600, 68)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(initial, acx, acy + 3)
      }
      ctx.restore()
      ctx.strokeStyle = C.lineStrong
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(acx, acy, R + 12, 0, Math.PI * 2)
      ctx.stroke()
      const sa = -Math.PI / 4
      ctx.fillStyle = C.surface
      ctx.beginPath()
      ctx.arc(acx + Math.cos(sa) * (R + 12), acy + Math.sin(sa) * (R + 12), 13, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = C.accent
      ctx.beginPath()
      ctx.arc(acx + Math.cos(sa) * (R + 12), acy + Math.sin(sa) * (R + 12), 9, 0, Math.PI * 2)
      ctx.fill()
    })
    y += R * 2 + 28 + 36

    ctx.font = font(600, 44)
    const nameLines = wrapLines(ctx, payload.title, CW, 2)
    const nameTop = y
    ops.push(() => {
      ctx.fillStyle = C.text
      ctx.font = font(600, 44)
      nameLines.forEach((line, i) => ctx.fillText(line, CX, nameTop + 40 + i * 56))
    })
    y += nameLines.length * 56 + 8

    if (payload.sliceId) {
      const capsuleTop = y + 8
      const text = `引力号 · ${payload.sliceId}`
      ops.push(() =>
        pill(ctx, CX, capsuleTop, text, { font: font(600, 22, MONO), height: 44, padX: 20, fill: C.subtle, color: C.text }),
      )
      y += 8 + 44
    }
    y += 36

    ctx.font = font(400, 28)
    const quoteLines = wrapLines(ctx, payload.subtitle, CW - 76, 4)
    const quoteTop = y
    ops.push(() => quoteBlock(ctx, quoteLines, quoteTop, 28, 44))
    y += quoteLines.length > 0 ? quoteLines.length * 44 + 52 : 0
  } else {
    // —— 帖子版：分区胶囊 → 16:10 封面（有图）→ 标题 → 摘要（无图时暖纸摘录卡）→ 作者署名 ——
    const chipTop = y
    ops.push(() =>
      pill(ctx, CX, chipTop, `# ${payload.categoryLabel}`, {
        font: font(500, 22),
        height: 42,
        padX: 18,
        fill: C.subtle,
        color: C.text,
      }),
    )
    y += 42 + 32

    const cover = images.cover ?? null
    if (cover) {
      const ch = Math.round((CW * 10) / 16)
      const coverTop = y
      ops.push(() => {
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(CX, coverTop, CW, ch, 20)
        ctx.fillStyle = C.paper
        ctx.fill()
        ctx.clip()
        drawCoverImage(ctx, cover, CX, coverTop, CW, ch)
        ctx.restore()
      })
      y += ch + 36
    }

    ctx.font = font(600, 40)
    const titleLines = wrapLines(ctx, payload.title, CW, cover ? 2 : 3)
    const titleTop = y
    ops.push(() => {
      ctx.fillStyle = C.text
      ctx.font = font(600, 40)
      titleLines.forEach((line, i) => ctx.fillText(line, CX, titleTop + 38 + i * 54))
    })
    y += titleLines.length * 54 + 12

    if (payload.excerpt) {
      if (cover) {
        ctx.font = font(400, 26)
        const lines = wrapLines(ctx, payload.excerpt, CW, 2)
        const top = y
        ops.push(() => {
          ctx.fillStyle = C.secondary
          ctx.font = font(400, 26)
          lines.forEach((line, i) => ctx.fillText(line, CX, top + 30 + i * 40))
        })
        y += lines.length * 40 + 12
      } else {
        y += 16
        ctx.font = font(400, 28)
        const lines = wrapLines(ctx, payload.excerpt, CW - 76, 5)
        const top = y
        ops.push(() => quoteBlock(ctx, lines, top, 28, 44))
        y += lines.length * 44 + 52 + 8
      }
    }

    // 作者署名行：名字 + 引力号胶囊；放不下一行时胶囊换到下一行，绝不越出卡片
    const authorTop = y + 20
    const idText = payload.sliceId ? `引力号 · ${payload.sliceId}` : null
    ctx.font = font(600, 24)
    const nameW = ctx.measureText(payload.authorName).width
    ctx.font = font(500, 20, MONO)
    const idW = idText ? ctx.measureText(idText).width + 28 : 0
    const idInline = !idText || nameW + 16 + idW <= CW
    ops.push(() => {
      ctx.fillStyle = C.text
      ctx.font = font(600, 24)
      ctx.fillText(payload.authorName, CX, authorTop + 30)
      if (idText) {
        pill(ctx, idInline ? CX + nameW + 16 : CX, idInline ? authorTop + 6 : authorTop + 48, idText, {
          font: font(500, 20, MONO),
          height: 36,
          padX: 14,
          fill: C.subtle,
          color: C.secondary,
        })
      }
    })
    y += 20 + 44 + (idInline ? 0 : 44)
  }

  const contentBottom = y + 44
  const footerTop = Math.max(contentBottom, cardY + 620)
  const cardH = footerTop - cardY + FOOTER_H
  const H = cardH + PAD * 2

  // 改尺寸会重置画布状态；之后所有指令自行设置样式。按 EXPORT_SCALE 放大，版式仍用 750 宽坐标
  canvas.width = W * EXPORT_SCALE
  canvas.height = H * EXPORT_SCALE
  ctx.setTransform(EXPORT_SCALE, 0, 0, EXPORT_SCALE, 0, 0)

  // —— 底色 + 卡片 ——
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(CARD_X, cardY, CARD_W, cardH, 32)
  ctx.fillStyle = C.surface
  ctx.fill()
  ctx.clip()
  drawOrbitTexture(ctx, cardY)
  ctx.restore()
  ctx.strokeStyle = C.line
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(CARD_X, cardY, CARD_W, cardH, 32)
  ctx.stroke()

  for (const op of ops) op()

  // —— 票根：左右缺口 + 细虚线 ——
  for (const nx of [CARD_X, CARD_X + CARD_W]) {
    ctx.fillStyle = C.bg
    ctx.beginPath()
    ctx.arc(nx, footerTop, NOTCH_R, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = C.line
    ctx.lineWidth = 2
    ctx.beginPath()
    if (nx === CARD_X) ctx.arc(nx, footerTop, NOTCH_R, -Math.PI / 2, Math.PI / 2)
    else ctx.arc(nx, footerTop, NOTCH_R, Math.PI / 2, (Math.PI * 3) / 2)
    ctx.stroke()
  }
  ctx.save()
  ctx.strokeStyle = C.lineStrong
  ctx.lineWidth = 2
  ctx.setLineDash([10, 10])
  ctx.beginPath()
  ctx.moveTo(CARD_X + NOTCH_R + 16, footerTop)
  ctx.lineTo(CARD_X + CARD_W - NOTCH_R - 16, footerTop)
  ctx.stroke()
  ctx.restore()

  // —— 二维码：白底 + 极细圆角边框 + ≥4 模块静区 + 中心品牌圆点（≤6% 面积） ——
  const qrX = CX + CW - QR_BOX
  const qrY = footerTop + 34
  ctx.fillStyle = '#FFFFFF'
  ctx.strokeStyle = C.lineStrong
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.roundRect(qrX, qrY, QR_BOX, QR_BOX, QR_RADIUS)
  ctx.fill()
  ctx.stroke()
  const count = matrix.length
  const quiet = SHARE_CARD_QR_QUIET_MODULES
  const cell = QR_BOX / (count + quiet * 2)
  const sx = qrX + quiet * cell
  const sy = qrY + quiet * cell
  ctx.fillStyle = C.text
  for (let r = 0; r < count; r += 1) {
    const row = matrix[r]
    if (!row) continue
    for (let c = 0; c < count; c += 1) {
      if (row[c]) {
        ctx.fillRect(Math.floor(sx + c * cell), Math.floor(sy + r * cell), Math.ceil(cell), Math.ceil(cell))
      }
    }
  }
  const symbol = count * cell
  const markR = shareCardQrMarkRadius(symbol)
  const mcx = sx + symbol / 2
  const mcy = sy + symbol / 2
  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.arc(mcx, mcy, markR, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = C.accent
  ctx.beginPath()
  ctx.arc(mcx, mcy, markR * 0.6, 0, Math.PI * 2)
  ctx.fill()

  // —— 扫码引导语 + 域名 ——
  const textW = CW - QR_BOX - 36
  ctx.fillStyle = C.text
  ctx.font = font(600, 28)
  ctx.fillText('微信扫码打开', CX, footerTop + 86)
  ctx.fillStyle = C.secondary
  ctx.font = font(400, 22)
  wrapLines(ctx, payload.hint, textW, 3).forEach((line, i) => ctx.fillText(line, CX, footerTop + 130 + i * 34))
  ctx.fillStyle = C.secondary
  ctx.font = font(500, 20, MONO)
  ctx.fillText('gravityslice.cn', CX, footerTop + FOOTER_H - 42)

  return { canvas, height: H, qr: { x: qrX, y: qrY, size: QR_BOX } }
}

function loadImage(url: string, timeoutMs = 4000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    let settled = false
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(value)
    }
    const timer = window.setTimeout(() => finish(null), timeoutMs)
    // 匿名跨域：同源地址照常加载；跨域且无 CORS 头的直接失败而非污染画布
    img.crossOrigin = 'anonymous'
    img.onload = () => finish(img.naturalWidth > 0 ? img : null)
    img.onerror = () => finish(null)
    img.src = url
  })
}

/** toBlob 包一层：画布被污染时浏览器会同步抛 SecurityError，这里吞掉返回 null，由调用方降级重绘 */
function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    } catch {
      resolve(null)
    }
  })
}

/** 画一版并编码成预览图；画布被跨域图片污染（toDataURL 抛 SecurityError）或不支持 Canvas 时返回 null 并释放临时画布 */
function paintCard(payload: ShareCardPayload, matrix: boolean[][], images: CardImages): CardRender | null {
  const out = renderShareCard(payload, matrix, images)
  if (!out) return null
  try {
    return { ...out, src: out.canvas.toDataURL('image/png') }
  } catch {
    out.canvas.width = 0
    out.canvas.height = 0
    return null
  }
}

/** 头像 / 封面最多等这么久再出第一版预览：同源图通常更快，等得到就只画一次，免得预览闪一下换图 */
const FIRST_PAINT_WAIT_MS = 450
/** 抽屉关上后等退场动画（220ms）走完再释放画布与预览图，免得退场途中预览先变回骨架 */
const RELEASE_AFTER_CLOSE_MS = 300

/** 把画布缩成 0×0：iOS Safari 对画布总内存有上限，靠 GC 回收不及时，主动清掉后备存储 */
function releaseCanvas(render: CardRender | null | undefined): void {
  if (!render) return
  render.canvas.width = 0
  render.canvas.height = 0
}

/**
 * 生成预览（= 导出图）：打开时画；有头像 / 封面时先等一小会儿，等不到先出无图版，图到了再换上；
 * 图片失败或污染画布一律降级无图版式，绝不把错误抛给用户。同一份内容只画一次。
 */
function useCardRender(open: boolean, payloadOrNull: ShareCardPayload | null, matrix: boolean[][] | null) {
  const [state, setState] = useState<{ key: string; render: CardRender | null; done: boolean } | null>(null)
  const doneKey = useRef('')
  const latestRenderRef = useRef<CardRender | null>(null)
  useEffect(() => {
    latestRenderRef.current = state?.render ?? null
  }, [state])
  useEffect(
    () => () => {
      releaseCanvas(latestRenderRef.current)
      latestRenderRef.current = null
    },
    [],
  )
  const key = payloadOrNull ? JSON.stringify(payloadOrNull) : ''
  // 父组件每次渲染都会新建 payload 对象（帖子详情每秒刷新时间），按内容取稳定引用，免得画到一半被重启
  const payload = useMemo(() => (key ? (JSON.parse(key) as ShareCardPayload) : null), [key])
  useEffect(() => {
    if (!open || !payload || !matrix || doneKey.current === key) return
    let cancelled = false
    let waitTimer: ReturnType<typeof setTimeout> | undefined
    const imageUrl = payload.kind === 'profile' ? payload.avatarUrl : payload.coverUrl
    const asImages = (img: HTMLImageElement): CardImages => (payload.kind === 'profile' ? { avatar: img } : { cover: img })
    const loading = imageUrl ? loadImage(imageUrl) : Promise.resolve(null)
    void (async () => {
      const early = await Promise.race([
        loading,
        new Promise<undefined>((resolve) => {
          waitTimer = setTimeout(() => resolve(undefined), FIRST_PAINT_WAIT_MS)
        }),
      ])
      if (cancelled) return
      if (early !== undefined) {
        const render = (early && paintCard(payload, matrix, asImages(early))) || paintCard(payload, matrix, {})
        doneKey.current = key
        setState((prev) => {
          if (prev?.render && prev.render !== render) releaseCanvas(prev.render)
          return { key, render, done: true }
        })
        return
      }
      const plain = paintCard(payload, matrix, {})
      setState((prev) => {
        if (prev?.render && prev.render !== plain) releaseCanvas(prev.render)
        return { key, render: plain, done: false }
      })
      const img = await loading
      if (cancelled) {
        releaseCanvas(plain)
        return
      }
      const full = img ? paintCard(payload, matrix, asImages(img)) : null
      if (full) releaseCanvas(plain)
      const finalRender = full ?? plain
      doneKey.current = key
      setState((prev) => {
        if (prev?.render && prev.render !== finalRender) releaseCanvas(prev.render)
        return { key, render: finalRender, done: true }
      })
    })()
    return () => {
      cancelled = true
      // 被取消时首帧等待的计时器一并清掉（code-v1.3-6a L-3）；等待中的 Promise 不再有人用，随作用域回收
      clearTimeout(waitTimer)
    }
  }, [open, key, payload, matrix])
  // 关上抽屉后释放导出画布与 dataURL（code-v1.3-6a L-4）：组件是懒加载的、关了也不卸载，否则一直占着一张 1500 宽的 PNG；
  // 下次打开按同一份内容重画（doneKey 清空）。退场动画期间保留预览；关上后立刻又打开则取消释放
  useEffect(() => {
    if (open) return
    const timer = setTimeout(() => {
      doneKey.current = ''
      setState((prev) => {
        releaseCanvas(prev?.render)
        return null
      })
    }, RELEASE_AFTER_CLOSE_MS)
    return () => clearTimeout(timer)
  }, [open])
  const current = state?.key === key ? state : null
  return { render: current?.render ?? null, failed: Boolean(current?.done && !current.render) }
}

/**
 * V1.3-1 G1 二维码分享卡片抽屉（按需懒加载，主站首包 0B 增量）：
 * 支持个人主页与帖子详情生成带引力号二维码卡片，支持保存 PNG 与复制公开链接。
 * V1.3-4c 按契约 §6 / 蓝图 §8 重绘：品牌区 + 同心轨道底纹 + 头像 / 封面 + 暖纸引言块 + 票根扫码区，
 * 二维码纠错 Q、≥4 模块静区、中心品牌圆点 ≤6% 面积；图片失败降级无图版式。
 */
export function ShareCardSheet({ open, onOpenChange, payload }: ShareCardSheetProps) {
  const returnFocus = useReturnFocus(open)
  const [saving, setSaving] = useState(false)

  const url = payload?.url ?? null
  const qrMatrix = useMemo(() => (url ? encode(url, { ecc: SHARE_CARD_QR_ECC, border: 0 }).data : null), [url])
  const { render, failed } = useCardRender(open, payload, qrMatrix)

  async function handleCopyLink() {
    if (!payload) return
    const ok = await copyText(payload.url)
    if (ok) toast.success('链接已复制', { id: 'share-card-copy' })
    else toast(payload.url, { id: 'share-card-copy' })
  }

  async function handleDownloadPng() {
    if (!payload || saving) return
    if (!render) {
      toast.error('当前浏览器暂不支持导出图片，可截图或复制链接', { id: 'share-card-save' })
      return
    }
    setSaving(true)
    try {
      // 保存的就是预览这张画布
      const blob = await canvasToBlob(render.canvas)
      if (!blob) {
        toast.error('当前浏览器暂不支持导出图片，可截图或复制链接', { id: 'share-card-save' })
        return
      }
      const href = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const slug = payload.sliceId ?? 'gravityslice'
      link.download = `gravityslice-${payload.kind}-${slug}.png`
      link.href = href
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 1000)
      toast.success('分享卡片已保存', { id: 'share-card-save' })
    } catch {
      toast.error('保存失败，请截图或复制链接', { id: 'share-card-save' })
    } finally {
      setSaving(false)
    }
  }

  const generating = Boolean(payload && qrMatrix && !render && !failed)

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          data-testid="share-card-sheet"
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="flex shrink-0 items-center justify-between gap-2 pt-1 pr-2 pl-4">
            <div className="flex items-center gap-2">
              <QrCode size={18} strokeWidth={1.5} className="text-text-secondary" aria-hidden />
              <Drawer.Title asChild>
                <h2 className="text-base font-semibold">分享二维码卡片</h2>
              </Drawer.Title>
            </div>
            <button
              type="button"
              aria-label="关闭分享卡片"
              onClick={() => onOpenChange(false)}
              className="focus-ring flex size-11 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
            >
              <X size={18} strokeWidth={1.5} />
            </button>
          </header>
          <Drawer.Description className="px-4 pb-3 text-xs text-text-secondary text-pretty">
            保存图片发给朋友或微信群，扫码直达；卡片不含任何精确位置信息。
          </Drawer.Description>

          {payload && qrMatrix ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <figure
                data-testid="share-card-preview"
                aria-busy={generating || undefined}
                className="relative mx-auto w-full max-w-[360px]"
                style={{ aspectRatio: `${W} / ${render?.height ?? 1040}` }}
              >
                {render ? (
                  <>
                    {/* 手机上长按这张图可直接存相册（微信内置浏览器不支持下载时也能用）；alt 留空，读屏只读 figure 的 sr-only figcaption，不连读两遍 */}
                    <img
                      src={render.src}
                      alt=""
                      className="fade-in block size-full rounded-card select-none"
                    />
                    <QrOverlay matrix={qrMatrix} qr={render.qr} height={render.height} />
                  </>
                ) : failed ? (
                  <div className="flex size-full flex-col items-center justify-center gap-1 rounded-card bg-subtle px-6 text-center">
                    <p className="text-sm font-medium">这台设备生成不了卡片图片</p>
                    <p className="text-xs text-text-secondary text-pretty">可以先复制链接发给朋友，打开就是同一个页面。</p>
                  </div>
                ) : (
                  <div aria-hidden className="size-full animate-pulse rounded-card bg-subtle motion-reduce:animate-none" />
                )}
                <figcaption className="sr-only">
                  {payload.kind === 'profile' ? (
                    <>
                      <span>{payload.title}，</span>
                      {payload.sliceId ? <span data-testid="share-card-slice-id">引力号 · {payload.sliceId}，</span> : null}
                      <span>{payload.subtitle}。</span>
                    </>
                  ) : (
                    <>
                      <span data-testid="share-card-category"># {payload.categoryLabel}，</span>
                      <span>{payload.title}，</span>
                      {payload.excerpt ? <span>{payload.excerpt}，</span> : null}
                      <span>{payload.authorName}</span>
                      {payload.sliceId ? <span data-testid="share-card-slice-id">，引力号 · {payload.sliceId}</span> : null}
                      <span>。</span>
                    </>
                  )}
                  <span>{payload.hint}</span>
                </figcaption>
              </figure>
              {render ? (
                <p className="mt-2 hidden text-center text-xs text-text-secondary pointer-coarse:block">
                  也可以长按卡片保存到相册
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex shrink-0 items-center gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
            <Button
              type="button"
              variant="secondary"
              data-testid="share-card-copy-link"
              className="flex-1 gap-1.5"
              onClick={() => void handleCopyLink()}
            >
              <Copy size={16} strokeWidth={1.5} aria-hidden />
              复制链接
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="share-card-save-png"
              className="flex-1 gap-1.5"
              disabled={saving || generating || failed}
              onClick={() => void handleDownloadPng()}
            >
              <Download size={16} strokeWidth={1.5} aria-hidden />
              {saving || generating ? '生成中…' : '保存图片'}
            </Button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}

/**
 * 预览图上二维码那一块再叠一层同一矩阵的矢量码：位置、静区、中心圆点与画布逐一对应（看起来和导出图一样），
 * 任何缩放下模块边缘都锐利，电脑屏幕上直接用手机扫也稳。只盖住白底框内部，画布上的细边框照常露出。
 * 不接收指针事件：长按仍落在下面的图片上。
 */
function QrOverlay({ matrix, qr, height }: { matrix: boolean[][]; qr: QrRect; height: number }) {
  const inset = 0.75
  const quiet = SHARE_CARD_QR_QUIET_MODULES
  const total = matrix.length + quiet * 2
  const markR = shareCardQrMarkRadius(matrix.length)
  const pct = (value: number, of: number) => `${(value / of) * 100}%`
  return (
    <div
      data-testid="share-card-qr"
      role="img"
      aria-label="分享链接二维码"
      className="pointer-events-none absolute overflow-hidden bg-white"
      style={{
        left: pct(qr.x + inset, W),
        top: pct(qr.y + inset, height),
        width: pct(qr.size - inset * 2, W),
        height: pct(qr.size - inset * 2, height),
        borderRadius: pct(QR_RADIUS - inset, qr.size - inset * 2),
      }}
    >
      <svg
        viewBox={`${-quiet} ${-quiet} ${total} ${total}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label="二维码"
        className="block size-full"
      >
        {matrix.map((row, r) =>
          row.map((dark, c) => (dark ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#111111" /> : null)),
        )}
        <circle cx={matrix.length / 2} cy={matrix.length / 2} r={markR} fill="#ffffff" shapeRendering="geometricPrecision" />
        <circle
          cx={matrix.length / 2}
          cy={matrix.length / 2}
          r={markR * 0.6}
          fill={C.accent}
          shapeRendering="geometricPrecision"
        />
      </svg>
    </div>
  )
}
