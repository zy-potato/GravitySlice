import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ImagePlus, LoaderCircle, X } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import {
  DataError,
  POST_ASPECT_DEFAULT,
  POST_IMAGES_MAX,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  closestPostAspect,
  data,
  type PostAspect,
  type PostView,
  type SliceKey,
} from '@/data'
import { newId } from '@/lib/id'
import { CITIES, findCity, placesInCity, type PlaceKind } from '@/lib/places'
import { IMAGE_ACCEPT, ImagePickError, prepareImage, renderCrop, type RenderedImage } from '@/app/plaza/compress'
import { CROP_DEFAULT, isDefaultCrop, sameCrop, type Crop } from '@/app/plaza/crop'
import { AspectSwitch, CropEditor, CroppedImage } from '@/app/plaza/CropEditor'
import { ASPECT_CSS } from '@/app/plaza/postLayout'
import { canPersistLocally, idbRef } from '@/app/plaza/localMedia'
import { commitLocalPost } from '@/app/plaza/localPosts'
import { MediaBadge } from '@/app/plaza/PostCard'
import { SliceChips } from '@/app/plaza/PlazaFilters'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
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

const KIND_LABEL: Record<PlaceKind, string> = { district: '商圈', campus: '高校', landmark: '地标' }
const KINDS: readonly PlaceKind[] = ['district', 'campus', 'landmark']

function textLength(text: string) {
  return [...text].length
}

/** 标题按字（码点）截到上限，与数据层同一口径；不切开代理对 */
function clipTitle(value: string) {
  return [...value].slice(0, POST_TITLE_MAX).join('')
}

