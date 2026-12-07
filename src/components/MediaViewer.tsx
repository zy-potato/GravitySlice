import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react'
import { toast } from 'sonner'
import { clsx as cx } from 'clsx'
import type { PostImage, PostVideo } from '@/data'
import { usePostImageSrc, usePostMediaSrc } from '@/app/plaza/localMedia'
import { claimPlayback, releasePlayback } from '@/app/plaza/playback'
import { lockBodyScroll } from '@/components/bodyScrollLock'
import { trapTabKey } from '@/components/focusTrap'
import { getVideoMutedPreference, setVideoMutedPreference } from '@/components/mediaPreference'
import { closeMediaViewer, type MediaOriginRect, type MediaViewerPayload } from '@/components/mediaViewerBus'
import { prefersReducedMotion } from '@/components/motionPreference'

/* ---------- URL 与历史栈协调器（安卓返回键关闭查看器而非离开页面） ---------- */

interface ViewerHistoryEntry {
  token: number
  onPop: () => void
}

let nextViewerToken = 1
let pendingViewerBacks = 0
let backTimer: ReturnType<typeof setTimeout> | null = null
let popListenerBound = false
const viewerHistoryStack: ViewerHistoryEntry[] = []
const pendingOpenTasks: Array<() => void> = []

function readViewerToken(state: unknown): number | null {
  if (!state || typeof state !== 'object') return null
  const val = (state as { __gsMediaViewer?: unknown }).__gsMediaViewer
  return typeof val === 'number' ? val : null
}

function buildMediaUrl(paramValue: string | null): string {
  const url = new URL(window.location.href)
  if (paramValue === null) url.searchParams.delete('media')
  else url.searchParams.set('media', paramValue)
  return `${url.pathname}${url.search}${url.hash}`
}

function mediaParamFor(payload: MediaViewerPayload, index: number): string {
  const postId = payload.postId
  if (postId) {
    const detailPath = `/plaza/${encodeURIComponent(postId)}`
    if (window.location.pathname === detailPath) return String(index)
    return `${postId}:${index}`
  }
  return String(index)
}

function drainPendingOpens(): void {
  while (pendingOpenTasks.length > 0) {
    pendingOpenTasks.shift()?.()
  }
}

function ensurePopListener(): void {
  if (popListenerBound || typeof window === 'undefined') return
  popListenerBound = true
  window.addEventListener('popstate', () => {
    if (pendingViewerBacks > 0) {
      pendingViewerBacks -= 1
      if (pendingViewerBacks === 0) {
        if (backTimer) {
          clearTimeout(backTimer)
          backTimer = null
        }
        drainPendingOpens()
      }
      return
    }
    const top = viewerHistoryStack[viewerHistoryStack.length - 1]
    if (!top) return
    if (readViewerToken(window.history.state) !== top.token) {
      top.onPop()
    }
  })
}

function scheduleViewerBack(): void {
  pendingViewerBacks += 1
  if (backTimer) clearTimeout(backTimer)
  backTimer = setTimeout(() => {
    pendingViewerBacks = 0
    backTimer = null
    drainPendingOpens()
  }, 200)
  window.history.back()
}

/* ---------- 缩放与原位放大辅助 ---------- */

const MIN_SCALE = 1
const MAX_SCALE = 4
const DOUBLE_TAP_SCALE = 2.2
const DOUBLE_TAP_MS = 280
const DOUBLE_TAP_DIST_PX = 32
const SWIPE_LOCK_PX = 8
const DISMISS_DISTANCE_PX = 96
const DISMISS_VELOCITY = 0.45
const SWIPE_VELOCITY = 0.35

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function clampPan(x: number, y: number, scale: number, vw: number, vh: number): { x: number; y: number } {
  if (scale <= 1) return { x: 0, y: 0 }
  const maxX = (vw * (scale - 1)) / 2
  const maxY = (vh * (scale - 1)) / 2
  return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) }
}

