import { useEffect, useRef, useState } from 'react'
import { ImageOff, Play, X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { ChatImageAttachment, ChatMessageType, ChatVideoAttachment } from '@/data'
import { usePostMediaSrc } from '@/app/plaza/localMedia'
import { formatDuration } from '@/app/plaza/postLayout'
import { getGsSticker, gsStickerUrl, type GsStickerId } from '@/lib/gsStickers'

export interface ChatMediaBubbleProps {
  type?: ChatMessageType
  image?: ChatImageAttachment | null
  video?: ChatVideoAttachment | null
  stickerId?: GsStickerId | null
  mine: boolean
  senderLabel: string
}

function ChatImageCard({ image, senderLabel }: { image: ChatImageAttachment; senderLabel: string }) {
  const { src, missing } = usePostMediaSrc(image.ref, 'image')
  const [failed, setFailed] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const ratio = image.width > 0 && image.height > 0 ? image.width / image.height : 1
  const clampedRatio = Math.max(0.6, Math.min(1.8, ratio))

  useEffect(() => {
    if (!zoomed) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomed])

  if (missing || failed || !src) {
    return (
      <div
        data-testid="chat-media-image"
        style={{ aspectRatio: String(clampedRatio) }}
        className="flex w-48 max-w-full items-center justify-center rounded-card border border-line bg-subtle text-text-secondary"
      >
        <ImageOff size={20} strokeWidth={1.5} aria-hidden />
        <span className="sr-only">{senderLabel}发送的图片无法显示</span>
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        data-testid="chat-media-image"
        aria-label={`${senderLabel}发送的图片，轻点查看大图`}
        onClick={() => setZoomed(true)}
        style={{ aspectRatio: String(clampedRatio) }}
        className="focus-ring block w-52 max-w-full cursor-pointer overflow-hidden rounded-card border border-line bg-subtle transition-[transform] duration-press ease-soft active:scale-[0.98]"
      >
        <img
          src={src}
          alt={`${senderLabel}的图片`}
          width={image.width}
          height={image.height}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="block size-full object-cover select-none"
        />
      </button>
      {zoomed ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="查看大图"
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <button
            type="button"
            aria-label="关闭大图"
            onClick={() => setZoomed(false)}
            className="focus-ring absolute top-4 right-4 flex size-11 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white"
          >
            <X size={20} strokeWidth={1.5} aria-hidden />
          </button>
          <img
            src={src}
            alt={`${senderLabel}的图片`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85dvh] max-w-full rounded-card object-contain select-none"
          />
        </div>
      ) : null}
    </>
  )
}

function ChatVideoCard({ video, senderLabel }: { video: ChatVideoAttachment; senderLabel: string }) {
  const poster = usePostMediaSrc(video.posterRef, 'image')
  const [playing, setPlaying] = useState(false)
  const media = usePostMediaSrc(playing ? video.ref : '', 'video')
  const videoRef = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = videoRef.current
    if (!playing || !media.src || !el) return
    el.src = media.src
    void el.play().catch(() => undefined)
    return () => {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
  }, [playing, media.src])

  const ratio = video.width > 0 && video.height > 0 ? video.width / video.height : 4 / 3
  const clampedRatio = Math.max(0.6, Math.min(1.78, ratio))

  return (
    <div
      data-testid="chat-media-video"
      style={{ aspectRatio: String(clampedRatio) }}
      className="relative w-56 max-w-full overflow-hidden rounded-card border border-line bg-black"
    >
      {playing && !media.missing && !failed ? (
        <video
          ref={videoRef}
          controls
          playsInline
          preload="metadata"
          aria-label={`${senderLabel}的视频`}
          onError={() => setFailed(true)}
          className="block size-full object-contain"
        />
      ) : (
        <button
          type="button"
          aria-label={`播放${senderLabel}的视频（${formatDuration(video.durationMs)}）`}
          onClick={() => {
            setFailed(false)
            setPlaying(true)
          }}
          className="focus-ring relative block size-full cursor-pointer"
        >
          {poster.src && !poster.missing ? (
            <img
              src={poster.src}
              alt=""
              width={video.width}
              height={video.height}
              draggable={false}
              className="block size-full object-cover select-none"
            />
          ) : (
            <span className="flex size-full items-center justify-center bg-subtle text-text-secondary">
              <Play size={24} strokeWidth={1.5} aria-hidden />
            </span>
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-black/25">
            <span className="flex size-11 items-center justify-center rounded-full bg-black/65 text-white">
              <Play size={20} strokeWidth={1.5} className="translate-x-0.5" aria-hidden />
            </span>
          </span>
          <span className="absolute right-2 bottom-2 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white tnum">
            {formatDuration(video.durationMs)}
          </span>
        </button>
      )}
    </div>
  )
}

export function ChatMediaBubble({ type, image, video, stickerId, mine, senderLabel }: ChatMediaBubbleProps) {
  if (type === 'sticker' && stickerId) {
    const meta = getGsSticker(stickerId)
    const label = meta?.label ?? '贴纸'
    return (
      <div
        data-testid="chat-media-sticker"
        data-sticker-id={stickerId}
        className={cx('state-in flex', mine ? 'origin-right justify-end' : 'origin-left justify-start')}
      >
        <img
          src={gsStickerUrl(stickerId)}
          alt={`贴纸：${label}`}
          width={112}
          height={112}
          loading="lazy"
          draggable={false}
          className="size-28 rounded-card object-contain select-none"
        />
      </div>
    )
  }

  if (type === 'image' && image) {
    return (
      <div className={cx('state-in flex', mine ? 'origin-right justify-end' : 'origin-left justify-start')}>
        <ChatImageCard image={image} senderLabel={senderLabel} />
      </div>
    )
  }

  if (type === 'video' && video) {
    return (
      <div className={cx('state-in flex', mine ? 'origin-right justify-end' : 'origin-left justify-start')}>
        <ChatVideoCard video={video} senderLabel={senderLabel} />
      </div>
    )
  }

  return null
}
