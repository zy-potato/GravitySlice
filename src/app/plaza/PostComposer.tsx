import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode, type Ref } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  FilePen,
  ImageOff,
  ImagePlus,
  LoaderCircle,
  MapPin,
  Play,
  Search,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DataError,
  POST_ASPECT_DEFAULT,
  POST_IMAGES_MAX,
  POST_MENTIONS_MAX,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  closestPostAspect,
  data,
  defaultPostCategory,
  normalizePostText,
  type PlaceHit,
  type PostAspect,
  type PostCategory,
  type PostImage,
  type PostView,
  type SliceKey,
} from '@/data'
import { resolveVideoMime, type AllowedVideoMime } from '@/lib/videoFormats'
import { newId } from '@/lib/id'
import { CITIES, findCity, placesInCity, type PlaceKind } from '@/lib/places'
import { uploadApiVideo } from '@/app/apiMediaUpload'
import { useDataMode } from '@/app/dataMode'
import { IMAGE_ACCEPT, ImagePickError, SITE_IMAGE_BUDGET, prepareImage, renderCrop, type RenderedImage } from '@/app/plaza/compress'
import { CROP_DEFAULT, isDefaultCrop, sameCrop, type Crop } from '@/app/plaza/crop'
import { AspectSwitch, CropEditor, CroppedImage } from '@/app/plaza/CropEditor'
import { ASPECT_CSS, canPanVideo, focalPosition, formatDuration, spokenDuration } from '@/app/plaza/postLayout'
import { canPersistLocally, forgetImages, idbRef } from '@/app/plaza/localMedia'
import { DraftList } from '@/app/plaza/DraftList'
import { draftHasContent } from '@/app/plaza/draftRecord'
import { deleteDraft, loadDraft, saveDraft, useDraftCount, type DraftInput, type LoadedDraft } from '@/app/plaza/drafts'
import { commitLocalPost } from '@/app/plaza/localPosts'
import { useMentionPicker } from '@/app/plaza/useMentionPicker'
import {
  freshUpload,
  isImagesExpired,
  uploadFailureOf,
  uploadPostImage,
  uploadSignature,
  uploadedNow,
  type Upload,
  type UploadedEntry,
} from '@/app/plaza/siteImages'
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
import { CategoryChips, SliceChips } from '@/app/plaza/PlazaFilters'
import { Button } from '@/components/Button'
import { FormModal } from '@/components/FormModal'
import { PlacePickerBody } from '@/components/PlacePickerDrawer'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { SwitchRow } from '@/components/SwitchRow'
import { useGsEmojiPicker } from '@/components/useGsEmojiPicker'
import { scrollBehavior } from '@/components/motionPreference'

/**
 * 草稿里的一张图。ready 后有两份本地地址：url 是工作副本（裁剪框与发布用），
 * thumbUrl 是缩略图（网格用），尺寸规则见 compress.ts。width / height 是工作副本的像素。
 */
type DraftImage =
  | { key: string; status: 'processing' }
  | { key: string; status: 'ready'; blob: Blob; thumb: Blob; width: number; height: number; url: string; thumbUrl: string }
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
      contentType: AllowedVideoMime
      browserPlayable: boolean
      fileName: string
      url: string
      width: number
      height: number
      durationMs: number
      posterMs: number
      focal: Focal
      thumb: { url: string; ms: number; blob: Blob } | null
    }
type ReadyVideo = Extract<DraftVideo, { status: 'ready' }>

function revokeVideo(video: DraftVideo | null) {
  if (!video || video.status !== 'ready') return
  URL.revokeObjectURL(video.url)
  if (video.thumb) URL.revokeObjectURL(video.thumb.url)
}

/** 视频帖落不了盘时的说法（DATA §23.2，用户 2026-11-16 定）：发布失败、草稿留着 */
const VIDEO_NOT_SAVED = '本机空间不够，视频没存下'

/** 高德搜到的发帖地点（DATA §29.1）：只把名字与城市交给数据层；detail 只在抽屉里帮人认，不发出去 */
interface SearchedPlace {
  name: string
  city: string
  detail: string
}

function searchedLabel(place: SearchedPlace): string {
  const city = place.city.replace(/市$/, '')
  return city ? `${city} · ${place.name}` : place.name
}

/** 选中搜到的地点时的提醒（DATA §29.5） */
const PLACE_PUBLIC_WARNING = '地点会公开显示，别选住处'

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

/** 草稿内容指纹（见 PostComposer.signatureOf） */
function draftSignature(parts: readonly unknown[]): string {
  return JSON.stringify(parts)
}

function reasonOf(error: unknown, fallback: string): string {
  if (error instanceof DataError) return error.reason
  if (error instanceof ImagePickError) return error.reason
  if (error instanceof VideoPickError) return error.reason
  return fallback
}

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

function smoothScroll(): ScrollBehavior {
  return scrollBehavior()
}

