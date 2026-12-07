import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ImageOff, LoaderCircle, Maximize2, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { useReduceMotion } from '@/components/motionPreference'
import { clsx as cx } from 'clsx'
import type { PostAspect, PostVideo } from '@/data'
import { MediaViewer } from '@/app/lazySheets'
import { usePostImageSrc, usePostMediaSrc } from '@/app/plaza/localMedia'
import { openMediaViewer, snapshotOriginRect } from '@/components/mediaViewerBus'
import { MediaBadge } from '@/app/plaza/PostCard'
import { claimPlayback, releasePlayback } from '@/app/plaza/playback'
import {
  ASPECT_CSS,
  carouselWidth,
  focalPosition,
  formatDuration,
  formatElapsed,
  spokenProgress,
} from '@/app/plaza/postLayout'

/** 播放中无操作多久收起控件 */
const IDLE_MS = 2500
/** `waiting` 超过多久才显示加载指示（短暂缓冲不闪） */
const BUFFERING_DELAY_MS = 300
/** 方向键快退快进 */
const SEEK_STEP_S = 5
/** 「这段视频没有声音」点了之后停留多久 */
const NO_AUDIO_NOTE_MS = 2000
/** 拖到或跳到结尾时留的余量 */
const END_GUARD_S = 0.1

type AudioPresence = 'unknown' | 'yes' | 'no'

type MediaWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

/** 各浏览器的「有没有音轨」（尽力而为，DATA §24.2） */
type MediaWithAudioHints = HTMLVideoElement & {
  audioTracks?: { length: number }
  mozHasAudio?: boolean
  webkitAudioDecodedByteCount?: number
}

function detectAudio(el: HTMLVideoElement): AudioPresence {
  const media = el as MediaWithAudioHints
  if (media.audioTracks) return media.audioTracks.length > 0 ? 'yes' : 'no'
  if (typeof media.mozHasAudio === 'boolean') return media.mozHasAudio ? 'yes' : 'no'
  if (typeof media.webkitAudioDecodedByteCount === 'number') {
    if (media.webkitAudioDecodedByteCount > 0) return 'yes'
    // 真播过一秒还没解出音频字节，才算没有音轨（刚开始播时还是 0）
    let played = 0
    for (let i = 0; i < el.played.length; i += 1) played += el.played.end(i) - el.played.start(i)
    if (played >= 1) return 'no'
  }
  return 'unknown'
}

/**
 * 详情页的视频播放器（DATA §24.2，DESIGN §8 `PostDetailPage`·视频）。
 *
 * 画面：展示框按帖子比例（宽度规则同轮播），尺寸始终不变。播放前上层是封面帧（cover + 焦点，与卡片一致）；
 * 第一次真正出画面时封面帧立即撤掉，完整显示（contain）的视频在纯黑底上 200ms 淡入（不交叉淡化，两张画面取景不同会重影），
 * 之后暂停、拖进度都保持完整显示。
 * 自动播放：展示框一半以上在视口里静音播放；不足一半、切到后台暂停；循环。用户手动暂停后不再自动续播；
 * 被「同时只播一个」让出的，要先离开再回到视口才会再自动播。减弱动效或浏览器拒绝自动播放时，留在封面帧加播放键。
 * 控件自制（不用原生 controls）：出画面之后才出现（之前留着时长角标）；点画面播放暂停，播放中 2.5 秒无操作收起只剩底部细进度条。进度在 rAF 里直接改样式，
 * 播放期间不因 timeupdate 重渲染。
 * src 由 effect 挂上、清理时卸掉并 load()（释放解码器，见 DATA §23.3）。本机视频的对象地址由 usePostMediaSrc 管。
 */
