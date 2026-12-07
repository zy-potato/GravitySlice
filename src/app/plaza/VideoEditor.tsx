import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { clsx as cx } from 'clsx'
import type { PostAspect } from '@/data'
import { ASPECT_RATIO } from '@/app/plaza/crop'
import { ASPECT_CSS, canPanVideo, focalPosition, formatFrameTime } from '@/app/plaza/postLayout'
import { FOCAL_CENTER, type Focal } from '@/app/plaza/video'

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value))
}

/** 封面帧滑杆一格 0.1 秒 */
const POSTER_STEP_MS = 100

/**
 * 视频的展示框（DATA §23.2）：按帖子比例的框里放视频画面（object-fit: cover），拖动画面改焦点。
 * - 焦点就是 object-position 的百分比：0 = 贴左 / 贴上，1 = 贴右 / 贴下，0.5 居中；卡片和详情用同一组值，框里看到的就是卡片上的样子
 * - 只有被裁掉的那个方向能动（竖拍放进 1:1 只能上下挪）；两边都没裁就不能拖，框下说明会写
 * - 画面 1:1 跟手（拖多少像素，画面挪多少像素），不做缩放和惯性：视频不裁、只选显示哪一块
 * - 键盘：方向键移动（Shift 大步）、0 复位；与图片裁剪框同一套按键
 * 画面停在封面帧那一刻（posterMs），滑杆一动这里跟着跳，选封面时看到的就是这一帧。
 * 手势过程中只改 DOM，松手才把结果交给上层。
 */
