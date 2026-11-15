import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ImagePlus, LoaderCircle, X } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import { DataError, POST_IMAGES_MAX, POST_TEXT_MAX, data, type PostView, type SliceKey } from '@/data'
import { newId } from '@/lib/id'
import { CITIES, findCity, placesInCity, type PlaceKind } from '@/lib/places'
import { IMAGE_ACCEPT, ImagePickError, compressImage } from '@/app/plaza/compress'
import { canPersistLocally, idbRef } from '@/app/plaza/localMedia'
import { commitLocalPost } from '@/app/plaza/localPosts'
import { MediaBadge } from '@/app/plaza/PostCard'
import { SliceChips } from '@/app/plaza/PlazaFilters'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

type DraftImage =
  | { key: string; status: 'processing' }
  | { key: string; status: 'ready'; blob: Blob; width: number; height: number; url: string }
type ReadyImage = Extract<DraftImage, { status: 'ready' }>

const KIND_LABEL: Record<PlaceKind, string> = { district: '商圈', campus: '高校', landmark: '地标' }
const KINDS: readonly PlaceKind[] = ['district', 'campus', 'landmark']

function textLength(text: string) {
  return [...text].length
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
  const ids = { images: useId(), text: useId(), textCount: useId(), slice: useId(), error: useId(), place: useId() }
  const titleRef = useRef<HTMLHeadingElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const thumbRefs = useRef(new Map<string, HTMLButtonElement>())
  const moveNextRef = useRef<HTMLButtonElement>(null)

  const [images, setImages] = useState<DraftImage[]>([])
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
      for (const image of imagesRef.current) if (image.status === 'ready') URL.revokeObjectURL(image.url)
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

  const length = textLength(text)
  const tooLong = length > POST_TEXT_MAX
  const viewIndex = viewing ? images.findIndex((image) => image.key === viewing) : -1
  const viewed = viewIndex >= 0 ? images[viewIndex] : undefined

  async function addFiles(files: File[]) {
    if (files.length === 0) return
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
        const compressed = await compressImage(file)
        if (!mounted.current) return
        const url = URL.createObjectURL(compressed.blob)
        setImages((prev) =>
          prev.map((image) => (image.key === slot.key ? { key: slot.key, status: 'ready', url, ...compressed } : image)),
        )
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

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    // 清空，同一张图删掉后还能再选
    event.target.value = ''
    void addFiles(files)
  }

  function removeImage(key: string) {
    setImages((prev) => {
      const target = prev.find((image) => image.key === key)
      if (target?.status === 'ready') URL.revokeObjectURL(target.url)
      return prev.filter((image) => image.key !== key)
    })
    setPickNote(null)
  }

  function moveImage(key: string, to: number) {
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
    for (const image of images) if (image.status === 'ready') URL.revokeObjectURL(image.url)
    setImages([])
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
    if (!body && images.length === 0) {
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
      // 先建帖，成功后图片和记录一个事务落盘（localPosts.commitLocalPost）：失败了没有要回删的东西
      const post = await data.createPost(visitorId, {
        text: body,
        images: ready.map(({ key, width, height }) => ({ ref: idbRef(key), width, height })),
        slice,
        cityId,
        placeId,
      })
      const saved = await commitLocalPost(
        visitorId,
        post,
        ready.map(({ key, blob }) => ({ key, blob })),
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
                  <Drawer.Description className="mt-1 text-xs text-text-secondary">
                    {viewIndex === 0 ? '这张是封面，会显示在广场的卡片上。' : '调整这张图的位置，或者删掉它。'}
                  </Drawer.Description>
                </div>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <div className="flex h-[min(48dvh,360px)] items-center justify-center overflow-hidden rounded-card bg-subtle">
                  <img
                    src={viewed.url}
                    alt={`第 ${viewIndex + 1} 张图的预览`}
                    data-testid="composer-preview"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    aria-disabled={viewIndex === 0}
                    data-testid="composer-move-prev"
                    className="gap-1 aria-disabled:opacity-40"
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
                    className="gap-1 aria-disabled:opacity-40"
                    onClick={() => viewIndex < images.length - 1 && moveImage(viewed.key, viewIndex + 1)}
                  >
                    往后挪
                    <ChevronRight size={18} strokeWidth={1.5} aria-hidden />
                  </Button>
                </div>
                {viewIndex > 0 ? (
                  <Button
                    variant="secondary"
                    data-testid="composer-set-cover"
                    className="mt-2 w-full"
                    onClick={() => {
                      // 这个按钮在第一张时不显示，焦点先交给相邻的「往后挪」
                      moveImage(viewed.key, 0)
                      requestAnimationFrame(() => moveNextRef.current?.focus())
                    }}
                  >
                    设为封面
                  </Button>
                ) : null}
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

              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <FieldLabel id={ids.images} aside={`${images.length} / ${POST_IMAGES_MAX}`}>
                  图片
                </FieldLabel>
                <ul aria-labelledby={ids.images} data-testid="composer-images" className="grid grid-cols-4 gap-2 md:grid-cols-6">
                  {images.map((image, index) => (
                    <li key={image.key} className="relative aspect-square">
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
                              setMoveNote('')
                              setViewing(image.key)
                            }}
                            aria-label={`第 ${index + 1} 张${index === 0 ? '（封面）' : ''}，调整顺序或删除`}
                            className={cx('focus-ring relative block size-full cursor-pointer overflow-hidden rounded-card bg-subtle', press)}
                          >
                            <img src={image.url} alt="" draggable={false} className="size-full object-cover" />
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
                    <li className="aspect-square">
                      <button
                        ref={addRef}
                        type="button"
                        data-testid="composer-add-image"
                        onClick={() => inputRef.current?.click()}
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
                {pickNote ? (
                  <p role="status" data-testid="composer-pick-note" className="mt-2 px-1 text-xs text-text-secondary text-pretty">
                    {pickNote}
                  </p>
                ) : null}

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
                  onChange={(event) => {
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