export function PostVideoPlayer({
  video,
  aspect,
  label,
  postId,
}: {
  video: PostVideo
  aspect: PostAspect
  label: string
  postId?: string
}) {
  const poster = usePostImageSrc(video.posterRef)
  const media = usePostMediaSrc(video.ref, 'video')
  const [failed, setFailed] = useState<string | null>(null)
  const broken = media.missing || (media.src !== null && failed === media.src)
  const objectPosition = focalPosition(video.focalX, video.focalY)
  const posterImage =
    poster.src && !poster.missing ? (
      <img
        data-testid="post-video-poster"
        src={poster.src}
        alt=""
        width={video.width}
        height={video.height}
        draggable={false}
        className="block size-full object-cover select-none"
        style={{ objectPosition }}
      />
    ) : null

  return (
    <section
      aria-label={label}
      data-testid="post-video"
      data-aspect={aspect}
      className="relative mx-auto"
      style={{ width: carouselWidth(aspect) }}
    >
      {broken ? (
        <div className="relative overflow-hidden bg-subtle md:rounded-card" style={{ aspectRatio: ASPECT_CSS[aspect] }}>
          {posterImage ?? (
            <span className="flex size-full items-center justify-center text-text-secondary">
              <ImageOff size={20} strokeWidth={1.5} aria-hidden />
            </span>
          )}
          <MediaBadge className="absolute bottom-3 left-3">
            <span role="status" data-testid="post-video-missing">
              视频读不出来了
            </span>
          </MediaBadge>
        </div>
      ) : (
        <Player
          src={media.src}
          video={video}
          aspect={aspect}
          label={label}
          postId={postId}
          poster={posterImage}
          onError={() => setFailed(media.src)}
        />
      )}
    </section>
  )
}