export function VideoFrameEditor({
  src,
  videoWidth,
  videoHeight,
  aspect,
  focal,
  posterMs,
  onChange,
  label,
}: {
  src: string
  videoWidth: number
  videoHeight: number
  aspect: PostAspect
  focal: Focal
  posterMs: number
  onChange: (focal: Focal) => void
  label: string
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const live = useRef<Focal>(focal)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [active, setActive] = useState(false)
  const [ready, setReady] = useState(false)
  const [announce, setAnnounce] = useState('')
  const ratio = ASPECT_RATIO[aspect]

  /** 画面铺满框之后，横竖各多出来几个像素（能挪的范围） */
  const overflow = useCallback(() => {
    const { w, h } = size
    if (w === 0 || h === 0) return { ox: 0, oy: 0 }
    const scale = Math.max(w / videoWidth, h / videoHeight)
    return { ox: Math.max(0, videoWidth * scale - w), oy: Math.max(0, videoHeight * scale - h) }
  }, [size, videoWidth, videoHeight])

  const paint = useCallback(() => {
    const video = videoRef.current
    if (video) video.style.objectPosition = focalPosition(live.current.x, live.current.y)
  }, [])

  // 上层的值变了（复位、换视频）且不在拖动中：以它为准
  useLayoutEffect(() => {
    if (drag.current) return
    live.current = focal
    paint()
  }, [focal, paint])

  useLayoutEffect(() => {
    const el = frameRef.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [aspect])

  // 封面帧时刻变了：画面跳过去（元数据到了才能跳）
  useEffect(() => {
    const video = videoRef.current
    if (!video || !ready) return
    const target = posterMs / 1000
    if (Math.abs(video.currentTime - target) > 0.001) video.currentTime = target
  }, [posterMs, ready])

  // src 由这个 effect 挂上、卸载时卸掉，让浏览器马上收回解码器（与离屏视频同一做法；iOS 同时能开的解码器有限）。
  // 不写在 JSX 上：StrictMode 模拟卸载后 React 不会把被删掉的属性补回来
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.src = src
    return () => {
      video.removeAttribute('src')
      video.load()
    }
  }, [src])

  /** 按像素挪画面：往右拖 dx > 0，画面右移，看到更左边，焦点变小 */
  function moveBy(dx: number, dy: number) {
    const { ox, oy } = overflow()
    const c = live.current
    live.current = {
      x: ox > 0 ? clamp01(c.x - dx / ox) : c.x,
      y: oy > 0 ? clamp01(c.y - dy / oy) : c.y,
    }
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (drag.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    setActive(true)
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    moveBy(event.clientX - current.x, event.clientY - current.y)
    drag.current = { id: current.id, x: event.clientX, y: event.clientY }
    paint()
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || drag.current.id !== event.pointerId) return
    drag.current = null
    setActive(false)
    onChange(live.current)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 40 : 10
    switch (event.key) {
      case 'ArrowLeft':
        moveBy(-step, 0)
        break
      case 'ArrowRight':
        moveBy(step, 0)
        break
      case 'ArrowUp':
        moveBy(0, -step)
        break
      case 'ArrowDown':
        moveBy(0, step)
        break
      case '0':
        live.current = FOCAL_CENTER
        setAnnounce('已复位')
        break
      default:
        return
    }
    event.preventDefault()
    paint()
    onChange(live.current)
  }

  const movable = canPanVideo(videoWidth, videoHeight, aspect)

  return (
    <div
      ref={frameRef}
      role="group"
      aria-roledescription="展示框"
      aria-label={`${label}。${movable ? '拖动或方向键调整显示的部分，0 键复位' : '画面正好放下，不用调'}`}
      tabIndex={0}
      data-testid="composer-video-frame"
      data-aspect={aspect}
      data-vaul-no-drag=""
      onPointerDown={movable ? onPointerDown : undefined}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onKeyDown={onKeyDown}
      className={cx(
        'focus-ring relative mx-auto touch-none overflow-hidden rounded-card bg-subtle outline-none select-none',
        movable ? (active ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default',
      )}
      style={{
        aspectRatio: ASPECT_CSS[aspect],
        // 框下的比例、复位、封面滑杆在 375×812 不用滚动就看得到
        width: `min(100%, calc(min(43dvh, 400px) * ${ratio}))`,
      }}
    >
      <video
        ref={videoRef}
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        tabIndex={-1}
        aria-hidden
        data-testid="composer-video-preview"
        onLoadedMetadata={() => setReady(true)}
        className={cx(
          'pointer-events-none block size-full object-cover transition-opacity duration-enter ease-soft',
          ready ? 'opacity-100' : 'opacity-0',
        )}
        style={{ objectPosition: focalPosition(focal.x, focal.y) }}
      />
      {/* 三分线：按住时淡入，帮助构图；松手淡出（与图片裁剪框一致） */}
      <div
        aria-hidden
        className={cx(
          'pointer-events-none absolute inset-0 transition-opacity duration-micro ease-soft',
          active ? 'opacity-100' : 'opacity-0',
        )}
      >
        <span className="absolute inset-y-0 left-1/3 w-px bg-white/45" />
        <span className="absolute inset-y-0 left-2/3 w-px bg-white/45" />
        <span className="absolute inset-x-0 top-1/3 h-px bg-white/45" />
        <span className="absolute inset-x-0 top-2/3 h-px bg-white/45" />
      </div>
      <span role="status" className="sr-only">
        {announce}
      </span>
    </div>
  )
}

/**
 * 封面帧滑杆（DATA §23.2）：原生 range，键盘、读屏、触屏都现成。一格固定 0.1 秒（默认封面帧 0.1 秒正好落在格子上，
 * 大步跳用 PageUp / PageDown），拖动时展示框里的画面跟着跳；松手不用确认，发布时按这一刻取帧。
 * 圆钮、旁边的时间、读屏念的秒数都按同一个落在格子上的值算。
 */
export function PosterSlider({
  value,
  max,
  onChange,
}: {
  value: number
  max: number
  onChange: (ms: number) => void
}) {
  const id = useId()
  // 60 秒以内保持 0.1 秒精细步进；超过 60 秒按 1 秒步进，便于 60 分钟长视频选帧
  const stepMs = max > 60_000 ? 1000 : POSTER_STEP_MS
  // 不到一格的视频默认值按原生 range 取法落到格子，三处显示才一致
  const shown = Math.floor(Math.min(value, max) / stepMs) * stepMs
  const fill = max > 0 ? (shown / max) * 100 : 0
  return (
    <div data-testid="composer-video-poster">
      <div className="flex items-baseline justify-between gap-3 px-1 text-xs text-text-secondary">
        <label htmlFor={id}>封面帧</label>
        <span className="tnum" data-testid="composer-video-poster-time">
          {formatFrameTime(shown)}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={max}
        step={stepMs}
        value={shown}
        disabled={max < stepMs}
        data-vaul-no-drag=""
        data-testid="composer-video-poster-range"
        aria-valuetext={`第 ${(shown / 1000).toFixed(1)} 秒`}
        onChange={(event) => onChange(Number(event.target.value))}
        className="frame-range"
        style={{ '--fill': `${fill}%` } as CSSProperties}
      />
    </div>
  )
}
