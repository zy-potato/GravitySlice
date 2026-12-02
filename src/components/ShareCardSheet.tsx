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
import type { ShareCardPayload } from '@/lib/shareCard'

export interface ShareCardSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  payload: ShareCardPayload | null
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

function renderShareCardToPng(payload: ShareCardPayload, matrix: boolean[][]): string | null {
  const width = 750
  const height = 980
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  // 极简纸感浅底卡片（去 AI 味渐变，严格对齐 DESIGN.md 令牌风格）
  ctx.fillStyle = '#F7F7F5'
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = '#FFFFFF'
  ctx.strokeStyle = '#E4E4E0'
  ctx.lineWidth = 2
  const pad = 44
  const cardW = width - pad * 2
  const cardH = height - pad * 2
  ctx.beginPath()
  ctx.roundRect(pad, pad, cardW, cardH, 28)
  ctx.fill()
  ctx.stroke()

  // 顶部品牌
  ctx.fillStyle = '#18181B'
  ctx.font = '600 30px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  ctx.fillText('引力切片 GravitySlice', pad + 44, pad + 78)

  ctx.fillStyle = '#71717A'
  ctx.font = '400 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  ctx.fillText(payload.kind === 'profile' ? '个人名片' : '广场分享', pad + 44, pad + 116)

  // 主标题与正文
  let cursorY = pad + 190
  if (payload.kind === 'post' && payload.sliceLabel) {
    ctx.fillStyle = '#F1F1EE'
    ctx.beginPath()
    ctx.roundRect(pad + 44, cursorY - 32, 160, 42, 21)
    ctx.fill()
    ctx.fillStyle = '#18181B'
    ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(`# ${payload.sliceLabel}`, pad + 64, cursorY - 4)
    cursorY += 44
  }

  ctx.fillStyle = '#18181B'
  ctx.font = '700 40px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  const titleLines = wrapLines(ctx, payload.title, cardW - 88, 2)
  for (const line of titleLines) {
    ctx.fillText(line, pad + 44, cursorY)
    cursorY += 54
  }

  if (payload.sliceId) {
    ctx.fillStyle = '#52525B'
    ctx.font = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace'
    const idLine = payload.kind === 'profile' ? `引力号 ${payload.sliceId}` : `${payload.authorName} · ${payload.sliceId}`
    ctx.fillText(idLine, pad + 44, cursorY + 8)
    cursorY += 48
  } else if (payload.kind === 'post') {
    ctx.fillStyle = '#52525B'
    ctx.font = '500 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(payload.authorName, pad + 44, cursorY + 8)
    cursorY += 48
  }

  const bodyText = payload.kind === 'profile' ? payload.subtitle : payload.excerpt
  if (bodyText) {
    ctx.fillStyle = '#52525B'
    ctx.font = '400 26px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    const bodyLines = wrapLines(ctx, bodyText, cardW - 88, 3)
    for (const line of bodyLines) {
      ctx.fillText(line, pad + 44, cursorY + 14)
      cursorY += 40
    }
  }

  // 底部分隔线 + 二维码
  const footerTop = pad + cardH - 290
  ctx.strokeStyle = '#E4E4E0'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(pad + 44, footerTop)
  ctx.lineTo(pad + cardW - 44, footerTop)
  ctx.stroke()

  const qrBoxSize = 216
  const qrX = pad + cardW - 44 - qrBoxSize
  const qrY = footerTop + 36
  const count = matrix.length
  const quiet = 2
  const cell = qrBoxSize / (count + quiet * 2)

  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(qrX, qrY, qrBoxSize, qrBoxSize)
  ctx.fillStyle = '#18181B'
  for (let r = 0; r < count; r += 1) {
    const row = matrix[r]
    if (!row) continue
    for (let c = 0; c < count; c += 1) {
      if (row[c]) {
        ctx.fillRect(
          Math.floor(qrX + (c + quiet) * cell),
          Math.floor(qrY + (r + quiet) * cell),
          Math.ceil(cell),
          Math.ceil(cell),
        )
      }
    }
  }

  ctx.fillStyle = '#18181B'
  ctx.font = '600 26px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  ctx.fillText('微信扫码打开', pad + 44, footerTop + 96)

  ctx.fillStyle = '#71717A'
  ctx.font = '400 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  const hintLines = wrapLines(ctx, payload.hint, cardW - qrBoxSize - 120, 2)
  let hy = footerTop + 138
  for (const line of hintLines) {
    ctx.fillText(line, pad + 44, hy)
    hy += 34
  }

  ctx.fillStyle = '#A1A1AA'
  ctx.font = '400 20px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText('gravityslice.cn', pad + 44, footerTop + 230)

  return canvas.toDataURL('image/png')
}

