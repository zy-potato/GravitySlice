import { useMemo, useState } from 'react'
import { Copy, Download, Hash, QrCode, X } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { encode } from 'uqr'
import { BrandMark } from '@/components/BrandMark'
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

interface CardImages {
  avatar?: HTMLImageElement | null
  cover?: HTMLImageElement | null
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = [...text]
  const lines: string[] = []
  let current = ''
  for (const ch of chars) {
    const next = current + ch
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current)
      if (lines.length >= maxLines) {
        const last = lines[lines.length - 1]!
        lines[lines.length - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : `${last}…`
        return lines
      }
      current = ch
    } else {
      current = next
    }
  }
  if (current) lines.push(current)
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
function renderShareCard(payload: ShareCardPayload, matrix: boolean[][], images: CardImages): HTMLCanvasElement | null {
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

  // 改尺寸会重置画布状态；之后所有指令自行设置样式
  canvas.width = W
  canvas.height = H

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
  ctx.roundRect(qrX, qrY, QR_BOX, QR_BOX, 18)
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

  return canvas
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

async function exportShareCard(payload: ShareCardPayload, matrix: boolean[][]): Promise<Blob | null> {
  const imageUrl = payload.kind === 'profile' ? payload.avatarUrl : payload.coverUrl
  const img = imageUrl ? await loadImage(imageUrl) : null
  const images: CardImages = payload.kind === 'profile' ? { avatar: img } : { cover: img }
  const canvas = renderShareCard(payload, matrix, images)
  if (!canvas) return null
  const blob = await canvasToBlob(canvas)
  if (blob || !img) return blob
  // 跨域污染或编码失败：降级为无图版式重绘，绝不把错误抛给用户
  const plain = renderShareCard(payload, matrix, {})
  return plain ? canvasToBlob(plain) : null
}

/** 预览用的同心轨道底纹（与导出图同一几何，跟随深浅色令牌） */
function OrbitTexture() {
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox="0 0 240 240"
      className="pointer-events-none absolute -top-16 -right-20 size-72 text-text opacity-[0.06]"
    >
      {[38, 62, 86, 110].map((r) => (
        <circle key={r} cx={120} cy={120} r={r} fill="none" stroke="currentColor" strokeWidth={0.8} />
      ))}
    </svg>
  )
}

function PreviewAvatar({ url, initial }: { url: string | null; initial: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="relative inline-flex size-16 shrink-0 items-center justify-center">
      <span aria-hidden className="absolute -inset-1.5 rounded-full border border-line-strong" />
      <span
        aria-hidden
        className="absolute top-0 right-0 size-2.5 rounded-full bg-accent ring-2 ring-surface"
      />
      {url && !failed ? (
        <img
          src={url}
          alt=""
          className="size-16 rounded-full bg-paper object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span aria-hidden className="flex size-16 items-center justify-center rounded-full bg-paper text-xl font-semibold text-text">
          {initial}
        </span>
      )}
    </span>
  )
}

function PreviewCover({ url }: { url: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <img
      src={url}
      alt=""
      className="mt-3 aspect-[16/10] w-full rounded-card bg-paper object-cover"
      onError={() => setFailed(true)}
    />
  )
}