/**
 * 发帖抽屉（DATA §20.5，DESIGN §8 发帖）：点「发帖」→ 加图 → 发布，三步上墙；纯文字也能发。
 * 图片在浏览器里压缩（compress.ts），点缩略图进单张视图调整顺序或删除；配文、话题、地点都在同一屏。
 * 视频（DATA §23.2）与图片二选一：选了一种，另一种的入口变灰并说明；点视频进单个视频视图调展示框、选封面帧或删除。
 * 写了一半被下滑 / 点遮罩 / 点「收起」关掉的：内容留在抽屉里（本页面挂着期间），同时自动存进本机草稿箱（DATA §38.4），
 * 轻提示「已存草稿」、不弹确认；续写的草稿覆盖原条。顶部「草稿 N」进列表续写；「清空」不存。发布成功删掉对应草稿。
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
  draftToLoad = null,
  onDraftLoaded,
  recapFromMeet = null,
  onRecapApplied,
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
  /** 从「我的 → 草稿箱」点进来续写的那篇：抽屉打开后读进来，读完调 onDraftLoaded */
  draftToLoad?: string | null
  onDraftLoaded?: () => void
  /** P3：从接头房间「发篇返图到广场」进入时预填（仅含切片与粗城市，零坐标/零同行人信息） */
  recapFromMeet?: { slice: SliceKey; cityId: string | null } | null
  onRecapApplied?: () => void
}) {
  /** site 模式（DATA §29.5）：没有视频入口、图片压小并逐张上传、地点可以搜索；api 为独立后端远端模式（V1.2-3 开放 RustFS 图片直传与高德地点搜索）；fallback 按本机走 */
  const mode = useDataMode()
  const remoteMode = mode === 'api'
  const videoDisabled = false
  const ids = { images: useId(), imageFile: useId(), videoFile: useId(), mediaNote: useId(), title: useId(), titleCount: useId(), text: useId(), textCount: useId(), slice: useId(), category: useId(), error: useId(), place: useId(), placeNote: useId() }
  const titleRef = useRef<HTMLHeadingElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const placeSectionRef = useRef<HTMLDivElement>(null)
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
  /** 手动选的内容分区（契约 v1.3-4 §1.1）；null = 按「有视频 → 精选视频，否则按切片映射」缺省推导 */
  const [category, setCategory] = useState<PostCategory | null>(null)
  /** 「同时发起信号」开关（缺省关）；没选切片或该切片发不了时置灰并按关算 */
  const [withSignal, setWithSignal] = useState(false)
  /** null = 还没动过地点，跟着缺省城市走 */
  const [placeChoice, setPlaceChoice] = useState<{ cityId: string | null; placeId: string | null } | null>(null)
  /** 搜到的地点（仅 site 模式）：有值时盖过上面的城市与内置地点 */
  const [searched, setSearched] = useState<SearchedPlace | null>(null)
  /** 「搜索更多地点」视图开着 */
  const [placeSearch, setPlaceSearch] = useState(false)
  const placeEntryRef = useRef<HTMLButtonElement>(null)
  const categoryRef = useRef<HTMLDivElement>(null)
  /** 胶囊上显示的分区：没手动选时显示缺省推导结果（加了视频自动变精选视频） */
  const effectiveCategory = category ?? defaultPostCategory({ video: video ? 'video' : null, slice })
  const [upload, setUpload] = useState<Upload>({ phase: 'idle' })
  /** 已传成功的图（按签名），记下传成功的时刻：约 50 分钟后过期重传（服务端 1 小时清掉没认领的图） */
  const uploadedRef = useRef(new Map<string, UploadedEntry>())
  const [viewing, setViewing] = useState<string | null>(null)
  const [pickNote, setPickNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 数据层按字段拒绝（敏感词，DATA §25.1；地点敏感词 §29.1）：写在对应输入框下方 */
  const [fieldError, setFieldError] = useState<{ field: 'title' | 'text' | 'place' | 'category'; reason: string } | null>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const [submitting, setSubmitting] = useState(false)
  const [renderProgress, setRenderProgress] = useState<string | null>(null)
  const [videoUploadLabel, setVideoUploadLabel] = useState<string | null>(null)
  const apiVideoAbortRef = useRef<AbortController | null>(null)
  const [persist, setPersist] = useState<boolean | null>(null)
  const [moveNote, setMoveNote] = useState('')
  /**
   * null = 还没定，跟着第一张图走（closestPostAspect）。两种情况会定下来：用户在比例控件上选了；
   * 或者调过任何一张的裁剪（之后设为封面、挪动、删除第一张都不再改变整篇比例，调好的裁剪不丢）。图删光了回到 null。
   */
  const [aspectChoice, setAspectChoice] = useState<PostAspect | null>(null)
  /** 每张图在各个比例下的裁剪：换比例不清空，切回原比例时先前调好的裁剪自动回来 */
  const [crops, setCrops] = useState<Record<string, Partial<Record<PostAspect, Crop>>>>({})

  // —— 草稿箱（DATA §38.4）——————————————————————————————————————————————
  /** 正在续写的那篇草稿：关抽屉时覆盖它；null = 还没存过 */
  const [draftId, setDraftId] = useState<string | null>(null)
  /** 上次存进草稿箱（或刚读出来）时的内容指纹：没改过就不重存、不再提示 */
  const [savedSig, setSavedSig] = useState<string | null>(null)
  /** 是从草稿列表 / 草稿箱读进来的那篇：标题才写「续写草稿」；新写的内容关抽屉自动存过一次仍叫「发帖」（design-v1.1-6 L-4） */
  const [resumedDraft, setResumedDraft] = useState(false)
  /** 「清空」正在先存草稿 */
  const [clearing, setClearing] = useState(false)
  /** 「草稿」列表视图开着 */
  const [draftList, setDraftList] = useState(false)
  /** 正在读进来的那篇（列表行显示「正在打开…」） */
  const [openingDraft, setOpeningDraft] = useState<string | null>(null)
  const drafts = useDraftCount(visitorId)
  const draftEntryRef = useRef<HTMLButtonElement>(null)
  /** B1：发帖输入中防抖自动存草稿的轻字状态（与关闭抽屉共用草稿 ID 与指纹，串行互斥防重存） */
  const [autoSaveStatus, setAutoSaveStatus] = useState<
    { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved'; label: string } | { kind: 'error'; label: string }
  >({ kind: 'idle' })
  const draftIdRef = useRef<string | null>(null)
  const savedSigRef = useRef<string | null>(null)
  const savingDraftRef = useRef<Promise<boolean> | null>(null)
  /** code-v1.4-6b M-1：草稿代际号，发布/清空/切换/删除时递增，作废在途自动存草稿与异步 @ 恢复 */
  const draftEpochRef = useRef(0)
  const submittingRef = useRef(false)
  useLayoutEffect(() => {
    draftIdRef.current = draftId
    savedSigRef.current = savedSig
    submittingRef.current = submitting
  }, [draftId, savedSig, submitting])

  // 进入草稿列表或图片/视频裁剪子视图时，仅当原触发钮卸载致焦点落回 body 才交还顶栏标题，不抢已聚焦控件（code-v1.4-2 M-3）
  useEffect(() => {
    if (!draftList && viewing === null) return
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement
      if (!active || active === document.body) titleRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [draftList, viewing])

  const cityId = placeChoice ? placeChoice.cityId : defaultCityId
  const placeId = placeChoice ? placeChoice.placeId : null
  /** 发出去的地点：搜到的地点只给名字与城市，城市与内置地点都传 null（两者同时给数据层会拒绝） */
  const placeInput = searched
    ? { cityId: null, placeId: null, searchedPlace: { name: searched.name, city: searched.city } }
    : { cityId, placeId }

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
    if (!open || persist !== null || remoteMode) return
    let alive = true
    void canPersistLocally().then((ok) => {
      if (alive) setPersist(ok)
    })
    return () => {
      alive = false
    }
  }, [open, persist, remoteMode])

  const { titleLength, textLength: length } = normalizePostText({ title: postTitle, text })
  const tooLong = length > POST_TEXT_MAX
  const emoji = useGsEmojiPicker({
    targetRef: textRef,
    value: text,
    onChange: (next) => {
      setText(next)
      if (error) setError(null)
      if (fieldError?.field === 'text') setFieldError(null)
    },
    fits: (next) => normalizePostText({ title: postTitle, text: next }).textLength <= POST_TEXT_MAX,
    limitText: `最多 ${POST_TEXT_MAX} 字`,
    disabled: submitting,
  })
  // V1.4-6 D2：发帖正文 @ 互关或搭子（支持点工具栏 @ 与正文键入 @ 自动筛选）
  const mention = useMentionPicker({
    visitorId,
    max: POST_MENTIONS_MAX,
    value: text,
    onChangeText: (next) => {
      setText(next)
      if (error) setError(null)
      if (fieldError?.field === 'text') setFieldError(null)
    },
    textareaRef: textRef,
    disabled: submitting,
    testIdPrefix: 'composer-mention',
    limitToastId: 'composer-mention-limit',
    iconSize: 20,
  })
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
    return crops[key]?.[aspect] ?? CROP_DEFAULT
  }

  /** 换比例作用于整篇：保留每张图在各个比例下调好的裁剪，切回原比例时自动回来 */
  function changeAspect(next: PostAspect) {
    if (submitting) return
    setAspectChoice(next)
  }

  /** 记下一张图的裁剪。真的和原来不一样（拖过、缩放过、复位过）才算「调过」，这时把整篇比例定下来 */
  function commitCrop(key: string, crop: Crop) {
    if (submitting) return
    // 图已经删了（滚轮缩放后 400ms 内点「删除这张」，裁剪框卸载时的补交会晚到）：不记，也不把比例定下来
    if (!imagesRef.current.some((image) => image.key === key)) return
    const changed = !sameCrop(crop, cropOf(key))
    setCrops((prev) => ({ ...prev, [key]: { ...prev[key], [aspect]: crop } }))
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
          thumb: prepared.thumb,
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
   * 选视频（DATA §23.2）：校验格式与体积（≤1GB）后尝试在浏览器读取元数据（最长 60 分钟）并取一帧做缩略图；
   * api 模式下遇到浏览器原生解不了的系统格式（如 Windows MKV/AVI/WMV/FLV、iPhone HEVC MOV、Android 3GP），
   * 不再挡回，直接进入待云端转码态，发布时交给 C++20 video-worker（FFmpeg）统一转码并抽封面。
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
      const prepared = await prepareVideo(file, { allowServerTranscode: remoteMode })
      // 处理期间草稿被清空或换了：不生成地址，免得没人释放
      if (!stillDrafting()) return
      url = URL.createObjectURL(prepared.blob)
      let browserPlayable = prepared.browserPlayable
      let posterMs = browserPlayable ? defaultPosterMs(prepared.durationMs) : 0
      let thumb: { url: string; ms: number; blob: Blob } | null = null
      if (browserPlayable) {
        try {
          const captured = await captureFrame(url, posterMs, THUMB_WIDTH_MAX)
          thumb = { url: URL.createObjectURL(captured.blob), ms: posterMs, blob: captured.blob }
        } catch {
          if (remoteMode) {
            // 某些浏览器仅读出音频/容器头但解不出视频画面（如 HEVC 轨道），api 模式下回退给云端转码
            browserPlayable = false
            posterMs = 0
          } else {
            throw new VideoPickError(UNPLAYABLE)
          }
        }
      }
      if (!stillDrafting()) {
        URL.revokeObjectURL(url)
        if (thumb) URL.revokeObjectURL(thumb.url)
        return
      }
      setDraftVideo({
        key,
        status: 'ready',
        blob: prepared.blob,
        contentType: prepared.contentType,
        browserPlayable,
        fileName: file.name,
        url,
        width: prepared.width,
        height: prepared.height,
        durationMs: prepared.durationMs,
        posterMs,
        focal: FOCAL_CENTER,
        thumb,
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
    if (!current || current.status !== 'ready' || !current.browserPlayable || !current.thumb || current.thumb.ms === current.posterMs) {
      return
    }
    const ms = current.posterMs
    try {
      const frame = await captureFrame(current.url, ms, THUMB_WIDTH_MAX)
      const latest = videoRef.current
      if (!mounted.current || latest?.status !== 'ready' || latest.key !== current.key || latest.posterMs !== ms) return
      if (latest.thumb) URL.revokeObjectURL(latest.thumb.url)
      setDraftVideo({ ...latest, thumb: { url: URL.createObjectURL(frame.blob), ms, blob: frame.blob } })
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
    } else {
      setCrops((prev) => {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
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

  /** 选位置：内置地点（搜索视图里点的）回到城市 + 地点两格；搜到的地点只留名字与城市 */
  function pickBuiltinPlace(place: { id: string; cityId: string }) {
    setPlaceChoice({ cityId: place.cityId, placeId: place.id })
    setSearched(null)
    if (fieldError?.field === 'place') setFieldError(null)
    closePlaceSearch()
  }

  function pickSearchedPlace(hit: PlaceHit) {
    setSearched({ name: hit.name, city: hit.city, detail: hit.detail })
    if (fieldError?.field === 'place') setFieldError(null)
    closePlaceSearch()
  }

  function clearSearchedPlace() {
    if (submitting) return
    setSearched(null)
    if (fieldError?.field === 'place') setFieldError(null)
    requestAnimationFrame(() => placeEntryRef.current?.focus())
  }

  function openPlaceSearch() {
    if (submitting) return
    setPlaceSearch(true)
    // 触屏不自动弹键盘（焦点给标题）；桌面直接进搜索框
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLInputElement>('[data-testid="composer-place-search-view"] input[type="search"]')
      if (field && !window.matchMedia('(pointer: coarse)').matches) field.focus()
      else titleRef.current?.focus()
    })
  }

  function closePlaceSearch() {
    setPlaceSearch(false)
    requestAnimationFrame(() => (placeEntryRef.current ?? titleRef.current)?.focus())
  }

  /** 内容指纹：文字、话题、地点、比例、裁剪、每张图与视频（key + 焦点 + 封面时刻）；处理中的不算 */
  function signatureOf(): string {
    const ready = imagesRef.current.filter((image): image is ReadyImage => image.status === 'ready').map((image) => image.key)
    const current = videoRef.current
    const clip = current?.status === 'ready' ? [current.key, current.focal.x, current.focal.y, current.posterMs] : null
    const mentionIds = mention.selected.map((u) => u.id)
    return draftSignature([postTitle, text, slice, category, cityId, placeId, aspectChoice, crops, ready, clip, mentionIds])
  }

  /** 此刻能存进草稿的内容：只收处理好的图与视频；搜到的地点（站点模式）不进草稿，只留内置城市 / 地点 id */
  function draftInput(): DraftInput {
    const current = videoRef.current
    const mentionIds = mention.selected.map((u) => u.id)
    return {
      id: draftIdRef.current,
      title: postTitle,
      text,
      slice,
      category,
      cityId: searched ? null : cityId,
      placeId: searched ? null : placeId,
      aspect: aspectChoice,
      crops,
      images: imagesRef.current
        .filter((image): image is ReadyImage => image.status === 'ready')
        .map(({ key, width, height, blob, thumb }) => ({ key, width, height, blob, thumb })),
      video:
        current?.status === 'ready' && current.thumb !== null && current.blob.size <= 50 * 1024 * 1024
          ? {
              key: current.key,
              width: current.width,
              height: current.height,
              durationMs: current.durationMs,
              posterMs: current.posterMs,
              focalX: current.focal.x,
              focalY: current.focal.y,
              blob: current.blob,
              thumb: current.thumb.blob,
            }
          : null,
      ...(mentionIds.length > 0 ? { mentionIds } : {}),
    }
  }

  function hasDraftContent(): boolean {
    const current = videoRef.current
    return draftHasContent({
      title: postTitle,
      text,
      imageCount: imagesRef.current.filter((image) => image.status === 'ready').length,
      hasVideo: current?.status === 'ready' && current.thumb !== null && current.blob.size <= 50 * 1024 * 1024,
    })
  }

  /**
   * 自动存草稿（输入中防抖、关抽屉、续写别的草稿之前）：有内容且和上次存的不一样才存。返回 false = 没存下（满了、写不下），
   * 原因已轻提示（后台防抖仅更新轻字状态，不弹错 toast 打断输入），抽屉里的内容原样留着。
   * 续写的草稿被删空了：把那篇也删掉，免得旧内容下次又回来。串行互斥防并发双写重复草稿。
   */
  async function autoSaveDraft({
    quiet = false,
    inDrawer = false,
    background = false,
  }: { quiet?: boolean; inDrawer?: boolean; background?: boolean } = {}): Promise<boolean> {
    if (drafts.available === false || submittingRef.current) return true
    const startEpoch = draftEpochRef.current
    while (savingDraftRef.current) {
      await savingDraftRef.current.catch(() => undefined)
      if (draftEpochRef.current !== startEpoch || submittingRef.current) return true
    }
    if (!hasDraftContent()) {
      const currentId = draftIdRef.current
      if (currentId) {
        void deleteDraft(visitorId, currentId)
        draftIdRef.current = null
        savedSigRef.current = null
        if (mounted.current) {
          setDraftId(null)
          setSavedSig(null)
          setResumedDraft(false)
          setAutoSaveStatus({ kind: 'idle' })
        }
      }
      return true
    }
    const sig = signatureOf()
    if (draftIdRef.current && sig === savedSigRef.current) return true
    const hadPreviousId = draftIdRef.current !== null
    if (background && mounted.current) setAutoSaveStatus({ kind: 'saving' })
    const task = (async () => {
      const result = await saveDraft(visitorId, draftInput())
      if (result.status === 'saved') {
        // code-v1.4-6b M-1：落盘期间若草稿已被发布/清空/切换，丢弃状态回写并清理孤儿草稿
        if (draftEpochRef.current !== startEpoch || submittingRef.current) {
          if (!hadPreviousId) void deleteDraft(visitorId, result.id)
          return true
        }
        draftIdRef.current = result.id
        savedSigRef.current = sig
        if (mounted.current) {
          setDraftId(result.id)
          setSavedSig(sig)
          const nowDate = new Date()
          const hh = String(nowDate.getHours()).padStart(2, '0')
          const mm = String(nowDate.getMinutes()).padStart(2, '0')
          setAutoSaveStatus({ kind: 'saved', label: `已自动保存草稿 ${hh}:${mm}` })
        }
        if (!quiet) toast('已存草稿', { id: 'draft-saved', duration: 2000 })
        return true
      }
      if (draftEpochRef.current !== startEpoch || submittingRef.current) return true
      if (result.status === 'full') {
        if (background) {
          if (mounted.current) setAutoSaveStatus({ kind: 'error', label: '草稿箱已满，暂未自动保存' })
        } else {
          toast.error('草稿箱满了，先删几篇', { id: 'draft-saved', position: inDrawer ? 'top-center' : undefined })
        }
        return false
      }
      if (result.status === 'quota') {
        if (background) {
          if (mounted.current) setAutoSaveStatus({ kind: 'error', label: '本机空间不足，暂未自动保存' })
        } else {
          toast.error('本机空间不够，草稿没存下', { id: 'draft-saved', position: inDrawer ? 'top-center' : undefined })
        }
        return false
      }
      return true
    })()
    savingDraftRef.current = task
    try {
      return await task
    } finally {
      if (savingDraftRef.current === task) savingDraftRef.current = null
    }
  }

  /** 用户关抽屉（下滑、点遮罩、Esc、「收起」）：先关，再在后台存草稿 */
  function handleOpenChange(next: boolean) {
    if (!next && !submitting) {
      setDraftList(false)
      void autoSaveDraft()
    }
    onOpenChange(next)
  }

  // 页面被卸载（抽屉开着时直接后退等）：没存的内容也补存一次，静默
  const autoSaveRef = useRef(autoSaveDraft)
  useLayoutEffect(() => {
    autoSaveRef.current = autoSaveDraft
  })
  const openRef = useRef(open)
  useLayoutEffect(() => {
    openRef.current = open
  }, [open])
  useEffect(
    () => () => {
      if (openRef.current) void autoSaveRef.current({ quiet: true })
    },
    [],
  )

  // B1：编辑中防抖自动存草稿（1.2s），停笔后无感落盘并显示轻字状态
  const currentSig = signatureOf()
  const hasDraftableNow = hasDraftContent()
  useEffect(() => {
    if (!open || submitting || clearing || draftList || viewing !== null || placeSearch || drafts.available === false) return
    if (!hasDraftableNow) return
    if (draftId && currentSig === savedSig) return
    const timer = setTimeout(() => {
      void autoSaveRef.current({ quiet: true, inDrawer: true, background: true })
    }, 1200)
    return () => clearTimeout(timer)
  }, [open, submitting, clearing, draftList, viewing, placeSearch, drafts.available, hasDraftableNow, draftId, currentSig, savedSig])

  /** 把读出来的草稿放进抽屉：先释放现在的预览地址，再给每个文件生成新的 */
  function applyLoadedDraft(loaded: LoadedDraft) {
    for (const image of imagesRef.current) revokeDraft(image)
    revokeVideo(videoRef.current)
    const nextImages: DraftImage[] = loaded.images.map((image) => ({
      key: image.key,
      status: 'ready',
      blob: image.blob,
      thumb: image.thumb,
      width: image.width,
      height: image.height,
      url: URL.createObjectURL(image.blob),
      thumbUrl: URL.createObjectURL(image.thumb),
    }))
    imagesRef.current = nextImages
    setImages(nextImages)
    setDraftVideo(
      loaded.video
        ? {
            key: loaded.video.key,
            status: 'ready',
            blob: loaded.video.blob,
            contentType: resolveVideoMime(loaded.video.blob.type) ?? 'video/mp4',
            browserPlayable: true,
            fileName: '',
            url: URL.createObjectURL(loaded.video.blob),
            width: loaded.video.width,
            height: loaded.video.height,
            durationMs: loaded.video.durationMs,
            posterMs: loaded.video.posterMs,
            focal: { x: loaded.video.focalX, y: loaded.video.focalY },
            thumb: { url: URL.createObjectURL(loaded.video.thumb), ms: loaded.video.posterMs, blob: loaded.video.thumb },
          }
        : null,
    )
    const { record } = loaded
    setPostTitle(record.title)
    setText(record.text)
    setSlice(record.slice)
    setCategory(record.category)
    setWithSignal(false)
    setPlaceChoice({ cityId: record.cityId, placeId: record.placeId })
    setSearched(null)
    setAspectChoice(record.aspect)
    setCrops(record.crops)
    setUpload({ phase: 'idle' })
    uploadedRef.current.clear()
    setViewing(null)
    setError(null)
    setFieldError(null)
    const lost = record.images.length - loaded.images.length + (record.video && !loaded.video ? 1 : 0)
    setPickNote(lost > 0 ? `有 ${lost} 个文件这台设备上找不到了，没放回来` : null)
    const loadEpoch = ++draftEpochRef.current
    draftIdRef.current = record.id
    setDraftId(record.id)
    setResumedDraft(true)
    setAutoSaveStatus({ kind: 'idle' })
    const restoredMentionIds = record.mentionIds ?? []
    const sigFor = (mentionIdsList: string[]) =>
      draftSignature([
        record.title,
        record.text,
        record.slice,
        record.category,
        record.cityId,
        record.placeId,
        record.aspect,
        record.crops,
        loaded.images.map((image) => image.key),
        loaded.video ? [loaded.video.key, loaded.video.focalX, loaded.video.focalY, loaded.video.posterMs] : null,
        mentionIdsList,
      ])
    const initialSig = sigFor(restoredMentionIds)
    savedSigRef.current = initialSig
    setSavedSig(initialSig)
    if (restoredMentionIds.length > 0) {
      void mention.ensureCandidates().then((list) => {
        // code-v1.4-6b M-1：核对草稿代际号，避免切草稿/清空后串写旧草稿提及，并按最终可用候选同步指纹
        if (!mounted.current || draftEpochRef.current !== loadEpoch) return
        const byId = new Map(list.map((u) => [u.id, u]))
        const resolved = restoredMentionIds.map((id) => byId.get(id)).filter((u): u is NonNullable<typeof u> => Boolean(u))
        mention.setSelected(resolved)
        const resolvedSig = sigFor(resolved.map((u) => u.id))
        savedSigRef.current = resolvedSig
        setSavedSig(resolvedSig)
      })
    } else {
      mention.clear()
    }
  }

  /** 续写一篇：当前有没存的内容先自动存（存不下就不换，免得丢），再读进来 */
  async function continueDraft(id: string) {
    if (submitting || openingDraft) return
    setOpeningDraft(id)
    try {
      if (id !== draftId) {
        const ok = await autoSaveDraft({ quiet: true, inDrawer: true })
        if (!ok) return
      }
      const loaded = await loadDraft(visitorId, id)
      if (!mounted.current) return
      if (!loaded) {
        toast.error('这篇草稿打不开了，可能已经被删掉', { id: 'draft-open', position: 'top-center' })
        return
      }
      applyLoadedDraft(loaded)
      setDraftList(false)
      requestAnimationFrame(() => titleRef.current?.focus())
    } finally {
      if (mounted.current) setOpeningDraft(null)
    }
  }

  // 从「我的 → 草稿箱」点进来：抽屉开着时读进那一篇
  const continueRef = useRef(continueDraft)
  useLayoutEffect(() => {
    continueRef.current = continueDraft
  })
  useEffect(() => {
    if (!open || !draftToLoad) return
    // 放到下一拍：抽屉先挂好，读文件不挡开场
    const timer = setTimeout(() => {
      void continueRef.current(draftToLoad).finally(() => onDraftLoaded?.())
    }, 0)
    return () => clearTimeout(timer)
  }, [open, draftToLoad, onDraftLoaded])

  // P3：线下局返图回流预填切片与城市（零坐标、零同行人信息）
  useEffect(() => {
    if (!open || !recapFromMeet) return
    const timer = setTimeout(() => {
      setSlice(recapFromMeet.slice)
      // 接头房间「发篇返图」预填约局返图分区（契约 v1.3-4 §1.3；资格由数据层按近 30 天碰面校验）
      setCategory('meetup')
      setPlaceChoice({ cityId: recapFromMeet.cityId, placeId: null })
      setSearched(null)
      setPickNote('已为你预填约局返图、本次切片与城市，发帖不含坐标或同行人信息')
      onRecapApplied?.()
    }, 0)
    return () => clearTimeout(timer)
  }, [open, recapFromMeet, onRecapApplied])

  /**
   * 「清空」（design-v1.1-6 M-2）：先把现在的内容静默存进草稿箱（与上次存的一样就不重存），再清掉抽屉，
   * 轻提示「已清空，原内容在草稿箱」——误触也找得回来。草稿箱满了 / 写不下：照常提示原因，抽屉不清。
   * 这个浏览器存不了草稿（无痕窗口等）时直接清，提示里不提草稿箱。
   */
  async function clearComposer() {
    if (submitting || clearing) return
    setClearing(true)
    try {
      const canKeep = drafts.available !== false
      if (canKeep) {
        const ok = await autoSaveDraft({ quiet: true, inDrawer: true })
        if (!ok || !mounted.current) return
      }
      resetDraft()
      draftIdRef.current = null
      savedSigRef.current = null
      setDraftId(null)
      setSavedSig(null)
      setResumedDraft(false)
      toast(canKeep ? '已清空，原内容在草稿箱' : '已清空', { id: 'composer-cleared', duration: 2500, position: 'top-center' })
      requestAnimationFrame(() => titleInputRef.current?.focus())
    } finally {
      if (mounted.current) setClearing(false)
    }
  }

  function resetDraft() {
    draftEpochRef.current += 1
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
    setCategory(null)
    setWithSignal(false)
    setPlaceChoice(null)
    setSearched(null)
    setPlaceSearch(false)
    setUpload({ phase: 'idle' })
    setRenderProgress(null)
    uploadedRef.current.clear()
    setViewing(null)
    setPickNote(null)
    setError(null)
    setFieldError(null)
    mention.clear()
    setAutoSaveStatus({ kind: 'idle' })
  }

  /**
   * without：上传失败时点了「去掉这张」，这一次就按去掉它之后的图发（state 要到下一次渲染才更新）。
   * dropImages：图片空间满了，点了「去掉图片，只发文字」。
   */
  /** 发布成功：对应的草稿删掉（DATA §38.4） */
  function dropPublishedDraft() {
    draftEpochRef.current += 1
    const id = draftIdRef.current
    if (id) void deleteDraft(visitorId, id)
    draftIdRef.current = null
    savedSigRef.current = null
    setDraftId(null)
    setSavedSig(null)
    setResumedDraft(false)
  }

  /** 草稿视图里删掉的正好是正在续写的那篇：解除归属，关抽屉时按新内容重新存一篇，不再以为「已存过」（design-v1.1-6 L-5） */
  function onDraftDeleted(id: string) {
    if (id !== draftIdRef.current) return
    draftEpochRef.current += 1
    draftIdRef.current = null
    savedSigRef.current = null
    setDraftId(null)
    setSavedSig(null)
    setResumedDraft(false)
    setAutoSaveStatus({ kind: 'idle' })
  }

  async function publish({ without, dropImages = false }: { without?: string; dropImages?: boolean } = {}) {
    if (submitting) return
    const list = dropImages ? [] : without ? images.filter((image) => image.key !== without) : images
    if (list.some((image) => image.status === 'processing')) {
      setError('图片还在处理，稍等一下')
      return
    }
    if (video?.status === 'processing') {
      setError('视频还在处理，稍等一下')
      return
    }
    const { title: heading, text: body, textLength: bodyLength } = normalizePostText({ title: postTitle, text })
    if (!heading && !body && list.length === 0 && !video) {
      setError('写点什么，或者加一张图、一段视频')
      textRef.current?.focus()
      return
    }
    if (bodyLength > POST_TEXT_MAX) {
      setError(`最多 ${POST_TEXT_MAX} 字`)
      textRef.current?.focus()
      return
    }
    // 内容分区（契约 v1.3-4 §1.2）：手动选了精选视频却没附视频，就地拦下，不走上传
    const postCategory = category ?? defaultPostCategory({ video: video ? 'video' : null, slice })
    if (postCategory === 'video' && !video) {
      setFieldError({ field: 'category', reason: '精选视频分区需要附一段视频' })
      categoryRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
      return
    }
    setError(null)
    setFieldError(null)
    setUpload({ phase: 'idle' })
    submittingRef.current = true
    setSubmitting(true)
    // 点「发布」那一刻的开关：发布中表单上锁，之后不会再变
    const alsoSignal = signalOn
    const mentionIds = mention.selected.map((u) => u.id)
    const mentionPatch = mentionIds.length > 0 ? { mentionIds } : {}
    const ready = list as ReadyImage[]
    try {
      if (remoteMode) {
        if (readyVideo) {
          if (!uploadApiVideo) {
            setError('当前模式暂不支持上传视频')
            return
          }
          const controller = new AbortController()
          apiVideoAbortRef.current = controller
          setVideoUploadLabel('正在上传视频…')
          let uploadedVideo
          try {
            uploadedVideo = await uploadApiVideo(visitorId, readyVideo.blob, readyVideo.contentType, {
              purpose: 'post',
              posterMs: readyVideo.posterMs,
              focalX: readyVideo.focal.x,
              focalY: readyVideo.focal.y,
              signal: controller.signal,
              onPhase: (phase) => {
                if (mounted.current) {
                  setVideoUploadLabel(phase === 'uploading' ? '正在上传视频…' : '视频安全转码中…')
                }
              },
            })
          } catch (failure) {
            if (!mounted.current) return
            if (controller.signal.aborted) {
              setError('已取消上传视频')
              return
            }
            setError(reasonOf(failure, '视频上传失败，请稍后重试'))
            return
          } finally {
            if (apiVideoAbortRef.current === controller) apiVideoAbortRef.current = null
            if (mounted.current) setVideoUploadLabel(null)
          }
          if (!mounted.current) return
          if (!uploadedVideo.ref || !uploadedVideo.posterRef) {
            setError('视频处理未完成，请稍后重试')
            return
          }
          const finalWidth = uploadedVideo.width || readyVideo.width
          const finalHeight = uploadedVideo.height || readyVideo.height
          const post = await data.createPost(visitorId, {
            title: heading || null,
            text: body,
            video: {
              ref: uploadedVideo.ref,
              posterRef: uploadedVideo.posterRef,
              width: finalWidth,
              height: finalHeight,
              durationMs: uploadedVideo.durationMs || readyVideo.durationMs,
              focalX: readyVideo.focal.x,
              focalY: readyVideo.focal.y,
            },
            aspect: aspectChoice ?? closestPostAspect(finalWidth, finalHeight),
            slice,
            category: postCategory,
            ...placeInput,
            ...mentionPatch,
          })
          resetDraft()
          dropPublishedDraft()
          onPublished(post, { savedLocally: true, withSignal: alsoSignal })
          return
        }
        // 远端模式（DATA §29.5）：逐张压小并上传，已传成功的不重传；全部成功后再建帖。一张失败就停在那张
        const uploaded: PostImage[] = []
        for (const [index, image] of ready.entries()) {
          const crop = cropOf(image.key)
          const signature = uploadSignature(image.key, aspect, crop)
          let done = freshUpload(uploadedRef.current.get(signature))
          if (!done) {
            setUpload({ phase: 'uploading', index, total: ready.length })
            try {
              const rendered = await renderCrop(image.blob, crop, aspect, SITE_IMAGE_BUDGET)
              if (!mounted.current) return
              done = await uploadPostImage(visitorId, rendered.blob)
              if (!mounted.current) return
            } catch (failure) {
              if (!mounted.current) return
              const outcome = uploadFailureOf(failure)
              setUpload({ phase: 'failed', key: image.key, index, ...outcome })
              // 出错的那张（带危险色描边）滚进可见区，和下面的提示对上；空间满了与哪张无关，不滚
              if (!outcome.spaceFull)
                requestAnimationFrame(() =>
                  thumbRefs.current.get(image.key)?.scrollIntoView({ block: 'nearest', behavior: smoothScroll() }),
                )
              return
            }
            // 数据层返回的 ref 原样记下、原样放进 createPost（带不带站点前缀都由数据层认）
            uploadedRef.current.set(signature, uploadedNow(done))
          }
          uploaded.push(done)
        }
        setUpload({ phase: 'idle' })
        const post = await data.createPost(visitorId, {
          title: heading || null,
          text: body,
          images: uploaded.map(({ ref, width, height }) => ({ ref, width, height })),
          aspect: ready.length > 0 ? aspect : POST_ASPECT_DEFAULT,
          slice,
          category: postCategory,
          ...placeInput,
          ...mentionPatch,
        })
        resetDraft()
        dropPublishedDraft()
        onPublished(post, { savedLocally: true, withSignal: alsoSignal })
        return
      }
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
          category: postCategory,
          cityId,
          placeId,
          ...mentionPatch,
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
        dropPublishedDraft()
        onPublished(post, { savedLocally: result === 'saved' || persist === false, withSignal: alsoSignal })
        return
      }
      // 按裁剪结果逐张输出（一次只解一张，内存不叠加）；只保存裁剪后的图
      const rendered: (RenderedImage & { key: string })[] = []
      const showProgress = ready.length >= 4
      for (const [i, image] of ready.entries()) {
        if (showProgress) setRenderProgress(`正在处理第 ${i + 1} / ${ready.length} 张…`)
        rendered.push({ key: image.key, ...(await renderCrop(image.blob, cropOf(image.key), aspect)) })
        if (!mounted.current) return
      }
      if (showProgress) setRenderProgress(null)
      // 先建帖，成功后图片和记录一个事务落盘（localPosts.commitLocalPost）：失败了没有要回删的东西
      const post = await data.createPost(visitorId, {
        title: heading || null,
        text: body,
        images: rendered.map(({ key, width, height }) => ({ ref: idbRef(key), width, height })),
        aspect: ready.length > 0 ? aspect : POST_ASPECT_DEFAULT,
        slice,
        category: postCategory,
        cityId,
        placeId,
        ...mentionPatch,
      })
      const result = await commitLocalPost(
        visitorId,
        post,
        rendered.map(({ key, blob }) => ({ key, blob })),
      )
      resetDraft()
      dropPublishedDraft()
      // 抽屉里已经说过「存不下来」的（persist === false）不再提示第二遍
      onPublished(post, { savedLocally: result === 'saved' || persist === false, withSignal: alsoSignal })
    } catch (failure) {
      if (failure instanceof DataError && (failure.field === 'title' || failure.field === 'text')) {
        // 敏感词：原因写在那个输入框下方，焦点放回去改（DATA §25.3）
        const field = failure.field
        setFieldError({ field, reason: failure.reason })
        requestAnimationFrame(() => (field === 'title' ? titleInputRef.current : textRef.current)?.focus())
      } else if (isImagesExpired(failure)) {
        // 图片在服务端过期或被清掉了（code 审查 C-2）：记下的都不算数，下次发布整篇重传；原因写在按钮上方，草稿留着
        uploadedRef.current.clear()
        setError(failure.reason)
      } else if (failure instanceof DataError && failure.field === 'category') {
        // 分区校验（约局返图无近 30 天碰面、精选视频缺视频）：写在分区下方，焦点回到分区胶囊
        setFieldError({ field: 'category', reason: failure.reason })
        requestAnimationFrame(() => categoryRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
      } else if (failure instanceof DataError && failure.field === 'place') {
        // 地点敏感词（DATA §29.1）：写在地点下方，焦点给地点入口去换一个
        setFieldError({ field: 'place', reason: failure.reason })
        requestAnimationFrame(() => placeEntryRef.current?.focus())
      } else if (failure instanceof DataError && failure.code === 'rate_limited' && remoteMode) {
        // 每天上限（DATA §29.3）：明天才能再发，就地写在按钮上方，不用一闪而过的轻提示；草稿原样留着
        setError(failure.reason)
      } else if (failure instanceof DataError && failure.code === 'rate_limited') {
        // 频控：草稿原样留着，过一会儿再发；抽屉开着，提示放顶部不盖住按钮
        toast.error(failure.reason, { id: 'post-rate-limited', position: 'top-center' })
      } else {
        setError(reasonOf(failure, '没发出去，请稍后重试'))
      }
    } finally {
      setRenderProgress(null)
      setSubmitting(false)
    }
  }

  /** 上传失败时去掉出错的那张，接着发剩下的；整篇比例先定下来，免得去掉第一张后别的图换了裁法要重传 */
  function dropFailedImage(key: string) {
    if (submitting) return
    setAspectChoice((prev) => prev ?? aspect)
    removeImage(key)
    void publish({ without: key })
  }

  /** 图片空间满了：草稿里的图全部去掉，只发文字 */
  function dropAllImagesAndPublish() {
    if (submitting) return
    for (const image of imagesRef.current) revokeDraft(image)
    imagesRef.current = []
    setImages([])
    setAspectChoice(null)
    setCrops({})
    setPickNote(null)
    void publish({ dropImages: true })
  }

  /** 失败提示只跟着还在草稿里的那张；那张被删掉了就不再显示 */
  const uploadFailure = upload.phase === 'failed' && images.some((image) => image.key === upload.key) ? upload : null
  /** 怪到某一张图上的失败（描边、读屏「没传上去」只给它）；图片空间满了跟哪张都无关（design A-2） */
  const failedKey = uploadFailure && !uploadFailure.spaceFull ? uploadFailure.key : null
  /** 有没有字可发：图片空间满时，没字就不提供「去掉图片，只发文字」，先引导写几句（design B-1） */
  const hasWords = (() => {
    const normalized = normalizePostText({ title: postTitle, text })
    return Boolean(normalized.title || normalized.text)
  })()

  const note =
    (mode === 'api'
      ? '发出后，广场上的人都能看到。图片会压缩、视频会安全转码后上传。'
      : persist === false
        ? '图片、视频和文字只存在这台设备上，只有你自己看得到。这个浏览器存不下来，刷新后这篇帖子就没了。'
        : '图片、视频和文字只存在这台设备上，只有你自己看得到。') +
    // IndexedDB 用不了（无痕窗口）：没有草稿箱，说一句（DATA §38.4）
    (drafts.available === false ? '这个浏览器也存不了草稿，关掉抽屉写的内容不会留到下次。' : '')
  const composerHasContent = draftHasContent({ title: postTitle, text, imageCount: images.length, hasVideo: video !== null })
  const mediaLocked = images.length > 0 || video !== null

  // 「同时发起信号」（DATA §27.5）：没选切片、该切片已有进行中信号、或已满 3 条时置灰并说明原因
  const signalBlock = slice ? signalGate(slice) : '选个切片才能同时发信号'
  const signalOn = withSignal && signalBlock === null
  const signalSummary =
    signalOn && slice
      ? (() => {
          const { title: heading, text: body } = normalizePostText({ title: postTitle, text })
          const preview = signalPreview({ title: heading || null, text: body, slice, placeId: searched ? null : placeId })
          return [sliceMeta(slice).name, preview.note, preview.placeLabel, '缺 1 人', '30 分钟']
        })()
      : null

  const modalTitle = placeSearch
    ? '选地点'
    : draftList
      ? '草稿'
      : viewedVideo
        ? '视频'
        : viewed && viewed.status === 'ready'
          ? `第 ${viewIndex + 1} / ${images.length} 张`
          : draftId && resumedDraft
            ? '发帖 · 续写草稿'
            : '发帖'

  const modalDescription = placeSearch
    ? `${PLACE_PUBLIC_WARNING}。`
    : draftList
      ? `点一篇接着写。${composerHasContent ? '现在写的这篇会先自动存起来。' : ''}`
      : viewedVideo
        ? canPanVideo(viewedVideo.width, viewedVideo.height, aspect)
          ? '拖动画面，框里的部分就是卡片上的样子。下面选一帧做封面。'
          : '画面正好放下。下面选一帧做封面。'
        : viewed && viewed.status === 'ready'
          ? `${viewIndex === 0 ? '这张是封面。' : ''}拖动调整位置，双指或滚轮缩放。框里的部分就是发出去的样子。`
          : note

  const isSubView = Boolean(placeSearch || draftList || viewedVideo || (viewed && viewed.status === 'ready'))
  const bodyLayout: 'scroll' | 'flex' = placeSearch || viewedVideo || (viewed && viewed.status === 'ready') ? 'flex' : 'scroll'

  const handleBackStep = (): boolean => {
    if (placeSearch) {
      closePlaceSearch()
      return true
    }
    if (draftList) {
      setDraftList(false)
      requestAnimationFrame(() => (draftEntryRef.current ?? titleRef.current)?.focus())
      return true
    }
    if (viewedVideo) {
      closeViewer(viewedVideo.key)
      void refreshVideoThumb()
      return true
    }
    if (viewed && viewed.status === 'ready') {
      closeViewer(viewed.key)
      return true
    }
    return false
  }

  const primaryAction = placeSearch || draftList
    ? null
    : viewedVideo
      ? {
          label: '完成',
          testId: 'composer-video-done',
          onClick: () => {
            closeViewer(viewedVideo.key)
            void refreshVideoThumb()
          },
        }
      : viewed && viewed.status === 'ready'
        ? {
            label: '完成',
            onClick: () => closeViewer(viewed.key),
          }
        : {
            label: upload.phase === 'uploading' ? '正在上传…' : (renderProgress ?? (submitting ? '正在发布…' : '发布')),
            testId: 'composer-publish',
            busy: submitting,
            onClick: () => void publish(),
          }

  const composerFooter = viewedVideo ? (
    <div className="flex items-center justify-start border-t border-line bg-bg px-4 pt-2 pb-[max(10px,env(safe-area-inset-bottom))]">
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
    </div>
  ) : viewed && viewed.status === 'ready' ? (
    <div className="flex items-center justify-start border-t border-line bg-bg px-4 pt-2 pb-[max(10px,env(safe-area-inset-bottom))]">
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
    </div>
  ) : !isSubView ? (
    <div
      data-testid="composer-toolbar"
      className="border-t border-line bg-bg px-3 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))]"
    >
      {error ? (
        <p
          id={ids.error}
          role="alert"
          data-testid="composer-error"
          className="px-1 pb-1.5 text-xs text-danger text-pretty"
        >
          {error}
        </p>
      ) : null}

      {/* site / api 上传的进度（DATA §29.5 / V1.2-6） */}
      {videoUploadLabel ? (
        <div
          role="status"
          data-testid="composer-video-upload-progress"
          className="flex items-center justify-between gap-2 px-1 pb-1.5 text-xs text-text-secondary"
        >
          <span className="flex items-center gap-2">
            <LoaderCircle size={14} strokeWidth={1.5} className="animate-spin motion-reduce:animate-none" aria-hidden />
            {videoUploadLabel}
          </span>
          <button
            type="button"
            onClick={() => apiVideoAbortRef.current?.abort()}
            className="focus-ring cursor-pointer rounded-card px-2 py-1 text-xs text-text-secondary hover:text-text"
          >
            取消
          </button>
        </div>
      ) : null}
      {upload.phase === 'uploading' ? (
        <p
          role="status"
          data-testid="composer-upload-progress"
          className="flex items-center gap-2 px-1 pb-1.5 text-xs text-text-secondary tnum"
        >
          <LoaderCircle size={14} strokeWidth={1.5} className="animate-spin motion-reduce:animate-none" aria-hidden />
          正在上传第 {upload.index + 1}/共 {upload.total} 张
        </p>
      ) : null}
      {uploadFailure ? (
        <UploadFailedNotice
          title={uploadFailure.spaceFull ? '图片传不上去' : `第 ${uploadFailure.index + 1} 张没传上去`}
          reason={uploadFailure.reason}
          network={uploadFailure.retryable || uploadFailure.spaceFull}
          onRetry={uploadFailure.retryable ? () => void publish() : undefined}
          onDrop={
            !uploadFailure.spaceFull
              ? { label: '去掉这张', run: () => dropFailedImage(uploadFailure.key) }
              : hasWords
                ? { label: '去掉图片，只发文字', run: dropAllImagesAndPublish }
                : // 没有字可发：不先丢图，焦点给正文框去写几句，写了按钮就换成「去掉图片，只发文字」
                  { label: '先写几句话', run: () => textRef.current?.focus() }
          }
        />
      ) : null}

      {mention.tray}
      {emoji.panel ? <div className="mb-1.5">{emoji.panel}</div> : null}
      {/* design-v1.4-6b H-1：自动存草稿轻字状态与「清空 / 草稿 N」独立一行（375px 下零横向溢出且全员保住 44px 热区） */}
      {(hasDraftableNow && autoSaveStatus.kind !== 'idle') || (composerHasContent && !submitting) || (drafts.available && drafts.count > 0) ? (
        <div className="flex min-h-9 items-center justify-between gap-2 pb-1">
          <div className="min-w-0 flex-1">
            {hasDraftableNow && autoSaveStatus.kind !== 'idle' ? (
              <p
                role="status"
                aria-live="polite"
                data-testid="composer-autosave-status"
                data-state={autoSaveStatus.kind}
                className={cx(
                  'truncate px-1 text-xs tnum',
                  autoSaveStatus.kind === 'error' ? 'text-danger' : 'text-text-secondary',
                )}
              >
                {autoSaveStatus.kind === 'saving' ? '正在自动保存草稿…' : autoSaveStatus.label}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {composerHasContent && !submitting ? (
              <Button
                variant="text"
                className="h-9! px-3 text-xs!"
                data-testid="composer-clear"
                aria-disabled={clearing || undefined}
                onClick={() => void clearComposer()}
              >
                清空
              </Button>
            ) : null}
            {drafts.available && drafts.count > 0 ? (
              <Button
                ref={draftEntryRef}
                variant="secondary"
                className="relative h-9! gap-1 rounded-full! px-3 text-xs! after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']"
                data-testid="composer-drafts"
                aria-label={`草稿，${drafts.count} 篇`}
                onClick={() => {
                  if (submitting) return
                  setDraftList(true)
                }}
              >
                <FilePen size={14} strokeWidth={1.5} aria-hidden />
                草稿 <span className="tnum">{drafts.count}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 创作工具条：快捷加图/视频/表情/@/地点（5 枚 44×44 shrink-0 图标，320px+ 零溢出） */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          data-testid="composer-tool-image"
          aria-label="添加图片"
          disabled={submitting || video !== null || images.length >= POST_IMAGES_MAX}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!submitting) inputRef.current?.click()
          }}
          className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[color,background-color,transform] duration-press ease-soft hover:bg-subtle hover:text-text active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40"
        >
          <ImagePlus size={20} strokeWidth={1.5} aria-hidden />
        </button>
        {videoDisabled ? null : (
          <button
            type="button"
            data-testid="composer-tool-video"
            aria-label="添加视频"
            disabled={submitting || images.length > 0 || video !== null}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (!submitting) videoInputRef.current?.click()
            }}
            className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[color,background-color,transform] duration-press ease-soft hover:bg-subtle hover:text-text active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40"
          >
            <Video size={20} strokeWidth={1.5} aria-hidden />
          </button>
        )}
        {emoji.button}
        {mention.triggerButton}
        <button
          type="button"
          data-testid="composer-tool-place"
          aria-label="选择地点"
          disabled={submitting}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (submitting) return
            if (remoteMode) openPlaceSearch()
            else placeSectionRef.current?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() })
          }}
          className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[color,background-color,transform] duration-press ease-soft hover:bg-subtle hover:text-text active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40"
        >
          <MapPin size={20} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
    </div>
  ) : undefined

  return (
    <FormModal
      open={open}
      onClose={() => handleOpenChange(false)}
      title={modalTitle}
      description={modalDescription}
      descriptionTestId={!isSubView ? 'composer-note' : undefined}
      titleRef={titleRef}
      cancelLabel={isSubView ? '返回发帖' : '收起'}
      cancelAsBack={isSubView}
      cancelTestId={draftList ? 'composer-drafts-back' : !isSubView ? 'composer-close' : undefined}
      onBackStep={isSubView ? handleBackStep : undefined}
      primaryAction={primaryAction}
      busy={submitting}
      bodyLayout={bodyLayout}
      footer={composerFooter}
      fallbackFocus={closeFocusTarget}
      preferFallbackFocus={Boolean(closeFocusTarget)}
      focusKey="composer"
      testId="post-composer"
    >
      {placeSearch ? (
        /* 复用选位置的主体（DATA §29.5）：内置地点边输边筛，「搜索更多地点」点了或回车才查高德；发帖用不上定位 */
        <div data-testid="composer-place-search-view" className="flex min-h-0 flex-1 flex-col">
          <PlacePickerBody
            currentPlaceId={searched ? null : placeId}
            currentCityId={cityId}
            recentPlaceIds={[]}
            onPick={pickBuiltinPlace}
            searchMore={(query) => {
              const cityName = cityId ? findCity(cityId)?.name : undefined
              return data.searchPlaces(visitorId, query, cityName ? { city: cityName } : undefined)
            }}
            onPickHit={pickSearchedPlace}
            currentSearchedLabel={searched ? searchedLabel(searched) : undefined}
          />
        </div>
      ) : draftList ? (
        <div data-testid="composer-drafts-view">
          <DraftList
            visitorId={visitorId}
            busyId={openingDraft}
            onPick={(id) => void continueDraft(id)}
            onDeleted={onDraftDeleted}
            emptyHint="写到一半关掉发帖页面，会自动存在这里。"
          />
        </div>
      ) : viewedVideo ? (
        <div data-scroll-root="" data-testid="composer-video-scroll" className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
          <div
            className="flex items-center justify-center"
            style={{ height: 'min(43dvh, 400px, calc((100vw - 32px) * 4 / 3))' }}
          >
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
          </div>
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
          <div className="mt-3">
            <PosterSlider
              value={viewedVideo.posterMs}
              max={posterMaxMs(viewedVideo.durationMs)}
              onChange={changePoster}
            />
          </div>
        </div>
      ) : viewed && viewed.status === 'ready' ? (
        /* pt-1：给裁剪框的键盘焦点环（2px 偏移 + 2px 环）留出上边，不被滚动容器裁掉 */
        <div data-scroll-root="" data-testid="composer-single-scroll" className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
          <div
            className="flex items-center justify-center"
            style={{ height: 'min(44dvh, 400px, calc((100vw - 32px) * 4 / 3))' }}
          >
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
          </div>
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
      ) : (
        /* 发布中整张表单上锁：删图、换比例、加图、进单张视图、打字都不行，发出去的就是点「发布」那一刻看到的 */
        <div
          inert={submitting}
          aria-busy={submitting || undefined}
          data-testid="composer-form"
          className={cx('transition-opacity duration-micro ease-soft', submitting && 'opacity-60')}
        >
          <FieldLabel id={ids.images} aside={images.length > 0 ? `${images.length} / ${POST_IMAGES_MAX}` : null}>
            {videoDisabled ? '图片' : '图片或视频'}
          </FieldLabel>
          <ul aria-labelledby={ids.images} data-testid="composer-images" className="grid grid-cols-4 gap-2 md:grid-cols-5">
            {images.map((image, index) => (
              <li
                key={image.key}
                data-upload-failed={failedKey === image.key || undefined}
                className={cx(
                  'relative rounded-card',
                  // 没传上去的那张：危险色描边，和下面的失败提示对应
                  failedKey === image.key && 'ring-2 ring-danger ring-offset-2 ring-offset-bg',
                )}
                style={{ aspectRatio: ASPECT_CSS[aspect] }}
              >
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
                      aria-label={`第 ${index + 1} 张${index === 0 ? '（封面）' : ''}${failedKey === image.key ? '，没传上去' : ''}，裁剪、调整顺序或删除`}
                      // scroll-my-2：上传失败滚进可见区时，危险色描边不被滚动容器裁掉
                      className={cx('focus-ring relative block size-full scroll-my-2 cursor-pointer overflow-hidden rounded-card bg-subtle', press)}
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
                        if (submitting || !video.browserPlayable) return
                        setViewing(video.key)
                      }}
                      aria-label={
                        video.browserPlayable
                          ? `视频，${spokenDuration(video.durationMs)}，调整画面、选封面或删除`
                          : `待云端转码视频 ${video.fileName}`
                      }
                      className={cx(
                        'focus-ring relative block size-full overflow-hidden rounded-card bg-subtle',
                        video.browserPlayable ? cx('cursor-pointer', press) : 'cursor-default',
                      )}
                    >
                      {video.thumb ? (
                        <>
                          <img
                            src={video.thumb.url}
                            alt=""
                            draggable={false}
                            className="absolute inset-0 size-full object-cover select-none"
                            style={{ objectPosition: focalPosition(video.focal.x, video.focal.y) }}
                          />
                          <MediaBadge className="absolute bottom-1.5 left-1.5 gap-1 pl-1.5 tnum">
                            <Play size={10} strokeWidth={0} fill="currentColor" aria-hidden />
                            {formatDuration(video.durationMs)}
                          </MediaBadge>
                        </>
                      ) : (
                        <span className="flex size-full flex-col items-center justify-center gap-1.5 px-2 text-center text-text-secondary">
                          <Video size={22} strokeWidth={1.5} aria-hidden />
                          <span className="max-w-full truncate text-[11px] font-medium text-text">
                            {video.fileName || '已选视频'}
                          </span>
                          <span className="text-[10px] text-text-secondary">发布时云端转码</span>
                        </span>
                      )}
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
            {/* site 模式不开放视频入口；local 与 api 模式开放（DATA §29.5 / V1.2-6） */}
            {video || videoDisabled ? null : (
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
          {videoDisabled ? null : (
            <input
              ref={videoInputRef}
              id={ids.videoFile}
              name="post-video"
              type="file"
              accept={VIDEO_ACCEPT}
              tabIndex={-1}
              aria-hidden
              data-testid="composer-video-file"
              onChange={onPickVideo}
              className="sr-only"
            />
          )}
          <input
            ref={inputRef}
            id={ids.imageFile}
            name="post-images"
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            tabIndex={-1}
            aria-hidden
            data-testid="composer-file"
            onChange={onPick}
            className="sr-only"
          />
          {mediaLocked && !videoDisabled ? (
            <p id={ids.mediaNote} data-testid="composer-media-note" className="mt-2 px-1 text-xs text-text-secondary text-pretty">
              图片和视频只能选一种
            </p>
          ) : null}
          {firstReady || readyVideo ? (
            <div className="mt-3 flex items-center justify-between gap-3">
              <AspectSwitch value={aspect} onChange={changeAspect} label={readyVideo ? '画面比例' : undefined} />
              <p className="min-w-0 text-xs text-text-secondary text-pretty">
                {readyVideo
                  ? readyVideo.browserPlayable
                    ? '点视频可以调画面、选封面'
                    : '发布时将自动云端转码并生成封面'
                  : '点图片可以裁剪、排序'}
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
                <span aria-hidden>
                  {titleLength} / {POST_TITLE_MAX}
                </span>
                <span className="sr-only">
                  已写 {titleLength} 字，最多 {POST_TITLE_MAX} 字
                </span>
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
                  <span aria-hidden>
                    {length} / {POST_TEXT_MAX}
                  </span>
                  <span className="sr-only">
                    已写 {length} 字，最多 {POST_TEXT_MAX} 字
                  </span>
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
            enterKeyHint="enter"
            readOnly={submitting}
            onChange={(event) => {
              if (submitting) return
              mention.handleTextChange(event.target.value, event.target.selectionStart)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && mention.open) {
                event.preventDefault()
                event.stopPropagation()
                mention.close()
              }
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

          <FieldLabel id={ids.category} className="mt-6">
            内容分区
          </FieldLabel>
          <div ref={categoryRef}>
            <CategoryChips
              value={effectiveCategory}
              onChange={(next) => {
                setCategory(next)
                if (fieldError?.field === 'category') setFieldError(null)
              }}
              withAll={false}
              label="内容分区"
              wrap
              testId="composer-categories"
            />
          </div>
          {fieldError?.field === 'category' ? (
            <FieldError id={`${ids.category}-error`} testId="composer-category-error">
              {fieldError.reason}
            </FieldError>
          ) : (
            <p className="mt-1 text-xs text-text-secondary text-pretty" data-testid="composer-category-hint">
              {category === null
                ? '按内容自动归类，可以改。'
                : effectiveCategory === 'meetup'
                  ? '约局返图需要你近 30 天有过一次线下碰面。'
                  : effectiveCategory === 'video'
                    ? '精选视频需要附一段视频。'
                    : '换分区不影响谁能看到这篇。'}
            </p>
          )}

          <FieldLabel id={ids.slice} className="mt-6">
            信号切片（选填）
          </FieldLabel>
          <SliceChips
            value={slice}
            onChange={setSlice}
            allLabel="不选"
            label="信号切片（选填）"
            withIcons
            wrap
            testId="composer-slices"
          />

          <div ref={placeSectionRef}>
            <FieldLabel id={ids.place} className="mt-6">
              地点（选填）
            </FieldLabel>
            {searched ? (
              // 搜到的地点（site 模式）：一行名字 + 地址，「换一个」回到搜索，叉号不用它（回到城市与内置地点）
              <div
                role="group"
                aria-labelledby={ids.place}
                aria-describedby={ids.placeNote}
                data-testid="composer-place-searched"
                className={cx(
                  'state-in flex items-center gap-1 rounded-card bg-subtle py-1 pl-3',
                  fieldError?.field === 'place' && 'shadow-[inset_0_0_0_1.5px_var(--danger)]',
                )}
              >
                <div className="min-w-0 flex-1 py-1.5">
                  {/* 店名可能很长：最多两行，超出省略（design 审查） */}
                  <p className="line-clamp-2 text-sm break-words text-pretty">{searchedLabel(searched)}</p>
                  {searched.detail ? (
                    <p className="mt-0.5 truncate text-xs text-text-secondary">{searched.detail}</p>
                  ) : null}
                </div>
                <Button
                  ref={placeEntryRef}
                  variant="plain"
                  className="shrink-0 px-3"
                  data-testid="composer-place-change"
                  onClick={openPlaceSearch}
                >
                  换一个
                </Button>
                <button
                  type="button"
                  aria-label="不用这个地点"
                  data-testid="composer-place-clear"
                  onClick={clearSearchedPlace}
                  className={cx(
                    'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary',
                    press,
                  )}
                >
                  <X size={18} strokeWidth={1.5} aria-hidden />
                </button>
              </div>
            ) : (
              <>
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
                {remoteMode ? (
                  // 内置城市与地点之外（DATA §29.5、v1.2-3）：site 与 api 模式进「选地点」视图搜高德；发帖只存名称与城市、零坐标
                  <button
                    ref={placeEntryRef}
                    type="button"
                    data-testid="composer-place-search"
                    onClick={openPlaceSearch}
                    className={cx(
                      'focus-ring mt-2 flex h-11 w-full cursor-pointer items-center gap-3 rounded-card bg-subtle px-3 text-left text-sm',
                      press,
                    )}
                  >
                    <Search size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                    <span className="shrink-0">搜索更多地点</span>
                    <span className="min-w-0 flex-1 truncate text-right text-xs text-text-secondary">任意城市、店名都能搜</span>
                  </button>
                ) : null}
              </>
            )}
            {fieldError?.field === 'place' ? (
              <FieldError id={`${ids.place}-error`} testId="composer-place-error">
                {fieldError.reason}
              </FieldError>
            ) : null}
            {/* 选中搜到的地点时换成提醒（DATA §29.5）；role=status 让读屏在切换时念一遍 */}
            <p
              id={ids.placeNote}
              role="status"
              data-testid="composer-place-note"
              className="mt-2 px-1 text-xs text-text-secondary text-pretty"
            >
              {searched ? (
                <span data-testid="composer-place-warning" className="font-medium text-text">
                  {PLACE_PUBLIC_WARNING}。
                </span>
              ) : (
                '别人只看到城市和地点的名字，不显示距离和位置。'
              )}
            </p>
          </div>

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
      )}
    </FormModal>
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

export function FieldLabel({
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
  const selectId = useId()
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
        id={selectId}
        name={testId}
        aria-label={label}
        data-testid={testId}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="absolute inset-0 size-full cursor-pointer appearance-none text-base opacity-0 outline-none disabled:cursor-default"
      >
        {children}
      </select>
    </label>
  )
}

/**
 * 上传失败的一条提示（DATA §29.5）：标题（「第 n 张没传上去」，空间满了是「图片传不上去」）与原因各占一行，
 * 给「去掉这张」与「重试」（网络类才有重试）。与地点搜索失败的提示条同规格：中性底 + 描边，原因不用危险色。
 * 图标：网络类与空间满用 CloudOff，图片本身的问题（太大、格式、带位置信息）用 ImageOff（design A-4）。
 */
function UploadFailedNotice({
  title,
  reason,
  network,
  onRetry,
  onDrop,
}: {
  title: string
  reason: string
  network: boolean
  onRetry?: () => void
  onDrop: { label: string; run: () => void }
}) {
  const Icon = network ? CloudOff : ImageOff
  return (
    // 标题、原因分两行（不在词中间断开，design A-1）；放不下时按钮折到下一行靠右
    <div
      role="alert"
      data-testid="composer-upload-failed"
      className="state-in mx-4 mt-2 flex shrink-0 flex-wrap items-center gap-x-1 rounded-card border border-line bg-surface py-1 pr-1 pl-3"
    >
      <p className="flex min-w-[min(100%,14em)] flex-1 items-center gap-2 py-2 text-xs">
        <Icon size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
        <span className="min-w-0">
          <span className="block font-medium tnum" data-testid="composer-upload-failed-title">
            {title}
          </span>
          <span className="mt-0.5 block text-text-secondary text-pretty">{reason}</span>
        </span>
      </p>
      <span className="ml-auto flex shrink-0">
        <Button variant="text" className="px-3" data-testid="composer-upload-drop" onClick={onDrop.run}>
          {onDrop.label}
        </Button>
        {onRetry ? (
          <Button variant="plain" className="px-3" data-testid="composer-upload-retry" onClick={onRetry}>
            重试
          </Button>
        ) : null}
      </span>
    </div>
  )
}

/** 字段下方的内联错误（敏感词）：13px 危险色，与发起抽屉的字段错误同一写法 */
export function FieldError({ id, testId, children }: { id: string; testId: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" data-testid={testId} className="state-in mt-2 px-1 text-xs text-danger text-pretty">
      {children}
    </p>
  )
}
