import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode, type Ref } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ImagePlus, LoaderCircle, Video, X, type LucideIcon } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DataError,
  POST_ASPECT_DEFAULT,
  POST_IMAGES_MAX,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  closestPostAspect,
  data,
  normalizePostText,
  type PostAspect,
  type PostView,
  type SliceKey,
} from '@/data'
import { newId } from '@/lib/id'
import { CITIES, findCity, placesInCity, type PlaceKind } from '@/lib/places'
import { IMAGE_ACCEPT, ImagePickError, prepareImage, renderCrop, type RenderedImage } from '@/app/plaza/compress'
import { CROP_DEFAULT, isDefaultCrop, sameCrop, type Crop } from '@/app/plaza/crop'
import { AspectSwitch, CropEditor, CroppedImage } from '@/app/plaza/CropEditor'
import { ASPECT_CSS, canPanVideo, focalPosition, formatDuration, spokenDuration } from '@/app/plaza/postLayout'
import { canPersistLocally, forgetImages, idbRef } from '@/app/plaza/localMedia'
import { commitLocalPost } from '@/app/plaza/localPosts'
import {
  POSTER_WIDTH_MAX,
  THUMB_WIDTH_MAX,
  UNPLAYABLE,
  FOCAL_CENTER,
  VIDEO_ACCEPT,
  VideoPickError,
  captureFrame,
  defaultPosterMs,
  posterMaxMs,
  prepareVideo,
  type Focal,
} from '@/app/plaza/video'
import { PosterSlider, VideoFrameEditor } from '@/app/plaza/VideoEditor'
import { MediaBadge } from '@/app/plaza/PostCard'
import { SliceChips } from '@/app/plaza/PlazaFilters'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { SwitchRow } from '@/components/SwitchRow'
import { useReturnFocus } from '@/components/useReturnFocus'

/**
 * 草稿里的一张图。ready 后有两份本地地址：url 是工作副本（裁剪框与发布用），
 * thumbUrl 是缩略图（网格用），尺寸规则见 compress.ts。width / height 是工作副本的像素。
 */
type DraftImage =
  | { key: string; status: 'processing' }
  | { key: string; status: 'ready'; blob: Blob; width: number; height: number; url: string; thumbUrl: string }
type ReadyImage = Extract<DraftImage, { status: 'ready' }>

function revokeDraft(image: DraftImage) {
  if (image.status !== 'ready') return
  URL.revokeObjectURL(image.url)
  URL.revokeObjectURL(image.thumbUrl)
}

/**
 * 草稿里的视频（DATA §23.2），一篇最多一段。ready 后 url 是原文件的对象地址（展示框与发布取帧都用它），
 * thumb 是 posterMs 那一帧的小图（网格用），ms 记下它是哪一刻取的：封面帧换了，离开单个视频视图时重取。
 */
type DraftVideo =
  | { key: string; status: 'processing' }
  | {
      key: string
      status: 'ready'
      blob: Blob
      url: string
      width: number
      height: number
      durationMs: number
      posterMs: number
      focal: Focal
      thumb: { url: string; ms: number }
    }
type ReadyVideo = Extract<DraftVideo, { status: 'ready' }>

function revokeVideo(video: DraftVideo | null) {
  if (!video || video.status !== 'ready') return
  URL.revokeObjectURL(video.url)
  URL.revokeObjectURL(video.thumb.url)
}

/** 视频帖落不了盘时的说法（DATA §23.2，用户 2026-11-16 定）：发布失败、草稿留着 */
const VIDEO_NOT_SAVED = '本机空间不够，视频没存下'

const KIND_LABEL: Record<PlaceKind, string> = { district: '商圈', campus: '高校', landmark: '地标' }
const KINDS: readonly PlaceKind[] = ['district', 'campus', 'landmark']

/** 字数与数据层同一口径（DATA §25.1）：去掉看不见的字符、首尾空白后按码点数 */
function titleLengthOf(title: string) {
  return normalizePostText({ title }).titleLength
}

/** 标题按字（码点）截到上限，与数据层同一口径；不切开代理对 */
function clipTitle(value: string) {
  return [...value].slice(0, POST_TITLE_MAX).join('')
}

function reasonOf(error: unknown, fallback: string): string {
  if (error instanceof DataError) return error.reason
  if (error instanceof ImagePickError) return error.reason
  if (error instanceof VideoPickError) return error.reason
  return fallback
}

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/**
 * 发帖抽屉（DATA §20.5，DESIGN §8 发帖）：点「发帖」→ 加图 → 发布，三步上墙；纯文字也能发。
 * 图片在浏览器里压缩（compress.ts），点缩略图进单张视图调整顺序或删除；配文、话题、地点都在同一屏。
 * 视频（DATA §23.2）与图片二选一：选了一种，另一种的入口变灰并说明；点视频进单个视频视图调展示框、选封面帧或删除。
 * 写了一半被下滑 / 点遮罩 / 点「收起」关掉的，草稿留着（本页面挂着期间），再打开原样回来；发布成功才清空。
 * 发布中整张表单上锁（内容区 inert + 各处理函数提前返回）：发出去的就是点「发布」那一刻看到的。
 */
