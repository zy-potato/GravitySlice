import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { motion } from 'motion/react'
import { useReduceMotion } from '@/components/motionPreference'
import { clsx as cx } from 'clsx'
import { POST_ASPECTS, type PostAspect } from '@/data'
import { ASPECT_CSS } from '@/app/plaza/postLayout'
import { ASPECT_RATIO, CROP_DEFAULT, ZOOM_MAX, ZOOM_MIN, clampCrop, cropBoxStyle, type Crop } from '@/app/plaza/crop'

/**
 * 发帖的裁剪框（DATA §21.3，DESIGN §8 发帖抽屉）。
 * - 拖动：图片 1:1 跟手，画框边缘不露底（越界的那个方向停住，往回拖立刻跟上，不留死区）
 * - 双指：以两指中点为中心缩放，中点移动同时平移；滚轮 / 触控板捏合：以指针位置为中心缩放；1–3 倍
 * - 松手带一点惯性（按松手速度投射一小段，再收进边界）；减弱动效下不滑行、复位不过渡
 * - 键盘：方向键移动图片（Shift 大步）、+ / - 缩放、0 复位；键盘操作不加动画
 * 手势过程中只改 DOM（transform），松手后才把结果交给上层，拖动时不触发 React 重渲染。
 */
export function CropEditor({
  src,
  imageWidth,
  imageHeight,
  aspect,
  crop,
  onChange,
  label,
}: {
  src: string
  imageWidth: number
  imageHeight: number
  aspect: PostAspect
  crop: Crop
  onChange: (crop: Crop) => void
  label: string
}) {
  const reduceMotion = useReduceMotion()
  const frameRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const zoomRef = useRef<HTMLSpanElement>(null)
  const live = useRef<Crop>(crop)
  const frameWidth = useRef(0)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const rect = useRef<DOMRect | null>(null)
  const samples = useRef<{ t: number; x: number; y: number }[]>([])
  const pinched = useRef(false)
  const gliding = useRef(false)
  const wheelTimer = useRef<number | undefined>(undefined)
  const frame = useRef<number | undefined>(undefined)
  const [active, setActive] = useState(false)
  const [prevView, setPrevView] = useState({ src, aspect })
  if (prevView.src !== src || prevView.aspect !== aspect) {
    setPrevView({ src, aspect })
    if (active) setActive(false)
  }
  const [loaded, setLoaded] = useState(false)
  const [announce, setAnnounce] = useState('')
  const ratio = ASPECT_RATIO[aspect]

  /** 「居中铺满」时图片在画框里的像素大小 */
  const base = useCallback(() => {
    const w = frameWidth.current
    const h = w / ratio
    const s = Math.max(w / imageWidth, h / imageHeight)
    return { w, h, bw: imageWidth * s, bh: imageHeight * s }
  }, [ratio, imageWidth, imageHeight])

  const paint = useCallback(
    (animate = false) => {
      const img = imgRef.current
      if (!img || frameWidth.current === 0) return
      const { w, h, bw, bh } = base()
      const c = live.current
      const tx = w / 2 - c.cx * bw * c.zoom
      const ty = h / 2 - c.cy * bh * c.zoom
      img.style.width = `${bw}px`
      img.style.height = `${bh}px`
      img.style.transition = animate && !reduceMotion ? 'transform 320ms cubic-bezier(0.23, 1, 0.32, 1)' : 'none'
      gliding.current = animate && !reduceMotion
      img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${c.zoom})`
      if (zoomRef.current) zoomRef.current.textContent = `${c.zoom.toFixed(1)}×`
    },
    [base, reduceMotion],
  )

  const schedulePaint = useCallback(() => {
    if (frame.current !== undefined) return
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined
      paint()
    })
  }, [paint])

  const clampLive = useCallback(
    (next: Crop) => {
      live.current = clampCrop(next, imageWidth, imageHeight, aspect)
    },
    [imageWidth, imageHeight, aspect],
  )

  // 上层给的值变了（换图、换比例、复位）且不在手势中：以它为准重画
  // 同一张图、同一比例下从外面改值只有「复位」一种：给 320ms 过渡，看得出回到了哪；换图、换比例直接到位
  const shown = useRef({ src, aspect })
  useLayoutEffect(() => {
    const same = shown.current.src === src && shown.current.aspect === aspect
    shown.current = { src, aspect }
    if (!same && wheelTimer.current !== undefined) {
      window.clearTimeout(wheelTimer.current)
      wheelTimer.current = undefined
    }
    // 自己刚交上去的那一份（同一个对象）不重画：惯性滑行的过渡还在走
    if (pointers.current.size > 0 || crop === live.current) return
    live.current = clampCrop(crop, imageWidth, imageHeight, aspect)
    paint(same)
  }, [crop, src, imageWidth, imageHeight, aspect, paint])

  // 画框尺寸跟着抽屉宽度、比例变化
  useLayoutEffect(() => {
    const el = frameRef.current
    if (!el) return
    frameWidth.current = el.clientWidth
    paint()
    const observer = new ResizeObserver(() => {
      frameWidth.current = el.clientWidth
      paint()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [paint])

  // 滚轮缩放是停手 400ms 后才提交的：计时器与卸载清理都要拿到最新的 onChange
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  })

  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
      // 滚轮缩放后 400ms 内就点了「完成」/「返回」：先把最后一次缩放交上去，不丢
      if (wheelTimer.current !== undefined) {
        window.clearTimeout(wheelTimer.current)
        wheelTimer.current = undefined
        onChangeRef.current(live.current)
      }
    },
    [],
  )

  function panBy(dx: number, dy: number) {
    const { bw, bh } = base()
    const c = live.current
    clampLive({ zoom: c.zoom, cx: c.cx - dx / (bw * c.zoom), cy: c.cy - dy / (bh * c.zoom) })
  }

  /** 以画框里的 (px, py) 为中心缩放到 zoom，并把那一点挪到 (toX, toY)（双指中点移动时用） */
  function zoomAt(px: number, py: number, zoom: number, toX = px, toY = py) {
    const { w, h, bw, bh } = base()
    const c = live.current
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom))
    const u = (px - (w / 2 - c.cx * bw * c.zoom)) / (bw * c.zoom)
    const v = (py - (h / 2 - c.cy * bh * c.zoom)) / (bh * c.zoom)
    clampLive({ zoom: next, cx: (w / 2 - toX) / (bw * next) + u, cy: (h / 2 - toY) / (bh * next) + v })
  }

  /** 惯性滑行中被重新按住：从屏幕上此刻的位置接着走，不跳回目标位置 */
  function catchGlide() {
    const img = imgRef.current
    if (!img || !gliding.current) return
    gliding.current = false
    const matrix = new DOMMatrixReadOnly(getComputedStyle(img).transform)
    const { w, h, bw, bh } = base()
    const zoom = matrix.a || live.current.zoom
    clampLive({ zoom, cx: (w / 2 - matrix.e) / (bw * zoom), cy: (h / 2 - matrix.f) / (bh * zoom) })
    paint()
  }

  function local(event: { clientX: number; clientY: number }) {
    const r = rect.current ?? frameRef.current!.getBoundingClientRect()
    return { x: event.clientX - r.left, y: event.clientY - r.top }
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    // 只认前两根手指；第三根不打断正在进行的手势
    if (pointers.current.size >= 2) return
    event.currentTarget.setPointerCapture(event.pointerId)
    rect.current = event.currentTarget.getBoundingClientRect()
    catchGlide()
    pointers.current.set(event.pointerId, local(event))
    samples.current = []
    if (pointers.current.size === 2) pinched.current = true
    setActive(true)
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(event.pointerId)
    if (!prev) return
    const next = local(event)
    if (pointers.current.size === 1) {
      panBy(next.x - prev.x, next.y - prev.y)
      const now = event.timeStamp
      samples.current.push({ t: now, x: next.x, y: next.y })
      while (samples.current.length > 2 && now - samples.current[0]!.t > 100) samples.current.shift()
    } else {
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
      if (other) {
        const before = Math.hypot(prev.x - other.x, prev.y - other.y)
        const after = Math.hypot(next.x - other.x, next.y - other.y)
        if (before > 0) {
          zoomAt(
            (prev.x + other.x) / 2,
            (prev.y + other.y) / 2,
            live.current.zoom * (after / before),
            (next.x + other.x) / 2,
            (next.y + other.y) / 2,
          )
        }
      }
    }
    pointers.current.set(event.pointerId, next)
    schedulePaint()
  }

  /** 手指抬起：最后一根离开时提交结果；单指拖动松手够快就带一点惯性（velocity 单位 px/ms） */
  function finish(event: PointerEvent<HTMLDivElement>, velocity?: { vx: number; vy: number }) {
    if (!pointers.current.delete(event.pointerId)) return
    samples.current = []
    if (pointers.current.size > 0) return
    if (frame.current !== undefined) {
      cancelAnimationFrame(frame.current)
      frame.current = undefined
    }
    // 投射距离按减速率 0.99：v·0.99/(1−0.99)，1000px/s 的一甩滑出约 100px，再收进边界；过渡曲线起步斜率与松手速度相近，没有接缝
    const glide = !!velocity && !pinched.current && !reduceMotion && Math.hypot(velocity.vx, velocity.vy) > 0.3
    if (glide) panBy(velocity.vx * 99, velocity.vy * 99)
    paint(glide)
    pinched.current = false
    rect.current = null
    setActive(false)
    onChange(live.current)
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    // 速度只看最后 100ms 的轨迹，且松手前 80ms 内还在动
    const trail = samples.current
    const first = trail[0]
    const last = trail[trail.length - 1]
    if (first && last && last.t > first.t && event.timeStamp - last.t < 80) {
      const dt = last.t - first.t
      finish(event, { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt })
    } else {
      finish(event)
    }
  }

  // 滚轮 / 触控板捏合：要能 preventDefault，只能自己挂非被动监听
  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    function onWheel(event: WheelEvent) {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el!.clientHeight : 1
      const dy = event.deltaY * unit
      // 没放大时滚轮先让给抽屉内容：往下滚一律放行；往上滚在内容区没到顶时也放行（滚到顶再往上才放大）。捏合（ctrlKey）不受影响
      const atMin = live.current.zoom <= ZOOM_MIN + 1e-3
      const scroller = el!.closest<HTMLElement>('[data-scroll-root]')
      if (!event.ctrlKey && atMin && (dy > 0 || (scroller !== null && scroller.scrollTop > 0))) return
      event.preventDefault()
      catchGlide()
      rect.current = el!.getBoundingClientRect()
      const p = local(event)
      rect.current = null
      zoomAt(p.x, p.y, live.current.zoom * Math.exp(-dy * (event.ctrlKey ? 0.01 : 0.002)))
      schedulePaint()
      setActive(true)
      window.clearTimeout(wheelTimer.current)
      wheelTimer.current = window.setTimeout(() => {
        wheelTimer.current = undefined
        setActive(false)
        onChangeRef.current(live.current)
      }, 400)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 40 : 10
    const { w, h } = base()
    let zoomed = false
    catchGlide()
    switch (event.key) {
      case 'ArrowLeft':
        panBy(-step, 0)
        break
      case 'ArrowRight':
        panBy(step, 0)
        break
      case 'ArrowUp':
        panBy(0, -step)
        break
      case 'ArrowDown':
        panBy(0, step)
        break
      case '+':
      case '=':
        zoomAt(w / 2, h / 2, live.current.zoom * 1.1)
        zoomed = true
        break
      case '-':
      case '_':
        zoomAt(w / 2, h / 2, live.current.zoom / 1.1)
        zoomed = true
        break
      case '0':
        live.current = clampCrop(CROP_DEFAULT, imageWidth, imageHeight, aspect)
        setAnnounce('已复位')
        break
      default:
        return
    }
    event.preventDefault()
    paint()
    if (zoomed) setAnnounce(`${live.current.zoom.toFixed(1)} 倍`)
    onChange(live.current)
  }

  return (
    <div
      ref={frameRef}
      role="group"
      aria-roledescription="裁剪框"
      aria-label={`${label}。拖动或方向键移动图片，双指、滚轮或加减键缩放，0 键复位`}
      tabIndex={0}
      data-testid="composer-crop"
      data-aspect={aspect}
      // vaul 抽屉：在这里拖动不拖抽屉
      data-vaul-no-drag=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(event) => finish(event)}
      onLostPointerCapture={(event) => finish(event)}
      onKeyDown={onKeyDown}
      className={cx(
        'focus-ring relative mx-auto touch-none overflow-hidden rounded-card bg-subtle outline-none select-none',
        active ? 'cursor-grabbing' : 'cursor-grab',
      )}
      style={{
        aspectRatio: ASPECT_CSS[aspect],
        // 画框高不超过 min(44dvh, 400px)：框下的比例、复位、挪动按钮不用滚动就看得到；限宽而不是留边
        width: `min(100%, calc(min(44dvh, 400px) * ${ratio}))`,
      }}
    >
      <img
        ref={imgRef}
        src={src}
        alt=""
        data-testid="composer-preview"
        draggable={false}
        onLoad={() => setLoaded(true)}
        onTransitionEnd={(event) => {
          if (event.propertyName === 'transform') gliding.current = false
        }}
        className={cx(
          'pointer-events-none absolute top-0 left-0 max-w-none origin-top-left transition-opacity duration-enter ease-soft',
          loaded ? 'opacity-100' : 'opacity-0',
        )}
      />
      {/* 三分线：手指按下时淡入，帮助构图；松手淡出 */}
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
      <span
        aria-hidden
        className={cx(
          'pointer-events-none absolute bottom-2 left-2 inline-flex h-5 items-center rounded-full bg-black/55 px-2 text-xs leading-none text-white tnum transition-opacity duration-micro ease-soft',
          active ? 'opacity-100' : 'opacity-0',
        )}
      >
        <span ref={zoomRef}>1.0×</span>
      </span>
      <span role="status" className="sr-only">
        {announce}
      </span>
    </div>
  )
}

/** 按裁剪结果显示一张图（缩略图用）：纯 CSS 百分比定位，容器多大都对；容器要 relative + overflow-hidden */
export function CroppedImage({
  src,
  imageWidth,
  imageHeight,
  aspect,
  crop,
}: {
  src: string
  imageWidth: number
  imageHeight: number
  aspect: PostAspect
  crop: Crop
}) {
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      className="absolute max-w-none select-none"
      style={cropBoxStyle(crop, imageWidth, imageHeight, aspect)}
    />
  )
}

/** 比例小图形：按比例画的描边小框，让「3:4」不只是一串数字 */
function AspectGlyph({ aspect }: { aspect: PostAspect }) {
  const size = { '3:4': 'h-3 w-[9px]', '1:1': 'size-[11px]', '4:3': 'h-[9px] w-3' }[aspect]
  return <span aria-hidden className={cx('inline-block shrink-0 rounded-[2px] border-[1.5px] border-current', size)} />
}

/**
 * 比例三选一（3:4 / 1:1 / 4:3，作用于整篇）：与「最新 / 最热」同外观的分段控件，radiogroup + 方向键，中性色。
 */
export function AspectSwitch({
  value,
  onChange,
  className,
  label = '图片比例，整篇帖子统一',
}: {
  value: PostAspect
  onChange: (aspect: PostAspect) => void
  className?: string
  label?: string
}) {
  const reduceMotion = useReduceMotion()
  const refs = useRef(new Map<PostAspect, HTMLButtonElement>())
  const index = Math.max(0, POST_ASPECTS.indexOf(value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(index + 1, POST_ASPECTS.length - 1)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    const target = POST_ASPECTS[next]
    if (!target) return
    event.preventDefault()
    if (target !== value) onChange(target)
    refs.current.get(target)?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid="composer-aspect"
      onKeyDown={handleKeyDown}
      className={cx('relative flex h-11 w-44 shrink-0 rounded-card bg-subtle px-0.5', className)}
    >
      <motion.span
        aria-hidden
        initial={false}
        animate={{ x: `${index * 100}%` }}
        transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0 }}
        style={{ width: `calc((100% - 4px) / ${POST_ASPECTS.length})` }}
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface"
      />
      {POST_ASPECTS.map((aspect) => {
        const active = aspect === value
        return (
          <button
            key={aspect}
            ref={(node) => {
              if (node) refs.current.set(aspect, node)
              else refs.current.delete(aspect)
            }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${aspect.replace(':', ' 比 ')}`}
            data-aspect={aspect}
            tabIndex={active ? 0 : -1}
            onClick={() => {
              if (!active) onChange(aspect)
            }}
            className={cx(
              'focus-ring relative flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] text-sm tnum transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary',
            )}
          >
            <AspectGlyph aspect={aspect} />
            <span className="relative">{aspect}</span>
          </button>
        )
      })}
    </div>
  )
}