function QuoteBlock({ text, lines = 3 }: { text: string; lines?: 3 | 4 }) {
  if (!text) return null
  return (
    <div className="relative mt-4 rounded-card bg-paper py-3 pr-3 pl-6">
      <span aria-hidden className="absolute top-3.5 bottom-3.5 left-3 w-0.5 rounded-full bg-accent" />
      {/* 截断放内层：外层内边距不参与 line-clamp，避免露出半行（design-v1.3-4c H-3） */}
      <p
        className={cx(
          'text-sm leading-relaxed text-text text-pretty',
          lines === 4 ? 'line-clamp-4' : 'line-clamp-3',
        )}
      >
        {text}
      </p>
    </div>
  )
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

  async function handleCopyLink() {
    if (!payload) return
    const ok = await copyText(payload.url)
    if (ok) toast.success('链接已复制', { id: 'share-card-copy' })
    else toast(payload.url, { id: 'share-card-copy' })
  }

  async function handleDownloadPng() {
    if (!payload || !qrMatrix || saving) return
    setSaving(true)
    try {
      const blob = await exportShareCard(payload, qrMatrix)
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

  const qrSize = qrMatrix ? qrMatrix.length + SHARE_CARD_QR_QUIET_MODULES * 2 : 0
  const markR = qrMatrix ? shareCardQrMarkRadius(qrMatrix.length) : 0

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          data-testid="share-card-sheet"
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2">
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
              className="focus-ring -mr-1 flex size-10 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:text-text"
            >
              <X size={18} strokeWidth={1.5} />
            </button>
          </header>
          <Drawer.Description className="px-4 pb-3 text-xs text-text-secondary">
            保存图片发给朋友或微信群，扫码直达；卡片不含任何精确位置信息。
          </Drawer.Description>

          {payload && qrMatrix ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <div
                data-testid="share-card-preview"
                className="relative overflow-hidden rounded-card border border-line bg-surface"
              >
                <OrbitTexture />
                <div className="relative p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BrandMark size={22} className="text-text" />
                      <span className="flex flex-col">
                        <span className="text-xs leading-4 font-semibold tracking-tight">引力切片</span>
                        <span lang="en" className="text-xs leading-4 text-text-secondary">
                          GravitySlice
                        </span>
                      </span>
                    </div>
                    <span className="rounded-full border border-line-strong px-2.5 py-0.5 text-xs text-text-secondary">
                      {payload.kind === 'profile' ? '个人名片' : '广场切片'}
                    </span>
                  </div>

                  {payload.kind === 'profile' ? (
                    <>
                      <div className="mt-5 flex items-center gap-4">
                        <PreviewAvatar url={payload.avatarUrl} initial={[...payload.title][0] ?? '引'} />
                        <div className="min-w-0">
                          <h3 className="text-lg leading-snug font-semibold text-pretty">{payload.title}</h3>
                          {payload.sliceId ? (
                            <p
                              data-testid="share-card-slice-id"
                              className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 font-mono text-xs font-medium text-text tnum"
                            >
                              <Hash size={12} strokeWidth={1.75} aria-hidden />
                              引力号 · {payload.sliceId}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <QuoteBlock text={payload.subtitle} />
                    </>
                  ) : (
                    <>
                      <span
                        data-testid="share-card-category"
                        className="mt-4 inline-flex rounded-full bg-subtle px-2.5 py-0.5 text-xs font-medium text-text"
                      >
                        # {payload.categoryLabel}
                      </span>
                      {payload.coverUrl ? <PreviewCover url={payload.coverUrl} /> : null}
                      <h3 className="mt-3 text-lg leading-snug font-semibold text-pretty">{payload.title}</h3>
                      {payload.coverUrl ? (
                        payload.excerpt ? (
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-text-secondary text-pretty">
                            {payload.excerpt}
                          </p>
                        ) : null
                      ) : (
                        <QuoteBlock text={payload.excerpt} lines={4} />
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-text">{payload.authorName}</span>
                        {payload.sliceId ? (
                          <span
                            data-testid="share-card-slice-id"
                            className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 font-mono text-xs text-text-secondary tnum"
                          >
                            <Hash size={12} strokeWidth={1.75} aria-hidden />
                            {payload.sliceId}
                          </span>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>

                {/* 票根：左右半圆缺口（同抽屉底色）+ 细虚线 */}
                <div aria-hidden className="relative h-0 border-t border-dashed border-line-strong mx-4">
                  <span className="absolute -top-2.5 -left-[26px] size-5 rounded-full border border-line bg-bg" />
                  <span className="absolute -top-2.5 -right-[26px] size-5 rounded-full border border-line bg-bg" />
                </div>

                <div className="relative flex items-center justify-between gap-4 p-5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-text">微信扫码打开</p>
                    <p className="mt-1 text-xs leading-relaxed text-text-secondary text-pretty">{payload.hint}</p>
                    <p className="mt-2 font-mono text-xs text-text-secondary">gravityslice.cn</p>
                  </div>
                  <div
                    data-testid="share-card-qr"
                    className="shrink-0 rounded-[10px] border border-line-strong bg-white"
                    aria-label="分享链接二维码"
                  >
                    <svg
                      width={104}
                      height={104}
                      viewBox={`${-SHARE_CARD_QR_QUIET_MODULES} ${-SHARE_CARD_QR_QUIET_MODULES} ${qrSize} ${qrSize}`}
                      shapeRendering="crispEdges"
                      role="img"
                      aria-label="二维码"
                      className="rounded-[10px]"
                    >
                      <rect
                        x={-SHARE_CARD_QR_QUIET_MODULES}
                        y={-SHARE_CARD_QR_QUIET_MODULES}
                        width={qrSize}
                        height={qrSize}
                        fill="#ffffff"
                      />
                      {qrMatrix.map((row, r) =>
                        row.map((dark, c) =>
                          dark ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#111111" /> : null,
                        ),
                      )}
                      <circle
                        cx={qrMatrix.length / 2}
                        cy={qrMatrix.length / 2}
                        r={markR}
                        fill="#ffffff"
                        shapeRendering="geometricPrecision"
                      />
                      <circle
                        cx={qrMatrix.length / 2}
                        cy={qrMatrix.length / 2}
                        r={markR * 0.6}
                        fill="#C2410C"
                        shapeRendering="geometricPrecision"
                      />
                    </svg>
                  </div>
                </div>
              </div>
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
              disabled={saving}
              onClick={() => void handleDownloadPng()}
            >
              <Download size={16} strokeWidth={1.5} aria-hidden />
              {saving ? '生成中…' : '保存图片'}
            </Button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