function reasonOf(error: unknown, fallback: string): string {
  if (error instanceof DataError) return error.reason
  if (error instanceof ImagePickError) return error.reason
  return fallback
}

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/**
 * 发帖抽屉（DATA §20.5，DESIGN §8 发帖）：点「发帖」→ 加图 → 发布，三步上墙；纯文字也能发。
 * 图片在浏览器里压缩（compress.ts），点缩略图进单张视图调整顺序或删除；配文、话题、地点都在同一屏。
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
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  visitorId: string
  /** 地点缺省只写城市：当前原点所在城市；没有则不附地点 */
  defaultCityId: string | null
  /** savedLocally 为 false：说好会保留、却没写进本机库（配额满等），刷新后这篇就没了，由页面提示一句 */
  onPublished: (post: PostView, result: { savedLocally: boolean }) => void
  /** 关闭时把焦点交给谁（发布成功后是新帖子的卡片）；返回 null 则还给打开前的元素 */
  closeFocusTarget?: () => HTMLElement | null
}) {
  const returnFocus = useReturnFocus(open)
  const ids = { images: useId(), title: useId(), titleCount: useId(), text: useId(), textCount: useId(), slice: useId(), error: useId(), place: useId() }
  const titleRef = useRef<HTMLHeadingElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  /** 输入法组字中：不截断，组字结束后再裁到上限（DATA §22.3） */
  const composingTitle = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const thumbRefs = useRef(new Map<string, HTMLButtonElement>())
  const moveNextRef = useRef<HTMLButtonElement>(null)

  const [images, setImages] = useState<DraftImage[]>([])
  const [postTitle, setPostTitle] = useState('')
  const [text, setText] = useState('')
  const [slice, setSlice] = useState<SliceKey | null>(null)
  /** null = 还没动过地点，跟着缺省城市走 */
  const [placeChoice, setPlaceChoice] = useState<{ cityId: string | null; placeId: string | null } | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [pickNote, setPickNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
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
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      for (const image of imagesRef.current) revokeDraft(image)
    }
  }, [])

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

  const titleLength = textLength(postTitle)
  const length = textLength(text)
  const tooLong = length > POST_TEXT_MAX
  const viewIndex = viewing ? images.findIndex((image) => image.key === viewing) : -1
  const viewed = viewIndex >= 0 ? images[viewIndex] : undefined
  const firstReady = images.find((image): image is ReadyImage => image.status === 'ready')
  const aspect: PostAspect =
    aspectChoice ?? (firstReady ? closestPostAspect(firstReady.width, firstReady.height) : POST_ASPECT_DEFAULT)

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
    if (composingTitle.current || textLength(value) <= POST_TITLE_MAX) setPostTitle(value)
    else setPostTitle((prev) => (textLength(prev) === POST_TITLE_MAX ? prev : clipTitle(value)))
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    // 清空，同一张图删掉后还能再选
    event.target.value = ''
    void addFiles(files)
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
    setAspectChoice(null)
    setCrops({})
    setPostTitle('')
    setText('')
    setSlice(null)
    setPlaceChoice(null)
    setViewing(null)
    setPickNote(null)
    setError(null)
  }

  async function publish() {
    if (submitting) return
    if (images.some((image) => image.status === 'processing')) {
      setError('图片还在处理，稍等一下')
      return
    }
    const body = text.trim()
    const heading = postTitle.trim()
    if (!heading && !body && images.length === 0) {
      setError('写点什么，或者加一张图')
      textRef.current?.focus()
      return
    }
    if (textLength(body) > POST_TEXT_MAX) {
      setError(`最多 ${POST_TEXT_MAX} 字`)
      textRef.current?.focus()
      return
    }
    setError(null)
    setSubmitting(true)
    const ready = images as ReadyImage[]
    try {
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
      const saved = await commitLocalPost(
        visitorId,
        post,
        rendered.map(({ key, blob }) => ({ key, blob })),
      )
      resetDraft()
      // 抽屉里已经说过「存不下来」的（persist === false）不再提示第二遍
      onPublished(post, { savedLocally: saved || persist === false })
    } catch (failure) {
      setError(reasonOf(failure, '没发出去，请稍后重试'))
    } finally {
      setSubmitting(false)
    }
  }

  const note =
    persist === false
      ? '图片和文字只存在这台设备上，只有你自己看得到。这个浏览器存不下来，刷新后这篇帖子就没了。'
      : '图片和文字只存在这台设备上，只有你自己看得到。'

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

          {viewed && viewed.status === 'ready' ? (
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
                <FieldLabel id={ids.images} aside={`${images.length} / ${POST_IMAGES_MAX}`}>
                  图片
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
                  {images.length < POST_IMAGES_MAX ? (
                    <li style={{ aspectRatio: ASPECT_CSS[aspect] }}>
                      <button
                        ref={addRef}
                        type="button"
                        data-testid="composer-add-image"
                        onClick={() => {
                          if (!submitting) inputRef.current?.click()
                        }}
                        className={cx(
                          'focus-ring flex size-full cursor-pointer flex-col items-center justify-center gap-1 rounded-card border border-dashed border-line-strong text-text-secondary hover:text-text',
                          press,
                        )}
                      >
                        <ImagePlus size={20} strokeWidth={1.5} aria-hidden />
                        <span className="text-xs">加图</span>
                      </button>
                    </li>
                  ) : null}
                </ul>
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
                {firstReady ? (
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <AspectSwitch value={aspect} onChange={changeAspect} />
                    <p className="min-w-0 text-xs text-text-secondary text-pretty">点图片可以裁剪、排序</p>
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
                  aria-describedby={error ? `${ids.titleCount} ${ids.error}` : ids.titleCount}
                  className="focus-ring block h-11 w-full rounded-card bg-subtle px-3 text-base outline-none placeholder:text-text-secondary"
                />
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
                  }}
                  placeholder="现在在做什么？在哪、和谁、感觉怎么样"
                  aria-invalid={tooLong || undefined}
                  aria-describedby={error ? ids.error : undefined}
                  className={cx(
                    'focus-ring block w-full resize-none rounded-card bg-subtle px-3 py-2.5 text-base outline-none placeholder:text-text-secondary',
                    tooLong && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                  )}
                />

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