/**
 * V1.3-1 G1 二维码分享卡片抽屉（按需懒加载，主站首包 0B 增量）：
 * 支持个人主页与帖子详情生成带引力号二维码卡片，支持保存 PNG 与复制公开链接。
 */
export function ShareCardSheet({ open, onOpenChange, payload }: ShareCardSheetProps) {
  const returnFocus = useReturnFocus(open)
  const [saving, setSaving] = useState(false)

  const qrMatrix = useMemo(() => {
    if (!payload) return null
    return encode(payload.url, { ecc: 'M', border: 0 }).data
  }, [payload])

  async function handleCopyLink() {
    if (!payload) return
    const ok = await copyText(payload.url)
    if (ok) toast.success('链接已复制', { id: 'share-card-copy' })
    else toast(payload.url, { id: 'share-card-copy' })
  }

  function handleDownloadPng() {
    if (!payload || !qrMatrix || saving) return
    setSaving(true)
    try {
      const dataUrl = renderShareCardToPng(payload, qrMatrix)
      if (!dataUrl) {
        toast.error('当前浏览器暂不支持导出图片，可截图或复制链接', { id: 'share-card-save' })
        return
      }
      const link = document.createElement('a')
      const slug = payload.sliceId ?? 'gravityslice'
      link.download = `gravityslice-${payload.kind}-${slug}.png`
      link.href = dataUrl
      link.click()
      toast.success('分享卡片已保存', { id: 'share-card-save' })
    } catch {
      toast.error('保存失败，请截图或复制链接', { id: 'share-card-save' })
    } finally {
      setSaving(false)
    }
  }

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
                className="rounded-card border border-line bg-surface p-5 shadow-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BrandMark size={22} className="text-text" />
                    <span className="text-xs font-semibold tracking-tight">引力切片</span>
                  </div>
                  <span className="text-xs text-text-secondary">
                    {payload.kind === 'profile' ? '个人名片' : payload.sliceLabel ? `# ${payload.sliceLabel}` : '广场分享'}
                  </span>
                </div>

                <h3 className="mt-4 text-lg font-semibold leading-snug text-pretty">{payload.title}</h3>

                {payload.sliceId ? (
                  <p
                    data-testid="share-card-slice-id"
                    className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-xs font-medium text-text-secondary tnum"
                  >
                    <Hash size={12} strokeWidth={1.75} aria-hidden />
                    {payload.kind === 'post' ? `${payload.authorName} · ${payload.sliceId}` : payload.sliceId}
                  </p>
                ) : payload.kind === 'post' ? (
                  <p className="mt-1 text-xs text-text-secondary">{payload.authorName}</p>
                ) : null}

                <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-text-secondary text-pretty">
                  {payload.kind === 'profile' ? payload.subtitle : payload.excerpt}
                </p>

                <div className="mt-5 flex items-center justify-between gap-4 border-t border-line pt-4">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-text">扫码打开引力切片</p>
                    <p className="mt-1 text-xs text-text-secondary text-pretty">{payload.hint}</p>
                  </div>
                  <div
                    data-testid="share-card-qr"
                    className="shrink-0 rounded-lg border border-line bg-white p-1.5"
                    aria-label="分享链接二维码"
                  >
                    <svg
                      width={92}
                      height={92}
                      viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                      shapeRendering="crispEdges"
                      role="img"
                      aria-label="二维码"
                    >
                      <rect width={qrMatrix.length} height={qrMatrix.length} fill="#ffffff" />
                      {qrMatrix.map((row, r) =>
                        row.map((dark, c) =>
                          dark ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#18181B" /> : null,
                        ),
                      )}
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
              onClick={handleDownloadPng}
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
