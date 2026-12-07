import type { PostImage, PostVideo } from '@/data'

export interface MediaOriginRect {
  left: number
  top: number
  width: number
  height: number
}

export interface MediaViewerImagesPayload {
  kind: 'images'
  images: readonly PostImage[]
  initialIndex: number
  label: string
  postId?: string
  originRect?: MediaOriginRect | null
  triggerEl?: HTMLElement | null
  /** 是否由当前地址已有 ?media= 自动拉起（关闭时 replaceState 而非 history.back） */
  fromUrl?: boolean
}

export interface MediaViewerVideoPayload {
  kind: 'video'
  video: PostVideo
  label: string
  postId?: string
  initialTime?: number
  originRect?: MediaOriginRect | null
  triggerEl?: HTMLElement | null
  onSyncVideo?: (state: { currentTime: number; muted: boolean }) => void
  fromUrl?: boolean
}

export type MediaViewerPayload = MediaViewerImagesPayload | MediaViewerVideoPayload

export interface MediaViewerSnapshot {
  id: number
  payload: MediaViewerPayload
}

let nextOpenId = 1
let current: MediaViewerSnapshot | null = null
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

export function snapshotOriginRect(el: Element | null | undefined): MediaOriginRect | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return null
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

export function openMediaViewer(payload: MediaViewerPayload): void {
  current = { id: nextOpenId++, payload }
  notify()
}

export function closeMediaViewer(): void {
  if (current === null) return
  current = null
  notify()
}

export function getMediaViewerSnapshot(): MediaViewerSnapshot | null {
  return current
}

export function subscribeMediaViewer(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
