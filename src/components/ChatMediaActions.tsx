import { useRef, useState, type ChangeEvent } from 'react'
import { ImagePlus, Loader2, Video, X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { ChatMessageAttachmentInput } from '@/data'
import { newId } from '@/lib/id'
import { stripVideoLocation, VideoMetaError } from '@/lib/videoMetadata'
import { uploadApiChatImage, uploadApiVideo } from '@/app/apiMediaUpload'
import { prepareImage, IMAGE_ACCEPT, ImagePickError } from '@/app/plaza/compress'
import { idbRef, rememberImages, toStoredImage } from '@/app/plaza/localMedia'
import { IMAGES as IDB_IMAGES, openPlazaDb, runTx } from '@/app/plaza/plazaDb'
import { captureFrame, defaultPosterMs, prepareVideo, THUMB_WIDTH_MAX, VIDEO_ACCEPT, VideoPickError } from '@/app/plaza/video'

export interface ChatMediaActionsProps {
  visitorId: string
  disabled?: boolean
  onSendAttachment: (attachment: ChatMessageAttachmentInput) => Promise<boolean>
  onError: (message: string) => void
}

async function persistLocalBlobs(items: { key: string; blob: Blob }[]) {
  rememberImages(items)
  const db = await openPlazaDb()
  if (!db) return
  try {
    const records = await Promise.all(items.map(async (it) => ({ key: it.key, stored: await toStoredImage(it.blob) })))
    await runTx(db, IDB_IMAGES, 'readwrite', (tx) => {
      const store = tx.objectStore(IDB_IMAGES)
      for (const r of records) store.put(r.stored, r.key)
    })
  } catch {
    // 内存缓存已有，刷新前仍可查看
  }
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ImagePickError || err instanceof VideoPickError) return err.reason
  if (err instanceof VideoMetaError) return err.message
  if (typeof err === 'object' && err !== null && 'reason' in err && typeof (err as { reason?: unknown }).reason === 'string') {
    return (err as { reason: string }).reason
  }
  return fallback
}

export function ChatMediaActions({ visitorId, disabled = false, onSendAttachment, onError }: ChatMediaActionsProps) {
  const imageInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const [busyLabel, setBusyLabel] = useState<string | null>(null)
  const [busyVideo, setBusyVideo] = useState(false)

  const busy = disabled || busyLabel !== null

  async function handleImagePick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) return
    setBusyLabel('正在发送图片…')
    try {
      const compressed = await prepareImage(file)
      if (uploadApiChatImage) {
        const mime = compressed.blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'
        const uploaded = await uploadApiChatImage(visitorId, compressed.blob, mime)
        await onSendAttachment({ type: 'image', image: uploaded })
      } else {
        const key = newId()
        await persistLocalBlobs([{ key, blob: compressed.blob }])
        await onSendAttachment({
          type: 'image',
          image: { ref: idbRef(key), width: compressed.width, height: compressed.height },
        })
      }
    } catch (err) {
      onError(errorMessage(err, '图片没发出去，请重试'))
    } finally {
      setBusyLabel(null)
    }
  }

  async function handleVideoPick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusyVideo(true)
    setBusyLabel('正在处理视频…')
    let objectUrl: string | null = null
    try {
      const prepared = await prepareVideo(file, { allowServerTranscode: Boolean(uploadApiVideo) })
      const posterMs = prepared.browserPlayable ? defaultPosterMs(prepared.durationMs) : 0
      if (uploadApiVideo) {
        const result = await uploadApiVideo(visitorId, prepared.blob, prepared.contentType, {
          purpose: 'chat',
          posterMs,
          signal: controller.signal,
          onPhase: (phase) => setBusyLabel(phase === 'uploading' ? '正在上传视频…' : '视频安全转码中…'),
        })
        if (!result.ref || !result.posterRef) throw new Error('missing_video_ref')
        await onSendAttachment({
          type: 'video',
          video: {
            ref: result.ref,
            posterRef: result.posterRef,
            width: result.width || prepared.width,
            height: result.height || prepared.height,
            durationMs: result.durationMs || prepared.durationMs,
          },
        })
      } else {
        // 本机演示模式在浏览器堆内存剥离位置元数据，限制 50MB 防大文件触发标签页 OOM
        if (prepared.blob.size > 50 * 1024 * 1024) {
          throw new VideoPickError('本机演示模式聊天视频不能超过 50MB')
        }
        const bytes = new Uint8Array(await prepared.blob.arrayBuffer())
        const stripped = stripVideoLocation(bytes)
        const cleanBlob = new Blob([stripped.bytes.slice()], { type: prepared.blob.type || 'video/mp4' })
        objectUrl = URL.createObjectURL(cleanBlob)
        const poster = await captureFrame(objectUrl, posterMs, THUMB_WIDTH_MAX)
        const vidKey = newId()
        const posterKey = newId()
        await persistLocalBlobs([
          { key: vidKey, blob: cleanBlob },
          { key: posterKey, blob: poster.blob },
        ])
        await onSendAttachment({
          type: 'video',
          video: {
            ref: idbRef(vidKey),
            posterRef: idbRef(posterKey),
            width: prepared.width,
            height: prepared.height,
            durationMs: prepared.durationMs,
          },
        })
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        onError(errorMessage(err, '视频没发出去，换一段试试'))
      }
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      if (abortRef.current === controller) abortRef.current = null
      setBusyVideo(false)
      setBusyLabel(null)
    }
  }

  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label="发送图片"
        aria-disabled={busy || undefined}
        data-testid="chat-pick-image"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!busy) imageInputRef.current?.click()
        }}
        className={cx(
          'focus-ring inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary',
          'transition-[transform,background-color,color] duration-press ease-soft hover:bg-subtle hover:text-text active:scale-[0.97]',
          'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100',
        )}
      >
        <ImagePlus size={20} strokeWidth={1.5} aria-hidden />
      </button>

      <button
        type="button"
        aria-label="发送视频"
        aria-disabled={busy || undefined}
        data-testid="chat-pick-video"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!busy) videoInputRef.current?.click()
        }}
        className={cx(
          'focus-ring inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary',
          'transition-[transform,background-color,color] duration-press ease-soft hover:bg-subtle hover:text-text active:scale-[0.97]',
          'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100',
        )}
      >
        <Video size={20} strokeWidth={1.5} aria-hidden />
      </button>

      {busyLabel ? (
        <span
          role="status"
          data-testid="chat-media-progress"
          className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-2.5 py-1 text-xs text-text-secondary"
        >
          <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden />
          <span>{busyLabel}</span>
          {busyVideo ? (
            <button
              type="button"
              aria-label="取消视频处理"
              onClick={() => abortRef.current?.abort()}
              className="focus-ring ml-0.5 rounded-full p-0.5 hover:text-text"
            >
              <X size={12} strokeWidth={1.5} aria-hidden />
            </button>
          ) : null}
        </span>
      ) : null}

      <input
        ref={imageInputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        tabIndex={-1}
        aria-hidden
        data-testid="chat-image-file"
        onChange={(e) => void handleImagePick(e)}
        className="sr-only"
      />
      <input
        ref={videoInputRef}
        type="file"
        accept={VIDEO_ACCEPT}
        tabIndex={-1}
        aria-hidden
        data-testid="chat-video-file"
        onChange={(e) => void handleVideoPick(e)}
        className="sr-only"
      />
    </div>
  )
}