function computeIntroTransform(originRect: MediaOriginRect | null | undefined, ratio: number): string | null {
  if (!originRect || originRect.width <= 0 || originRect.height <= 0) return null
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (vw <= 0 || vh <= 0) return null
  const safeRatio = ratio > 0 && Number.isFinite(ratio) ? ratio : originRect.width / originRect.height
  let targetW = vw
  if (vw / safeRatio > vh) {
    targetW = vh * safeRatio
  }
  const dx = originRect.left + originRect.width / 2 - vw / 2
  const dy = originRect.top + originRect.height / 2 - vh / 2
  const s = clamp(originRect.width / Math.max(1, targetW), 0.16, 1)
  return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${s.toFixed(3)})`
}

/* ---------- 主组件 ---------- */

/**
 * 全屏媒体查看器（V1.4-3 F4）：
 * - 独立懒加载分块（零首包增量），仅展示已发布、已剥离元数据的帖子图片/视频；
 * - 图片：左右滑切图、双指捏合与双击缩放、缩放后拖拽平移、页码「2/5」、下滑关闭、键盘 ←/→/+/-/0/Esc；
 * - 视频：原生控件全屏播放、记住静音偏好（gs.settings.videoMuted）、联动全局单播协调器；
 * - 历史栈 + URL `?media=` 联动：安卓硬件返回键 / 浏览器后退关闭查看器而不离开原页；
 * - 从触发卡片/轮播的原位放大过渡，减弱动效下改淡入。
 */
export function MediaViewer({ payload }: { payload: MediaViewerPayload }) {
  const initialIndex =
    payload.kind === 'images' ? clamp(payload.initialIndex, 0, Math.max(0, payload.images.length - 1)) : 0
  const [index, setIndex] = useState(initialIndex)
  const indexRef = useRef(index)
  useLayoutEffect(() => {
    indexRef.current = index
  }, [index])
  const [announce, setAnnounce] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const stageWrapRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  const pushedHistoryRef = useRef(false)
  const tokenRef = useRef<number | null>(null)
  const closedRef = useRef(false)

  // 锁底层滚动 + 初始聚焦关闭键 + 收起发帖成功浮条 + 卸载归还焦点
  useEffect(() => {
    toast.dismiss('post-published')
    const unlock = lockBodyScroll()
    const triggerEl = payload.triggerEl ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    const frame = requestAnimationFrame(() => closeBtnRef.current?.focus({ preventScroll: true }))
    return () => {
      cancelAnimationFrame(frame)
      unlock()
      if (triggerEl && triggerEl.isConnected) {
        requestAnimationFrame(() => triggerEl.focus({ preventScroll: true }))
      }
    }
  }, [payload.triggerEl])

  // 关闭入口：区分 UI 关闭（仅当前历史项仍属于本次查看器才退栈，避免路由切换卸载时撤销新路由，code-v1.4-3 H-1）与浏览器返回关闭
  const requestClose = useCallback(
    (fromPopState = false) => {
      if (closedRef.current) return
      closedRef.current = true
      if (pushedHistoryRef.current) {
        pushedHistoryRef.current = false
        if (!fromPopState && tokenRef.current !== null && readViewerToken(window.history.state) === tokenRef.current) {
          scheduleViewerBack()
        }
      } else if (payload.fromUrl) {
        const clean = buildMediaUrl(null)
        window.history.replaceState(window.history.state, '', clean)
      }
      closeMediaViewer()
    },
    [payload.fromUrl],
  )

  // URL + 历史栈联动
  useEffect(() => {
    ensurePopListener()
    const token = ++nextViewerToken
    tokenRef.current = token
    let active = true
    const entry: ViewerHistoryEntry = {
      token,
      onPop: () => {
        if (!active) return
        requestClose(true)
      },
    }

    const push = () => {
      if (!active || closedRef.current) return
      if (!payload.fromUrl) {
        const prev = window.history.state
        const nextState = prev && typeof prev === 'object' ? { ...prev, __gsMediaViewer: token } : { __gsMediaViewer: token }
        // 读取最新 indexRef，防止排队推栈期间用户已切图（code-v1.4-3 M-1）
        const url = buildMediaUrl(mediaParamFor(payload, indexRef.current))
        window.history.pushState(nextState, '', url)
        pushedHistoryRef.current = true
        viewerHistoryStack.push(entry)
      }
    }

    if (pendingViewerBacks > 0) pendingOpenTasks.push(push)
    else push()

    return () => {
      active = false
      const idx = viewerHistoryStack.indexOf(entry)
      if (idx >= 0) viewerHistoryStack.splice(idx, 1)
      if (pushedHistoryRef.current && !closedRef.current) {
        pushedHistoryRef.current = false
        // 仅当栈顶仍为本次查看器历史项才 back；路由切换引发的卸载不能撤销刚进入的新路由（code-v1.4-3 H-1）
        if (readViewerToken(window.history.state) === token) {
          scheduleViewerBack()
        }
      }
    }
    // 仅在打开这一次查看器生命周期内推入 1 条历史记录；切图走 replaceState
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  // 切图时同步更新 URL 参数（不新增历史记录；排队推栈完成前不写脏底层历史项，code-v1.4-3 M-1）
  const firstIndexSync = useRef(true)
  useEffect(() => {
    if (firstIndexSync.current) {
      firstIndexSync.current = false
      return
    }
    if (closedRef.current) return
    const ownsCurrentEntry =
      payload.fromUrl || (pushedHistoryRef.current && tokenRef.current !== null && readViewerToken(window.history.state) === tokenRef.current)
    if (!ownsCurrentEntry) return
    const nextUrl = buildMediaUrl(mediaParamFor(payload, index))
    window.history.replaceState(window.history.state, '', nextUrl)
  }, [payload, index])

  // 原位放大过渡（FLIP，减弱动效下改淡入）
  useLayoutEffect(() => {
    const stage = stageWrapRef.current
    const backdrop = backdropRef.current
    if (!stage || !backdrop) return
    if (prefersReducedMotion()) return

    const firstRatio =
      payload.kind === 'video'
        ? payload.video.width / Math.max(1, payload.video.height)
        : (payload.images[initialIndex]?.width ?? 3) / Math.max(1, payload.images[initialIndex]?.height ?? 4)
    const intro = computeIntroTransform(payload.originRect, firstRatio)
    if (!intro) {
      backdrop.style.opacity = '0'
      stage.style.opacity = '0'
      stage.style.transform = 'scale(0.96)'
      void stage.getBoundingClientRect()
      const frame = requestAnimationFrame(() => {
        backdrop.style.transition = 'opacity 180ms var(--ease-soft)'
        backdrop.style.opacity = '1'
        stage.style.transition = 'opacity 200ms var(--ease-soft), transform 200ms var(--ease-soft)'
        stage.style.opacity = '1'
        stage.style.transform = 'scale(1)'
      })
      const clean = setTimeout(() => {
        backdrop.style.transition = ''
        stage.style.transition = ''
        stage.style.transform = ''
      }, 220)
      return () => {
        cancelAnimationFrame(frame)
        clearTimeout(clean)
      }
    }

    backdrop.style.opacity = '0'
    stage.style.transform = intro
    stage.style.transition = 'none'
    void stage.getBoundingClientRect()
    const frame = requestAnimationFrame(() => {
      backdrop.style.transition = 'opacity 200ms var(--ease-soft)'
      backdrop.style.opacity = '1'
      stage.style.transition = 'transform 240ms var(--ease-soft)'
      stage.style.transform = 'translate3d(0, 0, 0) scale(1)'
    })
    const clean = setTimeout(() => {
      backdrop.style.transition = ''
      stage.style.transition = ''
      stage.style.transform = ''
    }, 260)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(clean)
    }
  }, [payload, initialIndex])

  const count = payload.kind === 'images' ? payload.images.length : 1

  const goTo = useCallback(
    (next: number) => {
      if (payload.kind !== 'images') return
      const clamped = clamp(next, 0, payload.images.length - 1)
      if (clamped !== index) {
        setIndex(clamped)
        setAnnounce(`第 ${clamped + 1} / ${payload.images.length} 张`)
      }
    },
    [payload, index],
  )

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      requestClose()
      return
    }
    if (event.key === 'Tab') {
      trapTabKey(event, dialogRef.current)
    }
  }

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={payload.label || '媒体查看器'}
      data-testid="media-viewer"
      data-kind={payload.kind}
      onKeyDown={onDialogKeyDown}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden select-none"
    >
      <div
        ref={backdropRef}
        aria-hidden
        data-testid="media-viewer-backdrop"
        className="absolute inset-0 bg-black"
      />

      {/* 顶栏：页码（多图） + 关闭按钮（44×44 触控热区） */}
      <div className="pointer-events-none relative z-20 flex items-center justify-between px-4 pt-[max(12px,env(safe-area-inset-top))] pb-2">
        {payload.kind === 'images' && count > 1 ? (
          <span
            data-testid="media-viewer-counter"
            className="inline-flex h-8 items-center rounded-full bg-black/55 px-3 text-sm font-medium text-white tnum"
          >
            {index + 1}/{count}
          </span>
        ) : (
          <span aria-hidden />
        )}
        <button
          ref={closeBtnRef}
          type="button"
          data-testid="media-viewer-close"
          aria-label="关闭查看器"
          onClick={() => requestClose()}
          className="focus-ring pointer-events-auto flex size-11 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 transition-[transform,background-color] duration-press ease-soft hover:bg-white/20 focus-visible:ring-offset-black active:scale-[0.97]"
        >
          <X size={20} strokeWidth={1.5} aria-hidden />
        </button>
      </div>

      {/* 媒体主舞台 */}
      <div ref={stageWrapRef} className="relative z-10 flex min-h-0 flex-1 flex-col">
        {payload.kind === 'images' ? (
          <ImageStage
            images={payload.images}
            index={index}
            onIndexChange={goTo}
            onAnnounce={setAnnounce}
            onRequestClose={() => requestClose()}
            backdropRef={backdropRef}
          />
        ) : (
          <VideoStage
            video={payload.video}
            label={payload.label}
            initialTime={payload.initialTime}
            onSyncVideo={payload.onSyncVideo}
            onRequestClose={() => requestClose()}
            backdropRef={backdropRef}
          />
        )}
      </div>

      <p role="status" className="sr-only">
        {announce}
      </p>
    </div>,
    document.body,
  )
}

/* ---------- 图片查看舞台（左右滑 / 双指捏合 / 双击缩放 / 下滑关闭 / 键盘） ---------- */

function ImageStage({
  images,
  index,
  onIndexChange,
  onAnnounce,
  onRequestClose,
  backdropRef,
}: {
  images: readonly PostImage[]
  index: number
  onIndexChange: (next: number) => void
  onAnnounce: (text: string) => void
  onRequestClose: () => void
  backdropRef: React.RefObject<HTMLDivElement | null>
}) {
  const count = images.length
  const stageRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [drag, setDrag] = useState<{ mode: 'idle' | 'swipe' | 'dismiss' | 'pan'; x: number; y: number }>({
    mode: 'idle',
    x: 0,
    y: 0,
  })
  const [smooth, setSmooth] = useState(false)

  // 切图时仅重置缩放与平移，保留横向轨道 smooth 过渡让松手滑入平滑到位（code-v1.4-3 L-1）
  const [prevIndex, setPrevIndex] = useState(index)
  if (prevIndex !== index) {
    setPrevIndex(index)
    setScale(1)
    setPan({ x: 0, y: 0 })
    setDrag({ mode: 'idle', x: 0, y: 0 })
  }

  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const gestureRef = useRef<{
    kind: 'none' | 'single' | 'pinch'
    startX: number
    startY: number
    startTime: number
    moved: boolean
    downOnMedia: boolean
    lock: 'none' | 'swipe' | 'dismiss' | 'pan'
    startPanX: number
    startPanY: number
    pinchStartDist: number
    pinchStartScale: number
    pinchMidX: number
    pinchMidY: number
  }>({
    kind: 'none',
    startX: 0,
    startY: 0,
    startTime: 0,
    moved: false,
    downOnMedia: false,
    lock: 'none',
    startPanX: 0,
    startPanY: 0,
    pinchStartDist: 1,
    pinchStartScale: 1,
    pinchMidX: 0,
    pinchMidY: 0,
  })
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)

  const scaleRef = useRef(scale)
  const panRef = useRef(pan)
  useLayoutEffect(() => {
    scaleRef.current = scale
    panRef.current = pan
  })

  // 键盘切图与缩放
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        onIndexChange(index + 1)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onIndexChange(index - 1)
      } else if (event.key === 'Home') {
        event.preventDefault()
        onIndexChange(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        onIndexChange(count - 1)
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        setSmooth(true)
        setScale((s) => {
          const next = clamp(Number((s + 0.5).toFixed(2)), MIN_SCALE, MAX_SCALE)
          onAnnounce(`已放大至 ${next} 倍`)
          return next
        })
      } else if (event.key === '-') {
        event.preventDefault()
        setSmooth(true)
        setScale((s) => {
          const next = clamp(Number((s - 0.5).toFixed(2)), MIN_SCALE, MAX_SCALE)
          if (next <= 1) setPan({ x: 0, y: 0 })
          onAnnounce(next <= 1 ? '已还原大小' : `已缩放至 ${next} 倍`)
          return next
        })
      } else if (event.key === '0') {
        event.preventDefault()
        setSmooth(true)
        setScale(1)
        setPan({ x: 0, y: 0 })
        onAnnounce('已还原大小')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, count, onIndexChange, onAnnounce])

  const applyBackdropOpacity = useCallback(
    (opacity: number, animate: boolean) => {
      const bg = backdropRef.current
      if (!bg) return
      bg.style.transition = animate ? 'opacity 200ms var(--ease-soft)' : 'none'
      bg.style.opacity = String(opacity)
    },
    [backdropRef],
  )

  const toggleZoomAt = useCallback(
    (clientX: number, clientY: number) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const vw = rect?.width || window.innerWidth
      const vh = rect?.height || window.innerHeight
      setSmooth(true)
      if (scaleRef.current > 1.05) {
        setScale(1)
        setPan({ x: 0, y: 0 })
        onAnnounce('已还原大小')
      } else {
        const cxOffset = clientX - (rect ? rect.left + vw / 2 : vw / 2)
        const cyOffset = clientY - (rect ? rect.top + vh / 2 : vh / 2)
        const nextPan = clampPan(-cxOffset * (DOUBLE_TAP_SCALE - 1), -cyOffset * (DOUBLE_TAP_SCALE - 1), DOUBLE_TAP_SCALE, vw, vh)
        setScale(DOUBLE_TAP_SCALE)
        setPan(nextPan)
        onAnnounce(`已放大至 ${DOUBLE_TAP_SCALE} 倍`)
      }
    },
    [onAnnounce],
  )

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return
    const target = event.target as HTMLElement
    if (target.closest('button')) return
    // setPointerCapture 会把后续 pointerup 的 target 重定向到容器本身，必须在捕获前记下是否落在媒体内容上
    const downOnMedia = Boolean(target.closest('[data-media-content="true"]'))
    event.currentTarget.setPointerCapture(event.pointerId)
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    setSmooth(false)

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values())
      const dist = Math.hypot(p2!.x - p1!.x, p2!.y - p1!.y)
      gestureRef.current = {
        kind: 'pinch',
        startX: (p1!.x + p2!.x) / 2,
        startY: (p1!.y + p2!.y) / 2,
        startTime: performance.now(),
        moved: true,
        downOnMedia: true,
        lock: 'none',
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
        pinchStartDist: Math.max(10, dist),
        pinchStartScale: scaleRef.current,
        pinchMidX: (p1!.x + p2!.x) / 2,
        pinchMidY: (p1!.y + p2!.y) / 2,
      }
      setDrag({ mode: 'idle', x: 0, y: 0 })
      applyBackdropOpacity(1, false)
      return
    }

    if (pointersRef.current.size === 1) {
      gestureRef.current = {
        kind: 'single',
        startX: event.clientX,
        startY: event.clientY,
        startTime: performance.now(),
        moved: false,
        downOnMedia,
        lock: 'none',
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
        pinchStartDist: 1,
        pinchStartScale: scaleRef.current,
        pinchMidX: 0,
        pinchMidY: 0,
      }
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const g = gestureRef.current
    const rect = stageRef.current?.getBoundingClientRect()
    const vw = rect?.width || window.innerWidth
    const vh = rect?.height || window.innerHeight

    if (g.kind === 'pinch' && pointersRef.current.size >= 2) {
      const [p1, p2] = Array.from(pointersRef.current.values())
      const dist = Math.hypot(p2!.x - p1!.x, p2!.y - p1!.y)
      const midX = (p1!.x + p2!.x) / 2
      const midY = (p1!.y + p2!.y) / 2
      const nextScale = clamp(g.pinchStartScale * (dist / g.pinchStartDist), 0.85, MAX_SCALE + 0.5)
      const clampedScale = Math.max(1, nextScale)
      const nextPan = clampPan(g.startPanX + (midX - g.pinchMidX), g.startPanY + (midY - g.pinchMidY), clampedScale, vw, vh)
      setScale(nextScale)
      setPan(nextPan)
      return
    }

    if (g.kind !== 'single') return
    const dx = event.clientX - g.startX
    const dy = event.clientY - g.startY
    if (!g.moved && Math.hypot(dx, dy) >= SWIPE_LOCK_PX) {
      g.moved = true
      if (scaleRef.current > 1.05) {
        g.lock = 'pan'
      } else if (Math.abs(dx) > Math.abs(dy) && count > 1) {
        g.lock = 'swipe'
      } else if (dy > 0 && Math.abs(dy) >= Math.abs(dx)) {
        g.lock = 'dismiss'
      }
    }
    if (!g.moved) return

    if (g.lock === 'pan') {
      const nextPan = clampPan(g.startPanX + dx, g.startPanY + dy, scaleRef.current, vw, vh)
      setPan(nextPan)
    } else if (g.lock === 'swipe') {
      const atEdge = (index === 0 && dx > 0) || (index === count - 1 && dx < 0)
      setDrag({ mode: 'swipe', x: atEdge ? dx * 0.3 : dx, y: 0 })
    } else if (g.lock === 'dismiss') {
      const y = Math.max(0, dy)
      setDrag({ mode: 'dismiss', x: dx * 0.25, y })
      applyBackdropOpacity(clamp(1 - y / 360, 0.15, 1), false)
    }
  }

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!pointersRef.current.has(event.pointerId)) return
    pointersRef.current.delete(event.pointerId)
    const g = gestureRef.current

    if (g.kind === 'pinch') {
      if (pointersRef.current.size === 0) {
        g.kind = 'none'
        const rect = stageRef.current?.getBoundingClientRect()
        const vw = rect?.width || window.innerWidth
        const vh = rect?.height || window.innerHeight
        const settled = clamp(scaleRef.current, MIN_SCALE, MAX_SCALE)
        setSmooth(true)
        setScale(settled)
        setPan(settled <= 1.05 ? { x: 0, y: 0 } : clampPan(panRef.current.x, panRef.current.y, settled, vw, vh))
        if (settled <= 1.05) setScale(1)
      }
      return
    }

    if (g.kind !== 'single') return
    g.kind = 'none'
    const elapsed = Math.max(1, performance.now() - g.startTime)
    const dx = event.clientX - g.startX
    const dy = event.clientY - g.startY
    const vw = stageRef.current?.clientWidth || window.innerWidth

    if (cancelled) {
      setSmooth(true)
      setDrag({ mode: 'idle', x: 0, y: 0 })
      applyBackdropOpacity(1, true)
      return
    }

    if (g.lock === 'swipe') {
      const threshold = Math.min(80, vw * 0.2)
      const velocity = Math.abs(dx) / elapsed
      setSmooth(true)
      setDrag({ mode: 'idle', x: 0, y: 0 })
      if ((dx < -threshold || (dx < -24 && velocity > SWIPE_VELOCITY)) && index < count - 1) {
        onIndexChange(index + 1)
      } else if ((dx > threshold || (dx > 24 && velocity > SWIPE_VELOCITY)) && index > 0) {
        onIndexChange(index - 1)
      }
      return
    }

    if (g.lock === 'dismiss') {
      const velocity = dy / elapsed
      if (dy >= DISMISS_DISTANCE_PX || (dy >= 40 && velocity >= DISMISS_VELOCITY)) {
        onRequestClose()
      } else {
        setSmooth(true)
        setDrag({ mode: 'idle', x: 0, y: 0 })
        applyBackdropOpacity(1, true)
      }
      return
    }

    if (!g.moved) {
      if (!g.downOnMedia) {
        // 点遮罩（图片外黑色空白区）关闭
        lastTapRef.current = null
        onRequestClose()
        return
      }
      // 双击 / 双点图片缩放
      const now = performance.now()
      const prev = lastTapRef.current
      if (prev && now - prev.time <= DOUBLE_TAP_MS && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= DOUBLE_TAP_DIST_PX) {
        lastTapRef.current = null
        toggleZoomAt(event.clientX, event.clientY)
      } else {
        lastTapRef.current = { time: now, x: event.clientX, y: event.clientY }
      }
    }
  }

  const dismissScale = drag.mode === 'dismiss' ? clamp(1 - drag.y / 1400, 0.82, 1) : 1
  const currentTransform =
    drag.mode === 'dismiss'
      ? `translate3d(${drag.x.toFixed(1)}px, ${drag.y.toFixed(1)}px, 0) scale(${dismissScale.toFixed(3)})`
      : `translate3d(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`

  return (
    <div
      ref={stageRef}
      data-testid="media-viewer-stage"
      data-index={index}
      data-zoom={scale.toFixed(2)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endPointer(e, false)}
      onPointerCancel={(e) => endPointer(e, true)}
      className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden"
    >
      {/* 横向滑动轨道（缩放为 1 时支持跟手左右切图） */}
      <div
        className={cx('flex size-full items-center', smooth && 'transition-transform duration-200 ease-soft')}
        style={{
          transform: `translate3d(calc(${-index * 100}% + ${drag.mode === 'swipe' ? drag.x : 0}px), 0, 0)`,
        }}
      >
        {images.map((image, i) => {
          const active = i === index
          const nearby = Math.abs(i - index) <= 1
          return (
            <div
              key={`${image.ref}-${i}`}
              className={cx(
                'flex size-full shrink-0 items-center justify-center px-2 md:px-14',
                count > 1 ? 'pt-1 pb-9 md:pt-2 md:pb-10' : 'py-2 md:py-4',
              )}
            >
              {nearby ? (
                <div
                  className={cx(
                    'flex max-h-full max-w-full items-center justify-center will-change-transform',
                    active && smooth && 'transition-transform duration-200 ease-soft',
                  )}
                  style={active ? { transform: currentTransform } : undefined}
                >
                  <ViewerImage image={image} alt={`第 ${i + 1} / ${count} 张图片`} />
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      {/* 电脑端左右切换按钮 */}
      {count > 1 ? (
        <>
          <button
            type="button"
            data-testid="media-viewer-prev"
            aria-label="上一张"
            disabled={index === 0}
            onClick={() => {
              setSmooth(true)
              onIndexChange(index - 1)
            }}
            className={cx(
              'focus-ring absolute top-1/2 left-4 hidden size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 transition-[opacity,transform,background-color] duration-micro ease-soft hover:bg-white/20 focus-visible:ring-offset-black active:scale-[0.97] [@media(hover:hover)]:flex',
              index === 0 && 'pointer-events-none opacity-0!',
            )}
          >
            <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
          </button>
          <button
            type="button"
            data-testid="media-viewer-next"
            aria-label="下一张"
            disabled={index === count - 1}
            onClick={() => {
              setSmooth(true)
              onIndexChange(index + 1)
            }}
            className={cx(
              'focus-ring absolute top-1/2 right-4 hidden size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 transition-[opacity,transform,background-color] duration-micro ease-soft hover:bg-white/20 focus-visible:ring-offset-black active:scale-[0.97] [@media(hover:hover)]:flex',
              index === count - 1 && 'pointer-events-none opacity-0!',
            )}
          >
            <ChevronRight size={20} strokeWidth={1.5} aria-hidden />
          </button>
        </>
      ) : null}

      {/* 底部指示点 */}
      {count > 1 && count <= 9 ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-[max(16px,env(safe-area-inset-bottom))] flex justify-center gap-1.5"
        >
          {images.map((img, i) => (
            <span
              key={`${img.ref}-${i}`}
              className={cx(
                'size-1.5 rounded-full transition-colors duration-micro',
                i === index ? 'bg-white' : 'bg-white/40',
              )}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ViewerImage({ image, alt }: { image: PostImage; alt: string }) {
  // 全屏查看原图（不传 thumb）
  const { src, missing } = usePostImageSrc(image.ref)
  const [failed, setFailed] = useState<string | null>(null)
  if (missing || (src !== null && failed === src)) {
    return (
      <div
        data-media-content="true"
        className="flex flex-col items-center gap-2 rounded-card bg-white/10 px-6 py-8 text-white/80"
      >
        <ImageOff size={24} strokeWidth={1.5} aria-hidden />
        <span className="text-sm">图片不见了</span>
      </div>
    )
  }
  if (!src) return null
  return (
    <img
      src={src}
      alt={alt}
      width={image.width}
      height={image.height}
      draggable={false}
      data-media-content="true"
      data-testid="media-viewer-image"
      onError={() => setFailed(src)}
      className="block max-h-[calc(100dvh-132px)] max-w-[calc(100vw-16px)] object-contain select-none md:max-w-[calc(100vw-112px)]"
    />
  )
}

/* ---------- 视频全屏舞台（原生控件 + 记住静音偏好 + 下滑/遮罩关闭） ---------- */

function VideoStage({
  video,
  label,
  initialTime,
  onSyncVideo,
  onRequestClose,
  backdropRef,
}: {
  video: PostVideo
  label: string
  initialTime?: number
  onSyncVideo?: (state: { currentTime: number; muted: boolean }) => void
  onRequestClose: () => void
  backdropRef: React.RefObject<HTMLDivElement | null>
}) {
  const poster = usePostImageSrc(video.posterRef)
  const media = usePostMediaSrc(video.ref, 'video')
  const videoRef = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [dragY, setDragY] = useState(0)
  const [smooth, setSmooth] = useState(false)
  const dragStartRef = useRef<{ y: number; time: number; active: boolean } | null>(null)
  const syncCallbackRef = useRef(onSyncVideo)
  /** 程序化写入 el.muted 时的期望值：volumechange 命中后单次消费，消除 setTimeout(0) 竞态（code-v1.4-3 M-2） */
  const programmaticMutedRef = useRef<boolean | null>(null)
  useLayoutEffect(() => {
    syncCallbackRef.current = onSyncVideo
  })

  const broken = media.missing || (media.src !== null && failed === media.src)

  // 挂载 src、应用记住的静音偏好并尝试自动播放（策略拒绝时自动静音重播，不覆盖用户原偏好）
  useEffect(() => {
    const el = videoRef.current
    if (!el || !media.src) return
    let alive = true
    const pref = getVideoMutedPreference()
    const targetMuted = pref ?? false
    if (el.muted !== targetMuted) {
      programmaticMutedRef.current = targetMuted
      el.muted = targetMuted
    }
    el.src = media.src

    const onLoaded = () => {
      if (initialTime && initialTime > 0 && Number.isFinite(el.duration) && initialTime < el.duration) {
        el.currentTime = initialTime
      }
    }
    el.addEventListener('loadedmetadata', onLoaded, { once: true })

    void el.play().catch((err: unknown) => {
      if (!alive) return
      if (err instanceof DOMException && err.name === 'NotAllowedError' && !el.muted) {
        programmaticMutedRef.current = true
        el.muted = true
        void el.play().catch(() => undefined)
      }
    })

    return () => {
      alive = false
      programmaticMutedRef.current = null
      el.removeEventListener('loadedmetadata', onLoaded)
      syncCallbackRef.current?.({ currentTime: el.currentTime, muted: el.muted })
      el.pause()
      releasePlayback(el)
      el.removeAttribute('src')
      el.load()
    }
  }, [media.src, initialTime])

  const setBackdrop = (opacity: number, animate: boolean) => {
    const bg = backdropRef.current
    if (!bg) return
    bg.style.transition = animate ? 'opacity 200ms var(--ease-soft)' : 'none'
    bg.style.opacity = String(opacity)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return
    // 避开原生视频底部控制条（约 64px），不与进度条拖动抢手势
    const vid = videoRef.current
    if (vid) {
      const r = vid.getBoundingClientRect()
      if (event.clientY >= r.bottom - 64 && event.clientY <= r.bottom && event.clientX >= r.left && event.clientX <= r.right) {
        return
      }
    }
    setSmooth(false)
    dragStartRef.current = { y: event.clientY, time: performance.now(), active: false }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    const dy = event.clientY - start.y
    if (!start.active && dy > SWIPE_LOCK_PX) {
      start.active = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (!start.active) return
    const clamped = Math.max(0, dy)
    setDragY(clamped)
    setBackdrop(clamp(1 - clamped / 360, 0.15, 1), false)
  }

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const start = dragStartRef.current
    dragStartRef.current = null
    if (!start) return
    if (!start.active) {
      if (!cancelled && !(event.target as HTMLElement).closest('video, button')) {
        onRequestClose()
      }
      return
    }
    const dy = event.clientY - start.y
    const velocity = dy / Math.max(1, performance.now() - start.time)
    if (!cancelled && (dy >= DISMISS_DISTANCE_PX || (dy >= 40 && velocity >= DISMISS_VELOCITY))) {
      onRequestClose()
    } else {
      setSmooth(true)
      setDragY(0)
      setBackdrop(1, true)
    }
  }

  const dismissScale = dragY > 0 ? clamp(1 - dragY / 1400, 0.85, 1) : 1

  return (
    <div
      data-testid="media-viewer-stage"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => onPointerEnd(e, false)}
      onPointerCancel={(e) => onPointerEnd(e, true)}
      className="relative flex min-h-0 flex-1 items-center justify-center p-2 pb-[max(16px,env(safe-area-inset-bottom))] md:p-6"
    >
      <div
        className={cx(
          'flex max-h-full max-w-full items-center justify-center',
          smooth && 'transition-transform duration-200 ease-soft',
        )}
        style={dragY > 0 ? { transform: `translate3d(0, ${dragY.toFixed(1)}px, 0) scale(${dismissScale.toFixed(3)})` } : undefined}
      >
        {broken ? (
          <div className="relative flex flex-col items-center gap-2 rounded-card bg-white/10 px-6 py-8 text-white/80">
            <ImageOff size={24} strokeWidth={1.5} aria-hidden />
            <span role="status" data-testid="media-viewer-video-missing" className="text-sm">
              视频读不出来了
            </span>
          </div>
        ) : (
          <video
            ref={videoRef}
            controls
            playsInline
            preload="metadata"
            poster={poster.src && !poster.missing ? poster.src : undefined}
            aria-label={label}
            data-testid="media-viewer-video"
            onPlay={(event) => {
              const el = event.currentTarget
              claimPlayback(el, () => el.pause())
            }}
            onPause={(event) => releasePlayback(event.currentTarget)}
            onVolumeChange={(event) => {
              const expected = programmaticMutedRef.current
              if (expected !== null) {
                programmaticMutedRef.current = null
                if (event.currentTarget.muted === expected) return
              }
              setVideoMutedPreference(event.currentTarget.muted)
            }}
            onError={() => setFailed(media.src)}
            className="block max-h-[calc(100dvh-112px)] max-w-full rounded-card bg-black object-contain"
          />
        )}
      </div>
    </div>
  )
}