export function PostComposer({
  open,
  onOpenChange,
  visitorId,
  defaultCityId,
  onPublished,
  closeFocusTarget,
  signalGate,
  signalPreview,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  visitorId: string
  /** 地点缺省只写城市：当前原点所在城市；没有则不附地点 */
  defaultCityId: string | null
  /** savedLocally 为 false：说好会保留、却没写进本机库（配额满等），刷新后这篇就没了，由页面提示一句 */
  /** withSignal：发布时「同时发起信号」是开着的（DATA §27.5），由页面在发帖成功后按这篇发信号 */
  onPublished: (post: PostView, result: { savedLocally: boolean; withSignal: boolean }) => void
  /** 关闭时把焦点交给谁（发布成功后是新帖子的卡片）；返回 null 则还给打开前的元素 */
  closeFocusTarget?: () => HTMLElement | null
  /** 这个切片此刻能不能同时发信号：能发 null，否则原因（按「我的信号」现有数据，DATA §27.5） */
  signalGate: (slice: SliceKey) => string | null
  /** 同时发起时要发出去的一句话与地标（与「转成信号」同一套预填规则），摘要里用 */
  signalPreview: (draft: { title: string | null; text: string; slice: SliceKey; placeId: string | null }) => {
    note: string
    placeLabel: string
  }
}) {
  const returnFocus = useReturnFocus(open)
  const ids = { images: useId(), mediaNote: useId(), title: useId(), titleCount: useId(), text: useId(), textCount: useId(), slice: useId(), error: useId(), place: useId() }
  const titleRef = useRef<HTMLHeadingElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  /** 输入法组字中：不截断，组字结束后再裁到上限（DATA §22.3） */
  const composingTitle = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const thumbRefs = useRef(new Map<string, HTMLButtonElement>())
  const moveNextRef = useRef<HTMLButtonElement>(null)

  const [images, setImages] = useState<DraftImage[]>([])
  const [video, setVideo] = useState<DraftVideo | null>(null)
  const [postTitle, setPostTitle] = useState('')
  const [text, setText] = useState('')
  const [slice, setSlice] = useState<SliceKey | null>(null)
  /** 「同时发起信号」开关（缺省关）；没选切片或该切片发不了时置灰并按关算 */
  const [withSignal, setWithSignal] = useState(false)
  /** null = 还没动过地点，跟着缺省城市走 */
  const [placeChoice, setPlaceChoice] = useState<{ cityId: string | null; placeId: string | null } | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [pickNote, setPickNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 数据层按字段拒绝（敏感词，DATA §25.1）：写在对应输入框下方 */
  const [fieldError, setFieldError] = useState<{ field: 'title' | 'text'; reason: string } | null>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const [submitting, setSubmitting] = useState(false)
  const [persist, setPersist] = useState<boolean | null>(null)
  const [moveNote, setMoveNote] = useState('')
  /**
   * null = 还没定，跟着第一张图走（closestPostAspect）。两种情况会定下来：用户在比例控件上选了；
   * 或者调过任何一张的裁剪（之后设为封面、挪动、删除第一张都不再改变整篇比例，调好的裁剪不丢）。图删光了回到 null。
   */
  const [aspectChoice, setAspectChoice] = useState<PostAspect | null>(null)
  /** 每张图的裁剪，记下是在哪个比例下调的：比例变了就不算数（回到居中铺满） */
  const [crops, setCrops] = useState<Record<string, { aspect: PostAspect; crop: Crop }>>({})

  const cityId = placeChoice ? placeChoice.cityId : defaultCityId
  const placeId = placeChoice ? placeChoice.placeId : null

  // 卸载时释放还挂着的预览地址
  const imagesRef = useRef(images)
  useEffect(() => {
    imagesRef.current = images
  }, [images])
  /** 视频草稿的最新值：一律经 setDraftVideo 同时写 ref 与 state，异步取帧回来时据此判断草稿还是不是那一段 */
  const videoRef = useRef<DraftVideo | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      for (const image of imagesRef.current) revokeDraft(image)
      revokeVideo(videoRef.current)
    }
  }, [])

  function setDraftVideo(next: DraftVideo | null) {
    videoRef.current = next
    setVideo(next)
  }

  function updateVideo(change: (video: ReadyVideo) => ReadyVideo) {
    const current = videoRef.current
    if (!current || current.status !== 'ready') return
    setDraftVideo(change(current))
  }

  useEffect(() => {
    if (!open || persist !== null) return
    let alive = true
    void canPersistLocally().then((ok) => {
      if (alive) setPersist(ok)
    })
    return () => {
      alive = false
    }
  }, [open, persist])

  const { titleLength, textLength: length } = normalizePostText({ title: postTitle, text })
  const tooLong = length > POST_TEXT_MAX
  const viewIndex = viewing ? images.findIndex((image) => image.key === viewing) : -1
  const viewed = viewIndex >= 0 ? images[viewIndex] : undefined
  const firstReady = images.find((image): image is ReadyImage => image.status === 'ready')
  const readyVideo = video?.status === 'ready' ? video : null
  const viewedVideo = readyVideo && viewing === readyVideo.key ? readyVideo : null
  const aspect: PostAspect =
    aspectChoice ??
    (firstReady
      ? closestPostAspect(firstReady.width, firstReady.height)
      : readyVideo
        ? closestPostAspect(readyVideo.width, readyVideo.height)
        : POST_ASPECT_DEFAULT)

  function cropOf(key: string): Crop {
    const entry = crops[key]
    return entry && entry.aspect === aspect ? entry.crop : CROP_DEFAULT
  }

  /** 换比例作用于整篇：所有图回到居中铺满 */
  function changeAspect(next: PostAspect) {
    if (submitting) return
    setAspectChoice(next)
    setCrops({})
  }

  /** 记下一张图的裁剪。真的和原来不一样（拖过、缩放过、复位过）才算「调过」，这时把整篇比例定下来 */
  function commitCrop(key: string, crop: Crop) {
    if (submitting) return
    // 图已经删了（滚轮缩放后 400ms 内点「删除这张」，裁剪框卸载时的补交会晚到）：不记，也不把比例定下来
    if (!imagesRef.current.some((image) => image.key === key)) return
    const changed = !sameCrop(crop, cropOf(key))
    setCrops((prev) => ({ ...prev, [key]: { aspect, crop } }))
    // 函数式更新：滚轮缩放的提交可能晚到，不能盖掉用户刚选的比例
    if (changed) setAspectChoice((prev) => prev ?? aspect)
  }

  async function addFiles(files: File[]) {
    if (files.length === 0 || submitting) return
    setError(null)
    if (videoRef.current) {
      setPickNote('先删掉视频再加图')
      return
    }
    const room = POST_IMAGES_MAX - images.length
    const picked = files.slice(0, Math.max(0, room))
    const overflow = files.length - picked.length
    const slots = picked.map((): DraftImage => ({ key: newId(), status: 'processing' }))
    setImages((prev) => [...prev, ...slots])
    const failures: string[] = []
    for (const [i, file] of picked.entries()) {
      const slot = slots[i]!
      try {
        const prepared = await prepareImage(file)
        if (!mounted.current) return
        // 格子已经不在草稿里了（草稿被清空）：不生成地址，免得没人释放
        if (!imagesRef.current.some((image) => image.key === slot.key)) continue
        const ready: DraftImage = {
          key: slot.key,
          status: 'ready',
          blob: prepared.blob,
          width: prepared.width,
          height: prepared.height,
          url: URL.createObjectURL(prepared.blob),
          thumbUrl: URL.createObjectURL(prepared.thumb),
        }
        setImages((prev) => prev.map((image) => (image.key === slot.key ? ready : image)))
      } catch (failure) {
        failures.push(reasonOf(failure, '有一张图没处理好，换一张试试'))
        setImages((prev) => prev.filter((image) => image.key !== slot.key))
      }
    }
    const notes: string[] = []
    if (overflow > 0) notes.push(`最多 ${POST_IMAGES_MAX} 张图，多出来的 ${overflow} 张没加上`)
    if (failures.length > 0) notes.push(`有 ${failures.length} 张没加上：${failures[0]}`)
    setPickNote(notes.length > 0 ? notes.join('。') : null)
  }

  /** 超过上限输不进去：已经满了再打字整个不收；粘贴进来的长文字截到上限。组字中先放行 */
  function changeTitle(value: string) {
    if (submitting) return
    if (error) setError(null)
    if (fieldError?.field === 'title') setFieldError(null)
    if (composingTitle.current || titleLengthOf(value) <= POST_TITLE_MAX) setPostTitle(value)
    else setPostTitle((prev) => (titleLengthOf(prev) >= POST_TITLE_MAX ? prev : clipTitle(value)))
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    // 清空，同一张图删掉后还能再选
    event.target.value = ''
    void addFiles(files)
  }

  /**
   * 选视频（DATA §23.2）：四项校验（类型、50MB、读得出元数据、60 秒）都过了，再取一帧做缩略图（顺带确认解得出画面），
   * 才进草稿；任何一步不过，草稿里不留这段，原因写在网格下面。处理中网格里是转圈的格子。
   */
  async function addVideo(file: File) {
    if (submitting) return
    setError(null)
    if (imagesRef.current.length > 0 || videoRef.current) {
      setPickNote(videoRef.current ? '一篇只能放一段视频' : '先删掉图片再加视频')
      return
    }
    const key = newId()
    setDraftVideo({ key, status: 'processing' })
    setPickNote(null)
    // 每次现读 ref（上面的判断把它收窄成了 null，await 之后可能已经变了）
    const stillDrafting = () => mounted.current && videoRef.current?.key === key
    let url: string | null = null
    try {
      const prepared = await prepareVideo(file)
      // 处理期间草稿被清空或换了：不生成地址，免得没人释放
      if (!stillDrafting()) return
      url = URL.createObjectURL(prepared.blob)
      const posterMs = defaultPosterMs(prepared.durationMs)
      // 这时还没有选帧的界面，取不到画面一律按「放不了」说（不提示「换一帧」）
      const thumb = await captureFrame(url, posterMs, THUMB_WIDTH_MAX).catch(() => {
        throw new VideoPickError(UNPLAYABLE)
      })
      if (!stillDrafting()) {
        URL.revokeObjectURL(url)
        return
      }
      setDraftVideo({
        key,
        status: 'ready',
        blob: prepared.blob,
        url,
        width: prepared.width,
        height: prepared.height,
        durationMs: prepared.durationMs,
        posterMs,
        focal: FOCAL_CENTER,
        thumb: { url: URL.createObjectURL(thumb.blob), ms: posterMs },
      })
    } catch (failure) {
      if (url) URL.revokeObjectURL(url)
      if (stillDrafting()) setDraftVideo(null)
      if (mounted.current) setPickNote(reasonOf(failure, UNPLAYABLE))
    }
  }

  function onPickVideo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void addVideo(file)
  }

  function removeVideo() {
    if (submitting) return
    revokeVideo(videoRef.current)
    setDraftVideo(null)
    // 没有媒体了：比例回到自动，下一次选的图或视频重新判断
    setAspectChoice(null)
    setCrops({})
    setPickNote(null)
  }

  function changeFocal(focal: Focal) {
    if (submitting) return
    updateVideo((current) => ({ ...current, focal }))
  }

  function changePoster(posterMs: number) {
    if (submitting) return
    updateVideo((current) => ({ ...current, posterMs }))
  }

  /** 离开单个视频视图时，封面帧换过就重取网格缩略图；取不到就留着上一帧，发布时照样按所选时刻取 */
  async function refreshVideoThumb() {
    const current = videoRef.current
    if (!current || current.status !== 'ready' || current.thumb.ms === current.posterMs) return
    const ms = current.posterMs
    try {
      const frame = await captureFrame(current.url, ms, THUMB_WIDTH_MAX)
      const latest = videoRef.current
      if (!mounted.current || latest?.status !== 'ready' || latest.key !== current.key || latest.posterMs !== ms) return
      URL.revokeObjectURL(latest.thumb.url)
      setDraftVideo({ ...latest, thumb: { url: URL.createObjectURL(frame.blob), ms } })
    } catch {
      // 网格里还是上一帧
    }
  }

  function removeImage(key: string) {
    if (submitting) return
    // 同步从 ref 里拿掉：紧跟着卸载的裁剪框补交时就能看到这张已经不在了
    imagesRef.current = imagesRef.current.filter((image) => image.key !== key)
    // 删到一张不剩：比例回到「跟着第一张走」，下一批图重新判断
    if (images.length === 1 && images[0]!.key === key) {
      setAspectChoice(null)
      setCrops({})
    }
    setImages((prev) => {
      const target = prev.find((image) => image.key === key)
      if (target) revokeDraft(target)
      return prev.filter((image) => image.key !== key)
    })
    setPickNote(null)
  }

  function moveImage(key: string, to: number) {
    if (submitting) return
    setImages((prev) => {
      const from = prev.findIndex((image) => image.key === key)
      if (from < 0 || to < 0 || to >= prev.length || from === to) return prev
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved!)
      return next
    })
    setMoveNote(to === 0 ? '已设为封面' : `已挪到第 ${to + 1} 张`)
  }

  /** 离开单张视图：焦点回到那张缩略图（删掉了就给相邻一张，没有图就给「加图」） */
  function closeViewer(focusKey: string | null) {
    setViewing(null)
    requestAnimationFrame(() => {
      const target = (focusKey ? thumbRefs.current.get(focusKey) : null) ?? addRef.current ?? titleRef.current
      target?.focus()
    })
  }

  function resetDraft() {
    // 用 ref 里最新的那份：闭包里的 images 是点「发布」那一刻的，之后进来的图也要释放
    for (const image of imagesRef.current) revokeDraft(image)
    imagesRef.current = []
    setImages([])
    revokeVideo(videoRef.current)
    setDraftVideo(null)
    setAspectChoice(null)
    setCrops({})
    setPostTitle('')
    setText('')
    setSlice(null)
    setWithSignal(false)
    setPlaceChoice(null)
    setViewing(null)
    setPickNote(null)
    setError(null)
    setFieldError(null)
  }

  async function publish() {
    if (submitting) return
    if (images.some((image) => image.status === 'processing')) {
      setError('图片还在处理，稍等一下')
      return
    }
    if (video?.status === 'processing') {
      setError('视频还在处理，稍等一下')
      return
    }
    const { title: heading, text: body, textLength: bodyLength } = normalizePostText({ title: postTitle, text })
    if (!heading && !body && images.length === 0 && !video) {
      setError('写点什么，或者加一张图、一段视频')
      textRef.current?.focus()
      return
    }
    if (bodyLength > POST_TEXT_MAX) {
      setError(`最多 ${POST_TEXT_MAX} 字`)
      textRef.current?.focus()
      return
    }
    setError(null)
    setFieldError(null)
    setSubmitting(true)
    // 点「发布」那一刻的开关：发布中表单上锁，之后不会再变
    const alsoSignal = signalOn
    const ready = images as ReadyImage[]
    try {
      if (readyVideo) {
        // 封面帧按所选时刻取整帧（不按展示框裁），宽 ≤1080；卡片上与视频用同一组焦点摆
        const posterKey = newId()
        const poster = await captureFrame(readyVideo.url, readyVideo.posterMs, POSTER_WIDTH_MAX)
        if (!mounted.current) return
        const post = await data.createPost(visitorId, {
          title: heading || null,
          text: body,
          video: {
            ref: idbRef(readyVideo.key),
            posterRef: idbRef(posterKey),
            width: readyVideo.width,
            height: readyVideo.height,
            durationMs: readyVideo.durationMs,
            focalX: readyVideo.focal.x,
            focalY: readyVideo.focal.y,
          },
          aspect,
          slice,
          cityId,
          placeId,
        })
        const result = await commitLocalPost(visitorId, post, [
          { key: readyVideo.key, blob: readyVideo.blob },
          { key: posterKey, blob: poster.blob },
        ])
        if (result === 'failed') {
          // 写不下（DATA §23.2）：这篇不算发出去，不留没有视频的帖子。事务已整体回滚，
          // 再删掉数据层里刚建的帖子、拿掉内存缓存里的文件；草稿原样留着，腾出空间可以再发
          await data.deletePost(visitorId, post.id).catch(() => undefined)
          forgetImages([readyVideo.key, posterKey])
          setError(VIDEO_NOT_SAVED)
          return
        }
        resetDraft()
        onPublished(post, { savedLocally: result === 'saved' || persist === false, withSignal: alsoSignal })
        return
      }
      // 按裁剪结果逐张输出（一次只解一张，内存不叠加）；只保存裁剪后的图
      const rendered: (RenderedImage & { key: string })[] = []
      for (const image of ready) {
        rendered.push({ key: image.key, ...(await renderCrop(image.blob, cropOf(image.key), aspect)) })
        if (!mounted.current) return
      }
      // 先建帖，成功后图片和记录一个事务落盘（localPosts.commitLocalPost）：失败了没有要回删的东西
      const post = await data.createPost(visitorId, {
        title: heading || null,
        text: body,
        images: rendered.map(({ key, width, height }) => ({ ref: idbRef(key), width, height })),
        aspect: ready.length > 0 ? aspect : POST_ASPECT_DEFAULT,
        slice,
        cityId,
        placeId,
      })
      const result = await commitLocalPost(
        visitorId,
        post,
        rendered.map(({ key, blob }) => ({ key, blob })),
      )
      resetDraft()
      // 抽屉里已经说过「存不下来」的（persist === false）不再提示第二遍
      onPublished(post, { savedLocally: result === 'saved' || persist === false, withSignal: alsoSignal })
    } catch (failure) {
      if (failure instanceof DataError && (failure.field === 'title' || failure.field === 'text')) {
        // 敏感词：原因写在那个输入框下方，焦点放回去改（DATA §25.3）
        const field = failure.field
        setFieldError({ field, reason: failure.reason })
        requestAnimationFrame(() => (field === 'title' ? titleInputRef.current : textRef.current)?.focus())
      } else if (failure instanceof DataError && failure.code === 'rate_limited') {
        // 频控：草稿原样留着，过一会儿再发；抽屉开着，提示放顶部不盖住按钮
        toast.error(failure.reason, { id: 'post-rate-limited', position: 'top-center' })
      } else {
        setError(reasonOf(failure, '没发出去，请稍后重试'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  const note =
    persist === false
      ? '图片、视频和文字只存在这台设备上，只有你自己看得到。这个浏览器存不下来，刷新后这篇帖子就没了。'
      : '图片、视频和文字只存在这台设备上，只有你自己看得到。'
  const mediaLocked = images.length > 0 || video !== null

  // 「同时发起信号」（DATA §27.5）：没选切片、该切片已有进行中信号、或已满 3 条时置灰并说明原因
  const signalBlock = slice ? signalGate(slice) : '选个切片才能同时发信号'
  const signalOn = withSignal && signalBlock === null
  const signalSummary =
    signalOn && slice
      ? (() => {
          const { title: heading, text: body } = normalizePostText({ title: postTitle, text })
          const preview = signalPreview({ title: heading || null, text: body, slice, placeId })
          return [sliceMeta(slice).name, preview.note, preview.placeLabel, '缺 1 人', '30 分钟']
        })()
      : null

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          data-testid="post-composer"
          onOpenAutoFocus={(event) => {
            // 焦点给标题，不直接弹手机键盘
            if (titleRef.current) {
              event.preventDefault()
              titleRef.current.focus({ preventScroll: true })
            }
          }}
          onCloseAutoFocus={(event) => {
            const target = closeFocusTarget?.()
            if (target) {
              event.preventDefault()
              target.focus({ preventScroll: true })
            } else {
              returnFocus(event)
            }
          }}
          className={cx(SHEET_POSITION, SHEET_SURFACE, 'h-[85dvh] md:h-[min(85dvh,720px)]')}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />

          {viewedVideo ? (
            <>
              <header className="flex shrink-0 items-start gap-1 px-2 pt-2 pb-3">
                <button
                  type="button"
                  onClick={() => {
                    closeViewer(viewedVideo.key)
                    void refreshVideoThumb()
                  }}
                  aria-label="返回发帖"
                  className={cx(
                    'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary',
                    press,
                  )}
                >
                  <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
                </button>
                <div className="min-w-0 pt-2.5 pr-2">
                  <Drawer.Title ref={titleRef} tabIndex={-1} className="text-base font-semibold outline-none">
                    视频
                  </Drawer.Title>
                  <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
                    {canPanVideo(viewedVideo.width, viewedVideo.height, aspect)
                      ? '拖动画面，框里的部分就是卡片上的样子。下面选一帧做封面。'
                      : '画面正好放下。下面选一帧做封面。'}
                  </Drawer.Description>
                </div>
              </header>
              <div data-scroll-root="" data-testid="composer-video-scroll" className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
                <VideoFrameEditor
                  key={viewedVideo.key}
                  src={viewedVideo.url}
                  videoWidth={viewedVideo.width}
                  videoHeight={viewedVideo.height}
                  aspect={aspect}
                  focal={viewedVideo.focal}
                  posterMs={viewedVideo.posterMs}
                  onChange={changeFocal}
                  label="视频的展示框"
                />
                <div className="mt-3 flex items-center justify-between gap-3">
                  <AspectSwitch value={aspect} onChange={changeAspect} label="画面比例" />
                  <Button
                    variant="text"
                    data-testid="composer-video-reset"
                    aria-disabled={
                      (viewedVideo.focal.x === FOCAL_CENTER.x && viewedVideo.focal.y === FOCAL_CENTER.y) || undefined
                    }
                    className="aria-disabled:opacity-40"
                    onClick={() => changeFocal(FOCAL_CENTER)}
                  >
                    复位
                  </Button>
                </div>
                <div className="mt-4">
                  <PosterSlider
                    value={viewedVideo.posterMs}
                    max={posterMaxMs(viewedVideo.durationMs)}
                    onChange={changePoster}
                  />
                </div>
              </div>
              <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
                <Button
                  variant="text"
                  data-testid="composer-video-remove"
                  className="text-danger!"
                  onClick={() => {
                    removeVideo()
                    closeViewer(null)
                  }}
                >
                  删除这段视频
                </Button>
                <Button
                  className="px-6"
                  data-testid="composer-video-done"
                  onClick={() => {
                    closeViewer(viewedVideo.key)
                    void refreshVideoThumb()
                  }}
                >
                  完成
                </Button>
              </footer>
            </>
          ) : viewed && viewed.status === 'ready' ? (
            <>
              <header className="flex shrink-0 items-start gap-1 px-2 pt-2 pb-3">
                <button
                  type="button"
                  onClick={() => closeViewer(viewed.key)}
                  aria-label="返回发帖"
                  className={cx(
                    'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary',
                    press,
                  )}
                >
                  <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
                </button>
                <div className="min-w-0 pt-2.5 pr-2">
                  <Drawer.Title ref={titleRef} tabIndex={-1} className="text-base font-semibold outline-none tnum">
                    第 {viewIndex + 1} / {images.length} 张
                  </Drawer.Title>
                  <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
                    {viewIndex === 0 ? '这张是封面。' : ''}拖动调整位置，双指或滚轮缩放。框里的部分就是发出去的样子。
                  </Drawer.Description>
                </div>
              </header>
              {/* pt-1：给裁剪框的键盘焦点环（2px 偏移 + 2px 环）留出上边，不被滚动容器裁掉 */}
              <div data-scroll-root="" data-testid="composer-single-scroll" className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
                <CropEditor
                  key={viewed.key}
                  src={viewed.url}
                  imageWidth={viewed.width}
                  imageHeight={viewed.height}
                  aspect={aspect}
                  crop={cropOf(viewed.key)}
                  onChange={(crop) => commitCrop(viewed.key, crop)}
                  label={`第 ${viewIndex + 1} 张图的裁剪`}
                />
                <div className="mt-3 flex items-center justify-between gap-3">
                  <AspectSwitch value={aspect} onChange={changeAspect} />
                  <Button
                    variant="text"
                    data-testid="composer-crop-reset"
                    aria-disabled={isDefaultCrop(cropOf(viewed.key), viewed.width, viewed.height, aspect) || undefined}
                    className="aria-disabled:opacity-40"
                    onClick={() => commitCrop(viewed.key, CROP_DEFAULT)}
                  >
                    复位
                  </Button>
                </div>
                {/* 挪动与设为封面排成一行：375×812、1280×800 下不用滚动就看得到 */}
                <div className={cx('mt-4 grid gap-2', viewIndex > 0 ? 'grid-cols-3' : 'grid-cols-2')}>
                  <Button
                    variant="secondary"
                    aria-disabled={viewIndex === 0}
                    data-testid="composer-move-prev"
                    className="gap-1 px-2! aria-disabled:opacity-40"
                    onClick={() => viewIndex > 0 && moveImage(viewed.key, viewIndex - 1)}
                  >
                    <ChevronLeft size={18} strokeWidth={1.5} aria-hidden />
                    往前挪
                  </Button>
                  <Button
                    ref={moveNextRef}
                    variant="secondary"
                    aria-disabled={viewIndex === images.length - 1}
                    data-testid="composer-move-next"
                    className="gap-1 px-2! aria-disabled:opacity-40"
                    onClick={() => viewIndex < images.length - 1 && moveImage(viewed.key, viewIndex + 1)}
                  >
                    往后挪
                    <ChevronRight size={18} strokeWidth={1.5} aria-hidden />
                  </Button>
                  {viewIndex > 0 ? (
                    <Button
                      variant="secondary"
                      data-testid="composer-set-cover"
                      className="px-2!"
                      onClick={() => {
                        // 这个按钮在第一张时不显示，焦点先交给相邻的「往后挪」
                        moveImage(viewed.key, 0)
                        requestAnimationFrame(() => moveNextRef.current?.focus())
                      }}
                    >
                      设为封面
                    </Button>
                  ) : null}
                </div>
                <p role="status" className="sr-only">
                  {moveNote}
                </p>
              </div>
              <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
                <Button
                  variant="text"
                  data-testid="composer-remove"
                  className="text-danger!"
                  onClick={() => {
                    const neighbor = images[viewIndex + 1]?.key ?? images[viewIndex - 1]?.key ?? null
                    removeImage(viewed.key)
                    closeViewer(neighbor)
                  }}
                >
                  删除这张
                </Button>
                <Button className="px-6" onClick={() => closeViewer(viewed.key)}>
                  完成
                </Button>
              </footer>
            </>
          ) : (
            <>
              <header className="shrink-0 px-4 pt-4 pb-3">
                <Drawer.Title ref={titleRef} tabIndex={-1} className="text-base font-semibold outline-none">
                  发帖
                </Drawer.Title>
                <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty" data-testid="composer-note">
                  {note}
                </Drawer.Description>
              </header>

              {/* 发布中整张表单上锁：删图、换比例、加图、进单张视图、打字都不行，发出去的就是点「发布」那一刻看到的 */}
              <div
                inert={submitting}
                aria-busy={submitting || undefined}
                data-testid="composer-form"
                className={cx(
                  'min-h-0 flex-1 overflow-y-auto px-4 pb-4 transition-opacity duration-micro ease-soft',
                  submitting && 'opacity-60',
                )}
              >
                <FieldLabel id={ids.images} aside={video ? null : `${images.length} / ${POST_IMAGES_MAX}`}>
                  图片或视频
                </FieldLabel>
                <ul aria-labelledby={ids.images} data-testid="composer-images" className="grid grid-cols-4 gap-2 md:grid-cols-6">
                  {images.map((image, index) => (
                    <li key={image.key} className="relative" style={{ aspectRatio: ASPECT_CSS[aspect] }}>
                      {image.status === 'processing' ? (
                        <span
                          role="img"
                          aria-label={`第 ${index + 1} 张正在处理`}
                          className="flex size-full items-center justify-center rounded-card bg-subtle text-text-secondary"
                        >
                          <LoaderCircle size={20} strokeWidth={1.5} className="animate-spin motion-reduce:animate-none" aria-hidden />
                        </span>
                      ) : (
                        <>
                          <button
                            ref={(node) => {
                              if (node) thumbRefs.current.set(image.key, node)
                              else thumbRefs.current.delete(image.key)
                            }}
                            type="button"
                            data-testid="composer-thumb"
                            onClick={() => {
                              if (submitting) return
                              setMoveNote('')
                              setViewing(image.key)
                            }}
                            aria-label={`第 ${index + 1} 张${index === 0 ? '（封面）' : ''}，裁剪、调整顺序或删除`}
                            className={cx('focus-ring relative block size-full cursor-pointer overflow-hidden rounded-card bg-subtle', press)}
                          >
                            <CroppedImage
                              src={image.thumbUrl}
                              imageWidth={image.width}
                              imageHeight={image.height}
                              aspect={aspect}
                              crop={cropOf(image.key)}
                            />
                            {index === 0 ? <MediaBadge className="absolute bottom-1.5 left-1.5">封面</MediaBadge> : null}
                          </button>
                          <button
                            type="button"
                            data-testid="composer-thumb-remove"
                            aria-label={`删除第 ${index + 1} 张`}
                            onClick={() => {
                              // 满 9 张时「加图」格还没出来，等重新渲染后再交焦点；没有就给相邻的缩略图
                              const neighbor = images[index + 1]?.key ?? images[index - 1]?.key ?? null
                              removeImage(image.key)
                              requestAnimationFrame(() => {
                                const target = addRef.current ?? (neighbor ? thumbRefs.current.get(neighbor) : null) ?? titleRef.current
                                target?.focus()
                              })
                            }}
                            // 视觉 24px，::after 四周扩到 44px 命中区
                            className="focus-ring absolute top-1 right-1 flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white after:absolute after:-inset-2.5 after:content-['']"
                          >
                            <X size={14} strokeWidth={2} aria-hidden />
                          </button>
                        </>
                      )}
                    </li>
                  ))}
                  {video ? (
                    <li className="relative" style={{ aspectRatio: ASPECT_CSS[aspect] }}>
                      {video.status === 'processing' ? (
                        <span
                          role="img"
                          aria-label="视频正在处理"
                          data-testid="composer-video-processing"
                          className="flex size-full items-center justify-center rounded-card bg-subtle text-text-secondary"
                        >
                          <LoaderCircle size={20} strokeWidth={1.5} className="animate-spin motion-reduce:animate-none" aria-hidden />
                        </span>
                      ) : (
                        <>
                          <button
                            ref={(node) => {
                              if (node) thumbRefs.current.set(video.key, node)
                              else thumbRefs.current.delete(video.key)
                            }}
                            type="button"
                            data-testid="composer-video-thumb"
                            onClick={() => {
                              if (submitting) return
                              setViewing(video.key)
                            }}
                            aria-label={`视频，${spokenDuration(video.durationMs)}，调整画面、选封面或删除`}
                            className={cx('focus-ring relative block size-full cursor-pointer overflow-hidden rounded-card bg-subtle', press)}
                          >
                            <img
                              src={video.thumb.url}
                              alt=""
                              draggable={false}
                              className="absolute inset-0 size-full object-cover select-none"
                              style={{ objectPosition: focalPosition(video.focal.x, video.focal.y) }}
                            />
                            <MediaBadge className="absolute bottom-1.5 left-1.5 tnum">{formatDuration(video.durationMs)}</MediaBadge>
                          </button>
                          <button
                            type="button"
                            data-testid="composer-video-thumb-remove"
                            aria-label="删除视频"
                            onClick={() => {
                              removeVideo()
                              requestAnimationFrame(() => (addRef.current ?? titleRef.current)?.focus())
                            }}
                            // 视觉 24px，::after 四周扩到 44px 命中区
                            className="focus-ring absolute top-1 right-1 flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white after:absolute after:-inset-2.5 after:content-['']"
                          >
                            <X size={14} strokeWidth={2} aria-hidden />
                          </button>
                        </>
                      )}
                    </li>
                  ) : null}
                  {images.length < POST_IMAGES_MAX ? (
                    <li style={{ aspectRatio: ASPECT_CSS[aspect] }}>
                      <EntryTile
                        ref={addRef}
                        testId="composer-add-image"
                        icon={ImagePlus}
                        label="加图"
                        disabled={video !== null}
                        describedBy={video ? ids.mediaNote : undefined}
                        onClick={() => {
                          if (!submitting) inputRef.current?.click()
                        }}
                      />
                    </li>
                  ) : null}
                  {video ? null : (
                    <li style={{ aspectRatio: ASPECT_CSS[aspect] }}>
                      <EntryTile
                        testId="composer-add-video"
                        icon={Video}
                        label="加视频"
                        disabled={images.length > 0}
                        describedBy={images.length > 0 ? ids.mediaNote : undefined}
                        onClick={() => {
                          if (!submitting) videoInputRef.current?.click()
                        }}
                      />
                    </li>
                  )}
                </ul>
                <input
                  ref={videoInputRef}
                  type="file"
                  accept={VIDEO_ACCEPT}
                  tabIndex={-1}
                  aria-hidden
                  data-testid="composer-video-file"
                  onChange={onPickVideo}
                  className="sr-only"
                />
                <input
                  ref={inputRef}
                  type="file"
                  accept={IMAGE_ACCEPT}
                  multiple
                  tabIndex={-1}
                  aria-hidden
                  data-testid="composer-file"
                  onChange={onPick}
                  className="sr-only"
                />
                {mediaLocked ? (
                  <p id={ids.mediaNote} data-testid="composer-media-note" className="mt-2 px-1 text-xs text-text-secondary text-pretty">
                    图片和视频只能选一种
                  </p>
                ) : null}
                {firstReady || readyVideo ? (
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <AspectSwitch value={aspect} onChange={changeAspect} label={readyVideo ? '画面比例' : undefined} />
                    <p className="min-w-0 text-xs text-text-secondary text-pretty">
                      {readyVideo ? '点视频可以调画面、选封面' : '点图片可以裁剪、排序'}
                    </p>
                  </div>
                ) : null}
                {pickNote ? (
                  <p role="status" data-testid="composer-pick-note" className="mt-2 px-1 text-xs text-text-secondary text-pretty">
                    {pickNote}
                  </p>
                ) : null}

                <FieldLabel
                  id={`${ids.title}-label`}
                  htmlFor={ids.title}
                  className="mt-6"
                  aside={
                    <span
                      id={ids.titleCount}
                      data-testid="composer-title-count"
                      // 满了：计数变主文字色并加粗（不算错误，不用危险色）
                      className={cx(titleLength >= POST_TITLE_MAX && 'font-medium text-text')}
                    >
                      {titleLength} / {POST_TITLE_MAX}
                    </span>
                  }
                >
                  标题（选填）
                </FieldLabel>
                <input
                  ref={titleInputRef}
                  id={ids.title}
                  type="text"
                  data-testid="composer-title"
                  value={postTitle}
                  readOnly={submitting}
                  enterKeyHint="next"
                  autoComplete="off"
                  onCompositionStart={() => {
                    composingTitle.current = true
                  }}
                  onCompositionEnd={(event) => {
                    composingTitle.current = false
                    // 有的浏览器组字结束后不再补发 input，这里自己裁一次
                    if (!submitting) setPostTitle(clipTitle(event.currentTarget.value))
                  }}
                  onChange={(event) => changeTitle(event.target.value)}
                  onKeyDown={(event) => {
                    // 单行：回车（不在组字中）跳到正文
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && !composingTitle.current) {
                      event.preventDefault()
                      textRef.current?.focus()
                    }
                  }}
                  placeholder="给这篇起个名字"
                  aria-invalid={fieldError?.field === 'title' || undefined}
                  aria-describedby={
                    fieldError?.field === 'title'
                      ? `${ids.titleCount} ${ids.title}-error`
                      : error
                        ? `${ids.titleCount} ${ids.error}`
                        : ids.titleCount
                  }
                  className={cx(
                    'focus-ring block h-11 w-full rounded-card bg-subtle px-3 text-base outline-none placeholder:text-text-secondary',
                    fieldError?.field === 'title' && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                  )}
                />
                {fieldError?.field === 'title' ? (
                  <FieldError id={`${ids.title}-error`} testId="composer-title-error">
                    {fieldError.reason}
                  </FieldError>
                ) : null}
                {/* 到上限时给读屏播报一次；之后再打字内容不变，不重复播报 */}
                <span className="sr-only" aria-live="polite" data-testid="composer-title-limit">
                  {titleLength >= POST_TITLE_MAX ? `标题最多 ${POST_TITLE_MAX} 字` : ''}
                </span>

                <FieldLabel
                  id={ids.textCount}
                  htmlFor={ids.text}
                  className="mt-6"
                  aside={
                    length > 0 ? (
                      <span className={cx('tnum', tooLong && 'text-danger')}>
                        {length} / {POST_TEXT_MAX}
                      </span>
                    ) : null
                  }
                >
                  说点什么
                </FieldLabel>
                <textarea
                  ref={textRef}
                  id={ids.text}
                  data-testid="composer-text"
                  value={text}
                  rows={5}
                  readOnly={submitting}
                  onChange={(event) => {
                    if (submitting) return
                    setText(event.target.value)
                    if (error) setError(null)
                    if (fieldError?.field === 'text') setFieldError(null)
                  }}
                  placeholder="现在在做什么？在哪、和谁、感觉怎么样"
                  aria-invalid={tooLong || fieldError?.field === 'text' || undefined}
                  aria-describedby={fieldError?.field === 'text' ? `${ids.text}-error` : error ? ids.error : undefined}
                  className={cx(
                    'focus-ring block w-full resize-none rounded-card bg-subtle px-3 py-2.5 text-base outline-none placeholder:text-text-secondary',
                    (tooLong || fieldError?.field === 'text') &&
                      'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                  )}
                />
                {fieldError?.field === 'text' ? (
                  <FieldError id={`${ids.text}-error`} testId="composer-text-error">
                    {fieldError.reason}
                  </FieldError>
                ) : null}

                <FieldLabel id={ids.slice} className="mt-6">
                  话题（选填）
                </FieldLabel>
                <SliceChips
                  value={slice}
                  onChange={setSlice}
                  allLabel="不选"
                  label="话题（选填）"
                  withIcons
                  wrap
                  testId="composer-slices"
                />

                <FieldLabel id={ids.place} className="mt-6">
                  地点（选填）
                </FieldLabel>
                <div role="group" aria-labelledby={ids.place} className="grid grid-cols-2 gap-2">
                  <SelectField
                    label="城市"
                    testId="composer-city"
                    value={cityId ?? ''}
                    display={cityId ? (findCity(cityId)?.name ?? '不附地点') : '不附地点'}
                    onChange={(value) => setPlaceChoice({ cityId: value || null, placeId: null })}
                  >
                    <option value="">不附地点</option>
                    {CITIES.map((city) => (
                      <option key={city.id} value={city.id}>
                        {city.name}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label="具体地点"
                    testId="composer-place"
                    value={placeId ?? ''}
                    disabled={!cityId}
                    display={
                      placeId && cityId
                        ? (placesInCity(cityId).find((place) => place.id === placeId)?.name ?? '只写城市')
                        : '只写城市'
                    }
                    onChange={(value) => setPlaceChoice({ cityId, placeId: value || null })}
                  >
                    <option value="">只写城市</option>
                    {cityId
                      ? KINDS.map((kind) => {
                          const places = placesInCity(cityId).filter((place) => place.kind === kind)
                          return places.length > 0 ? (
                            <optgroup key={kind} label={KIND_LABEL[kind]}>
                              {places.map((place) => (
                                <option key={place.id} value={place.id}>
                                  {place.name}
                                </option>
                              ))}
                            </optgroup>
                          ) : null
                        })
                      : null}
                  </SelectField>
                </div>
                <p className="mt-2 px-1 text-xs text-text-secondary text-pretty">
                  别人只看到城市和地点的名字，不显示距离和位置。
                </p>

                <div className="mt-6 overflow-hidden rounded-card bg-surface">
                  <SwitchRow
                    label="同时发起信号"
                    testId="composer-signal"
                    checked={signalOn}
                    disabled={signalBlock !== null}
                    onChange={(next) => {
                      if (!submitting) setWithSignal(next)
                    }}
                    hint={
                      signalBlock ? (
                        <span data-testid="composer-signal-blocked">{signalBlock}</span>
                      ) : signalSummary && slice ? (
                        // 开着：一行摘要，发出去就是这样（切片 · 一句话 · 地点 · 缺 1 人 · 30 分钟）
                        <span
                          data-testid="composer-signal-summary"
                          className="fade-in -ml-4 flex flex-wrap items-center text-text [clip-path:inset(0_0_0_16px)]"
                        >
                          <span className="meta-item inline-flex items-center gap-1">
                            <SliceIcon slice={slice} size={16} />
                            {signalSummary[0]}
                          </span>
                          {signalSummary.slice(1).map((item, i) => (
                            <span key={i} className="meta-item [overflow-wrap:anywhere]">
                              {item}
                            </span>
                          ))}
                        </span>
                      ) : (
                        '发帖后按这篇发一条信号，附近想做同一件事的人能看到'
                      )
                    }
                  />
                </div>
              </div>

              {error ? (
                <p
                  id={ids.error}
                  role="alert"
                  data-testid="composer-error"
                  className="shrink-0 px-5 pt-2 text-xs text-danger text-pretty"
                >
                  {error}
                </p>
              ) : null}

              <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
                <Button variant="text" onClick={() => onOpenChange(false)}>
                  收起
                </Button>
                <Button
                  className="px-6"
                  data-testid="composer-publish"
                  aria-disabled={submitting || undefined}
                  aria-busy={submitting || undefined}
                  onClick={() => void publish()}
                >
                  {submitting ? '正在发布…' : '发布'}
                </Button>
              </footer>
            </>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

/**
 * 「加图」「加视频」格子：虚线框 + 20px 图标 + 两个字。另一种媒体已经选了时不可用（aria-disabled，仍可聚焦，
 * 读屏连带念出「图片和视频只能选一种」），点了没有反应，删掉已选的就恢复。
 */
function EntryTile({
  ref,
  testId,
  icon: Icon,
  label,
  disabled,
  describedBy,
  onClick,
}: {
  ref?: Ref<HTMLButtonElement>
  testId: string
  icon: LucideIcon
  label: string
  disabled: boolean
  describedBy?: string
  onClick: () => void
}) {
  return (
    <button
      ref={ref}
      type="button"
      data-testid={testId}
      aria-disabled={disabled || undefined}
      aria-describedby={describedBy}
      onClick={() => {
        if (!disabled) onClick()
      }}
      className={cx(
        'focus-ring flex size-full flex-col items-center justify-center gap-1 rounded-card border border-dashed border-line-strong text-text-secondary',
        disabled ? 'cursor-default opacity-40' : cx('cursor-pointer hover:text-text', press),
      )}
    >
      <Icon size={20} strokeWidth={1.5} aria-hidden />
      <span className="text-xs">{label}</span>
    </button>
  )
}

function FieldLabel({
  id,
  htmlFor,
  aside,
  className,
  children,
}: {
  id: string
  htmlFor?: string
  aside?: ReactNode
  className?: string
  children: ReactNode
}) {
  const Tag = htmlFor ? 'label' : 'p'
  return (
    <div className={cx('mb-2 flex items-baseline justify-between gap-3 px-1 text-xs text-text-secondary', className)}>
      <Tag id={id} htmlFor={htmlFor}>
        {children}
      </Tag>
      {aside ? <span className="tnum">{aside}</span> : null}
    </div>
  )
}

/** 中性底的整宽下拉：外观自己画（当前值 + ChevronDown），上面盖透明的原生 select */
function SelectField({
  label,
  value,
  display,
  disabled = false,
  onChange,
  testId,
  children,
}: {
  label: string
  value: string
  display: string
  disabled?: boolean
  onChange: (value: string) => void
  testId: string
  children: ReactNode
}) {
  return (
    <label
      className={cx(
        'relative flex h-11 min-w-0 items-center gap-2 rounded-card bg-subtle px-3 text-sm',
        'has-[select:focus-visible]:ring-2 has-[select:focus-visible]:ring-focus-ring has-[select:focus-visible]:ring-offset-2 has-[select:focus-visible]:ring-offset-bg',
        disabled && 'opacity-40',
      )}
    >
      <span className="min-w-0 flex-1 truncate" aria-hidden>
        {display}
      </span>
      <ChevronDown size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
      <select
        aria-label={label}
        data-testid={testId}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0 outline-none disabled:cursor-default"
      >
        {children}
      </select>
    </label>
  )
}

/** 字段下方的内联错误（敏感词）：13px 危险色，与发起抽屉的字段错误同一写法 */
function FieldError({ id, testId, children }: { id: string; testId: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" data-testid={testId} className="state-in mt-2 px-1 text-xs text-danger text-pretty">
      {children}
    </p>
  )
}