function Player({
  src,
  video,
  aspect,
  label,
  postId,
  poster,
  onError,
}: {
  src: string | null
  video: PostVideo
  aspect: PostAspect
  label: string
  postId?: string
  poster: ReactNode
  onError: () => void
}) {
  const reduced = useReduceMotion()
  const frameRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const fillRef = useRef<HTMLSpanElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  const miniRef = useRef<HTMLSpanElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const sliderRef = useRef<HTMLDivElement>(null)

  /** 第一次真正出画面之后：完整显示，封面帧不再回来 */
  const [revealed, setRevealed] = useState(false)
  const [playing, setPlaying] = useState(false)
  /** 有过一次播放（自动或手动）：控件条挂上，出画面后才显示 */
  const [started, setStarted] = useState(false)
  const [muted, setMuted] = useState(true)
  const [audio, setAudio] = useState<AudioPresence>('unknown')
  const [chrome, setChrome] = useState(true)
  const [buffering, setBuffering] = useState(false)
  /** 浏览器拒绝了自动播放（如 iOS 低电量模式）：退回封面帧加播放键 */
  const [blocked, setBlocked] = useState(false)
  const [noAudioNote, setNoAudioNote] = useState(false)
  const [scrubbing, setScrubbing] = useState(false)
  /** 用户手动暂停过（界面用）；自动播放判断读 userPausedRef */
  const [userPaused, setUserPaused] = useState(false)

  const visibleRef = useRef(false)
  const userPausedRef = useRef(false)
  /** 被协调器让出：先离开视口再回来才重新自动播 */
  const yieldedRef = useRef(false)
  const blockedRef = useRef(false)
  const reducedRef = useRef(reduced)
  const audioRef = useRef<AudioPresence>('unknown')
  const lastSecondRef = useRef(-1)
  const pointerTypeRef = useRef('mouse')
  const idleTimer = useRef<number | null>(null)
  const bufferTimer = useRef<number | null>(null)
  const noteTimer = useRef<number | null>(null)
  const scrubbingRef = useRef(false)
  const frameCallbackRef = useRef<number | null>(null)

  const durationS = useCallback(() => {
    const el = videoRef.current
    return el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : video.durationMs / 1000
  }, [video.durationMs])

  /** 进度直接写样式与文字，不走 React 状态 */
  const paint = useCallback(() => {
    const el = videoRef.current
    if (!el) return
    const total = durationS()
    const ratio = Math.min(1, Math.max(0, el.currentTime / total))
    const scale = `scaleX(${ratio})`
    if (fillRef.current) fillRef.current.style.transform = scale
    if (miniRef.current) miniRef.current.style.transform = scale
    if (thumbRef.current) thumbRef.current.style.transform = `translateX(${ratio * 100}%)`
    const second = Math.floor(el.currentTime)
    if (second !== lastSecondRef.current) {
      lastSecondRef.current = second
      const ms = el.currentTime * 1000
      if (timeRef.current) timeRef.current.textContent = formatElapsed(ms, video.durationMs)
      if (sliderRef.current) {
        sliderRef.current.setAttribute('aria-valuenow', String(second))
        sliderRef.current.setAttribute('aria-valuetext', spokenProgress(ms, video.durationMs))
      }
    }
  }, [durationS, video.durationMs])

  const clearIdle = () => {
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current)
    idleTimer.current = null
  }

  /** 有操作：亮出控件；播放中 2.5 秒后再收起（键盘焦点还在控件上时不收） */
  const wake = useCallback(() => {
    setChrome(true)
    clearIdle()
    idleTimer.current = window.setTimeout(() => {
      const el = videoRef.current
      const active = document.activeElement
      const focusedControl =
        active instanceof HTMLElement && active !== frameRef.current && frameRef.current?.contains(active) && active.matches(':focus-visible')
      if (el && !el.paused && !scrubbingRef.current && !focusedControl) setChrome(false)
    }, IDLE_MS)
  }, [])

  const attemptPlay = useCallback((byUser: boolean) => {
    const el = videoRef.current
    if (!el || !el.getAttribute('src')) return
    el.play().catch((error: unknown) => {
      // 被拒（自动播放策略、低电量模式）：留在封面帧加播放键，不提示错误；其余（被 pause 打断等）不管
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !byUser) {
        blockedRef.current = true
        setBlocked(true)
      }
    })
  }, [])

  /** 按可见性、后台、用户意图决定播不播 */
  const sync = useCallback(() => {
    const el = videoRef.current
    if (!el) return
    const onScreen = visibleRef.current && document.visibilityState === 'visible'
    if (!onScreen) {
      if (!el.paused) el.pause()
      return
    }
    const auto = !userPausedRef.current && !yieldedRef.current && !reducedRef.current && !blockedRef.current
    if (auto && el.paused) attemptPlay(false)
  }, [attemptPlay])

  useEffect(() => {
    reducedRef.current = reduced
  }, [reduced])

  // src 由 effect 挂上、离开详情时卸掉，让浏览器马上收回解码器
  useEffect(() => {
    const el = videoRef.current
    if (!el || !src) return
    el.src = src
    sync()
    return () => {
      const handle = frameCallbackRef.current
      frameCallbackRef.current = null
      if (handle !== null) (el as MediaWithFrameCallback).cancelVideoFrameCallback?.(handle)
      el.pause()
      releasePlayback(el)
      el.removeAttribute('src')
      el.load()
    }
  }, [src, sync])

  // 一半以上在视口里才播；切到后台暂停
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (!entry) return
        const visible = entry.intersectionRatio >= 0.5
        if (!visible) yieldedRef.current = false
        visibleRef.current = visible
        sync()
      },
      { threshold: [0, 0.5, 1] },
    )
    observer.observe(frame)
    document.addEventListener('visibilitychange', sync)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [sync])

  // 播放中用 rAF 推进度条；暂停时由 timeupdate / seeked 补画
  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function tick() {
      paint()
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, paint])

  useEffect(
    () => () => {
      for (const timer of [idleTimer, bufferTimer, noteTimer]) if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  const togglePlay = () => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) {
      userPausedRef.current = false
      setUserPaused(false)
      yieldedRef.current = false
      attemptPlay(true)
    } else {
      userPausedRef.current = true
      setUserPaused(true)
      el.pause()
    }
    wake()
  }

  const toggleMute = () => {
    const el = videoRef.current
    if (!el) return
    wake()
    if (audio === 'no') {
      setNoAudioNote(true)
      if (noteTimer.current !== null) window.clearTimeout(noteTimer.current)
      noteTimer.current = window.setTimeout(() => setNoAudioNote(false), NO_AUDIO_NOTE_MS)
      return
    }
    el.muted = !el.muted
  }

  const seekTo = (seconds: number) => {
    const el = videoRef.current
    if (!el) return
    // 停在结尾前一点：循环视频跳到正好结尾会被浏览器绕回开头
    el.currentTime = Math.min(Math.max(0, seconds), Math.max(0, durationS() - END_GUARD_S))
    paint()
  }

  const seekFromPointer = (clientX: number) => {
    const track = sliderRef.current
    if (!track) return
    const rect = track.getBoundingClientRect()
    if (!rect.width) return
    seekTo(((clientX - rect.left) / rect.width) * durationS())
  }

  const onSliderPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    scrubbingRef.current = true
    setScrubbing(true)
    wake()
    seekFromPointer(event.clientX)
  }
  const onSliderPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current) seekFromPointer(event.clientX)
  }
  const endScrub = () => {
    if (!scrubbingRef.current) return
    scrubbingRef.current = false
    setScrubbing(false)
    wake()
  }

  const openFullscreen = (triggerEl: HTMLElement | null) => {
    const el = videoRef.current
    const startAt = el && Number.isFinite(el.currentTime) ? el.currentTime : 0
    if (el && !el.paused) el.pause()
    openMediaViewer({
      kind: 'video',
      video,
      label,
      postId,
      initialTime: startAt,
      originRect: snapshotOriginRect(frameRef.current),
      triggerEl,
      onSyncVideo: ({ currentTime: nextTime }) => {
        const current = videoRef.current
        if (!current || !Number.isFinite(nextTime) || nextTime < 0) return
        current.currentTime = Math.min(nextTime, Math.max(0, durationS() - END_GUARD_S))
        paint()
      },
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const el = videoRef.current
    if (!el || event.altKey || event.ctrlKey || event.metaKey) return
    const onButton = event.target instanceof HTMLButtonElement
    const onSlider = event.target === sliderRef.current
    const key = event.key.toLowerCase()
    if ((key === ' ' || key === 'enter') && onButton) return // 按钮自己处理
    let handled = true
    if (key === ' ' || key === 'k') togglePlay()
    else if (key === 'm') toggleMute()
    else if (key === 'f') openFullscreen(frameRef.current)
    else if (key === 'arrowleft' || (onSlider && key === 'arrowdown')) seekTo(el.currentTime - SEEK_STEP_S)
    else if (key === 'arrowright' || (onSlider && key === 'arrowup')) seekTo(el.currentTime + SEEK_STEP_S)
    else if (onSlider && key === 'home') seekTo(0)
    else if (onSlider && key === 'end') seekTo(durationS())
    else handled = false
    if (handled) {
      event.preventDefault()
      wake()
    }
  }

  const onSurfaceClick = () => {
    // 手指点：控件收起时先亮出控件，再点才是播放暂停；鼠标移动时控件本来就亮着
    if (pointerTypeRef.current === 'touch' && !chrome && playing) {
      wake()
      return
    }
    togglePlay()
  }

  const stopBuffering = () => {
    if (bufferTimer.current !== null) window.clearTimeout(bufferTimer.current)
    bufferTimer.current = null
    setBuffering(false)
  }

  /** 出画面：撤封面帧、亮出控件（从这一刻起算 2.5 秒） */
  const reveal = () => {
    const el = videoRef.current as MediaWithFrameCallback | null
    const handle = frameCallbackRef.current
    frameCallbackRef.current = null
    if (el && handle !== null) el.cancelVideoFrameCallback?.(handle)
    setRevealed(true)
    wake()
  }

  const markRevealed = () => {
    const el = videoRef.current as MediaWithFrameCallback | null
    if (!el || revealed) return
    if (typeof el.requestVideoFrameCallback === 'function') {
      if (frameCallbackRef.current !== null) return
      frameCallbackRef.current = el.requestVideoFrameCallback(() => {
        frameCallbackRef.current = null
        reveal()
      })
    } else if (el.currentTime > 0) reveal()
  }

  const checkAudio = () => {
    const el = videoRef.current
    if (!el || audioRef.current !== 'unknown') return
    const found = detectAudio(el)
    if (found !== 'unknown') {
      audioRef.current = found
      setAudio(found)
    }
  }

  const showStart = !playing && !revealed && (blocked || reduced || userPaused)
  const controlsShown = started && revealed && (chrome || !playing)
  const totalLabel = formatDuration(video.durationMs)
  const noAudio = audio === 'no'

  return (
    <div
      ref={frameRef}
      role="group"
      aria-label={label}
      aria-roledescription="视频播放器"
      aria-keyshortcuts="Space K M F ArrowLeft ArrowRight"
      tabIndex={0}
      data-testid="post-video-frame"
      data-mode={revealed ? 'contain' : 'cover'}
      data-playing={playing ? 'true' : 'false'}
      onKeyDown={onKeyDown}
      onFocus={wake}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') wake()
      }}
      onPointerDown={(event) => {
        pointerTypeRef.current = event.pointerType
      }}
      className="group/frame relative overflow-hidden bg-black select-none focus-visible:outline-none md:rounded-card"
      style={{ aspectRatio: ASPECT_CSS[aspect] }}
    >
      <video
        ref={videoRef}
        data-testid="post-video-player"
        aria-hidden
        muted
        loop
        playsInline
        preload="metadata"
        className={cx(
          'absolute inset-0 block size-full bg-black object-contain transition-opacity ease-soft motion-reduce:transition-none',
          revealed ? 'opacity-100 duration-enter' : 'opacity-0',
        )}
        onPlay={(event) => {
          const el = event.currentTarget
          claimPlayback(el, () => {
            yieldedRef.current = true
            el.pause()
          })
          setPlaying(true)
          setStarted(true)
          blockedRef.current = false
          setBlocked(false)
          wake()
        }}
        onPause={(event) => {
          releasePlayback(event.currentTarget)
          setPlaying(false)
          setChrome(true)
          clearIdle()
          stopBuffering()
          paint()
        }}
        onPlaying={() => {
          stopBuffering()
          markRevealed()
        }}
        onWaiting={() => {
          if (bufferTimer.current !== null) return
          bufferTimer.current = window.setTimeout(() => setBuffering(true), BUFFERING_DELAY_MS)
        }}
        onTimeUpdate={() => {
          if (!revealed && !playing) return
          // 没有 requestVideoFrameCallback 或它迟迟不来：走过一小段就算出画面了
          if (!revealed && (videoRef.current?.currentTime ?? 0) > 0.25) reveal()
          checkAudio()
          if (videoRef.current?.paused) paint()
        }}
        onSeeked={paint}
        onLoadedMetadata={() => {
          checkAudio()
          lastSecondRef.current = -1
          paint()
        }}
        onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
        onError={onError}
      />

      {/* 封面帧：第一次出画面时立即撤掉（不淡出，免得和视频重影），不再回来 */}
      <div
        aria-hidden
        data-testid="post-video-cover"
        className={cx('pointer-events-none absolute inset-0 bg-subtle', revealed && 'invisible')}
      >
        {poster}
      </div>

      {/* 点画面：播放或暂停（键盘走整个播放器的按键） */}
      <div aria-hidden className="absolute inset-0 cursor-pointer" onClick={onSurfaceClick} />

      {showStart ? (
        <button
          type="button"
          data-testid="post-video-start"
          aria-label="播放"
          onClick={togglePlay}
          className="focus-ring absolute top-1/2 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition-transform duration-press ease-soft active:scale-[0.97]"
        >
          <Play size={24} strokeWidth={1.5} fill="currentColor" aria-hidden className="translate-x-px" />
        </button>
      ) : null}

      {buffering ? (
        <span
          role="status"
          aria-label="正在加载"
          data-testid="post-video-buffering"
          className="state-in pointer-events-none absolute top-1/2 left-1/2 -mt-6 -ml-6 flex size-12 items-center justify-center rounded-full bg-black/55 text-white"
        >
          <LoaderCircle size={24} strokeWidth={1.5} aria-hidden className="animate-spin" />
        </span>
      ) : null}

      {!revealed ? (
        <>
          <button
            type="button"
            data-testid="post-video-fullscreen"
            aria-label="全屏观看"
            onPointerEnter={() => void MediaViewer.preload()}
            onFocus={() => void MediaViewer.preload()}
            onClick={(event) => openFullscreen(event.currentTarget)}
            className="focus-ring absolute top-3 right-3 flex size-9 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white transition-[transform,background-color] duration-press ease-soft after:absolute after:-inset-1 after:content-[''] hover:bg-black/75 active:scale-[0.97]"
          >
            <Maximize2 size={16} strokeWidth={1.5} aria-hidden />
          </button>
          <MediaBadge className="pointer-events-none absolute right-3 bottom-3 tnum">{totalLabel}</MediaBadge>
        </>
      ) : null}

      {/* 收起后只留一条细进度 */}
      {started && revealed ? (
        <span
          aria-hidden
          data-testid="post-video-mini-progress"
          className={cx(
            'pointer-events-none absolute inset-x-3 bottom-2 h-0.5 overflow-hidden rounded-full bg-black/25 shadow-[0_0_2px_rgba(0,0,0,0.45)] transition-opacity ease-soft',
            controlsShown ? 'opacity-0 duration-exit' : 'opacity-100 duration-enter',
          )}
        >
          <span ref={miniRef} className="block size-full origin-left bg-white" style={{ transform: 'scaleX(0)' }} />
        </span>
      ) : null}

      {started ? (
        <div
          data-testid="post-video-controls"
          data-visible={controlsShown ? 'true' : 'false'}
          inert={!revealed}
          className={cx(
            'pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 via-black/55 via-50% to-transparent pt-12 pb-1 transition-opacity ease-soft',
            controlsShown ? 'opacity-100 duration-enter' : 'opacity-0 duration-exit',
          )}
        >
          {noAudioNote ? (
            <span
              role="status"
              data-testid="post-video-no-audio"
              className="state-in absolute right-3 bottom-13 inline-flex h-8 items-center rounded-full bg-black/70 px-3 text-xs text-white"
            >
              这段视频没有声音
            </span>
          ) : null}
          <div className={cx('flex items-center px-1', controlsShown ? 'pointer-events-auto' : 'pointer-events-none')}>
            <button
              type="button"
              data-testid="post-video-toggle"
              aria-label={playing ? '暂停' : '播放'}
              onClick={togglePlay}
              className="focus-ring flex size-11 shrink-0 items-center justify-center rounded-full text-white transition-transform duration-press ease-soft active:scale-[0.97]"
            >
              {playing ? (
                <Pause size={20} strokeWidth={1.5} fill="currentColor" aria-hidden />
              ) : (
                <Play size={20} strokeWidth={1.5} fill="currentColor" aria-hidden />
              )}
            </button>

            <div
              ref={sliderRef}
              role="slider"
              tabIndex={0}
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={Math.round(video.durationMs / 1000)}
              aria-valuenow={0}
              aria-valuetext={spokenProgress(0, video.durationMs)}
              data-testid="post-video-progress"
              data-scrubbing={scrubbing ? 'true' : 'false'}
              onPointerDown={onSliderPointerDown}
              onPointerMove={onSliderPointerMove}
              onPointerUp={endScrub}
              onPointerCancel={endScrub}
              className="group/progress relative mx-2 h-11 min-w-0 flex-1 cursor-pointer touch-none rounded-full focus-visible:outline-none"
            >
              <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-white/30">
                <span ref={fillRef} className="block size-full origin-left bg-white" style={{ transform: 'scaleX(0)' }} />
              </span>
              <span ref={thumbRef} aria-hidden className="pointer-events-none absolute inset-0">
                <span
                  className={cx(
                    'absolute top-1/2 -mt-1.5 -ml-1.5 size-3 rounded-full bg-white transition-transform duration-micro ease-soft',
                    'group-focus-visible/progress:ring-2 group-focus-visible/progress:ring-focus-ring group-focus-visible/progress:ring-offset-1 group-focus-visible/progress:ring-offset-black/60',
                    scrubbing ? 'scale-125' : 'scale-100',
                  )}
                />
              </span>
            </div>

            <span className="shrink-0 text-xs text-white tnum" data-testid="post-video-time">
              <span ref={timeRef}>0:00</span>
              <span> / {totalLabel}</span>
            </span>

            <button
              type="button"
              data-testid="post-video-mute"
              aria-label={noAudio ? '这段视频没有声音' : muted ? '打开声音' : '静音'}
              aria-disabled={noAudio ? 'true' : undefined}
              title={noAudio ? '这段视频没有声音' : undefined}
              onClick={toggleMute}
              className="focus-ring ml-1 flex size-11 shrink-0 items-center justify-center rounded-full text-white transition-transform duration-press ease-soft active:scale-[0.97]"
            >
              {muted || noAudio ? (
                <VolumeX size={20} strokeWidth={1.5} aria-hidden className={noAudio ? 'opacity-40' : undefined} />
              ) : (
                <Volume2 size={20} strokeWidth={1.5} aria-hidden />
              )}
            </button>

            {revealed ? (
              <button
                type="button"
                data-testid="post-video-fullscreen"
                aria-label="全屏观看"
                onPointerEnter={() => void MediaViewer.preload()}
                onFocus={() => void MediaViewer.preload()}
                onClick={(event) => openFullscreen(event.currentTarget)}
                className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition-transform duration-press ease-soft active:scale-[0.97]"
              >
                <Maximize2 size={18} strokeWidth={1.5} aria-hidden />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 焦点环叠在最上层画内描边：外扩的环在手机上会被视口裁掉，画在背景层又会被视频盖住 */}
      <span
        aria-hidden
        data-testid="post-video-focus"
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 ring-2 ring-focus-ring ring-inset group-focus-visible/frame:opacity-100"
      />
    </div>
  )
}
