import { useEffect, useId, useRef, useState } from 'react'
import { MapPin, Pencil, Play } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DataError,
  POST_EDIT_MAX,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  data,
  normalizePostText,
  type EditPostInput,
  type PostImage,
  type PostView,
  type PostCategory,
  type SliceKey,
} from '@/data'
import { CategoryChips, SliceChips } from '@/app/plaza/PlazaFilters'
import { FieldError, FieldLabel } from '@/app/plaza/PostComposer'
import { MediaBadge } from '@/app/plaza/PostCard'
import { PostPicture } from '@/app/plaza/PostPicture'
import { focalPosition, formatDuration } from '@/app/plaza/postLayout'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useGsEmojiPicker } from '@/components/useGsEmojiPicker'
import { useReturnFocus } from '@/components/useReturnFocus'

/** 编辑窗口说明（DATA §38.5）：「24 小时内可编辑，还能改 N 次」 */
function editWindowNote(post: Pick<PostView, 'editsLeft'>): string {
  return `24 小时内可编辑，还能改 ${post.editsLeft ?? 0} 次`
}

/** 与 --transition-duration-sheet-out 一致，再留一点余量（改抽屉退场时长时同步这里） */
const SHEET_OUT_MS = 240

/**
 * conflict 的就地说明（design-v1.1-6 L-2）：数据层 reason 是规则口吻（「最多编辑 5 次」），界面上改成结果口吻。
 * 认不出的原因原样给出。
 */
function editConflictText(reason: string): string {
  if (reason.includes('24 小时')) return '发出超过 24 小时，不能再改了'
  if (reason.includes('次')) return `这篇已经改过 ${POST_EDIT_MAX} 次，不能再改了`
  return reason
}

function clipTitle(value: string) {
  return [...value].slice(0, POST_TITLE_MAX).join('')
}

/**
 * 作者帖子详情的「更多」（DATA §38.5）：只在 editableUntil 不为 null 时出现，目前只有「编辑」一项。
 * 点「编辑」先收起本抽屉，等退场（--transition-duration-sheet-out 220ms）走完再打开编辑抽屉，两个抽屉不同时在屏上滑。
 * （vaul 的 onAnimationEnd 只在它自己关抽屉时触发，受控关闭不触发，所以这里自己计时。）
 * 收起时照常把焦点还给「更多」（design-v1.1-6 M-1）：编辑抽屉打开那一刻记下的就是它，关上后再还回来。
 */
export function OwnPostMoreSheet({
  open,
  onOpenChange,
  post,
  onEdit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  post: PostView
  onEdit: () => void
}) {
  const returnFocus = useReturnFocus(open)
  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          data-testid="post-own-more-sheet"
          onCloseAutoFocus={returnFocus}
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title className="text-base font-semibold">这篇帖子</Drawer.Title>
            <Drawer.Description className="sr-only">可以对自己的帖子做的操作</Drawer.Description>
          </header>
          <div className="px-4 pb-[calc(16px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
            <div className="overflow-hidden rounded-card bg-surface">
              <button
                type="button"
                data-testid="post-more-edit"
                onClick={() => {
                  onOpenChange(false)
                  setTimeout(onEdit, SHEET_OUT_MS)
                }}
                className="focus-ring-inset flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
              >
                <Pencil size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">编辑</span>
                  <span className="block text-xs text-text-secondary tnum">{editWindowNote(post)}</span>
                </span>
              </button>
            </div>
            <Button variant="secondary" className="mt-3 w-full" onClick={() => onOpenChange(false)}>
              取消
            </Button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}

/**
 * 编辑帖子（DATA §38.5，DESIGN §14.2 编辑态）：与发帖抽屉同一套标题 / 正文 / 话题控件，图片、视频、地点只读展示。
 * 只把真正改过的字段交给 editPost；什么都没改直接收起（数据层也不计次）。
 * - 敏感词：按 field 写在对应输入框下方，焦点放回去改；
 * - conflict（过了 24 小时、5 次用完）：交给页面就地提示并收起；
 * - 其余失败：写在按钮上方，内容留着可以再点「保存」。
 * 关上时焦点回到打开前的元素（通常是「更多」）；它已不在页面上（conflict 后「更多」消失）就交给 fallbackFocus。
 */
export function PostEditSheet({
  open,
  onOpenChange,
  post,
  visitorId,
  onSaved,
  onConflict,
  fallbackFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  post: PostView
  visitorId: string
  onSaved: (post: PostView) => void
  onConflict: (reason: string) => void
  /** 打开前的焦点元素已不在页面上（或打开时焦点在 body）时的兜底目标 */
  fallbackFocus?: () => HTMLElement | null
}) {
  const returnFocus = useReturnFocus(open, fallbackFocus)
  const ids = { title: useId(), titleCount: useId(), text: useId(), textCount: useId(), slice: useId(), category: useId(), error: useId(), media: useId() }
  const titleInputRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const [title, setTitle] = useState(post.title ?? '')
  const [text, setText] = useState(post.text)
  const [slice, setSlice] = useState<SliceKey | null>(post.slice)
  /** 内容分区（契约 v1.3-4 §1.1）：与文字 / 话题同受编辑窗口约束 */
  const [category, setCategory] = useState<PostCategory>(post.category)
  const categoryRef = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<{ field: 'title' | 'text' | 'category'; reason: string } | null>(null)

  // 每次打开都从帖子当前内容开始（上次没保存的改动不留）
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const openKey = open ? `${post.id}\n${post.editedAt ?? ''}` : null
  if (openKey !== openedFor) {
    setOpenedFor(openKey)
    if (openKey) {
      setTitle(post.title ?? '')
      setText(post.text)
      setSlice(post.slice)
      setCategory(post.category)
      setError(null)
      setFieldError(null)
    }
  }

  useEffect(() => {
    if (open) toast.dismiss()
  }, [open])

  const { titleLength, textLength } = normalizePostText({ title, text })
  const tooLong = textLength > POST_TEXT_MAX
  const emoji = useGsEmojiPicker({
    targetRef: textRef,
    value: text,
    onChange: (next) => {
      setText(next)
      if (error) setError(null)
      if (fieldError?.field === 'text') setFieldError(null)
    },
    fits: (next) => normalizePostText({ title, text: next }).textLength <= POST_TEXT_MAX,
    limitText: `最多 ${POST_TEXT_MAX} 字`,
    disabled: saving,
  })
  const hasMedia = post.images.length > 0 || post.video !== null

  function changeTitle(value: string) {
    if (saving) return
    if (error) setError(null)
    if (fieldError?.field === 'title') setFieldError(null)
    if (composing.current || [...value].length <= POST_TITLE_MAX) setTitle(value)
    else setTitle((prev) => ([...prev].length >= POST_TITLE_MAX ? prev : clipTitle(value)))
  }

  async function save() {
    if (saving) return
    const normalized = normalizePostText({ title, text })
    if (!normalized.title && !normalized.text && !hasMedia) {
      setError('写点什么，纯文字帖不能是空的')
      textRef.current?.focus()
      return
    }
    if (normalized.textLength > POST_TEXT_MAX) {
      setError(`最多 ${POST_TEXT_MAX} 字`)
      textRef.current?.focus()
      return
    }
    const patch: EditPostInput = {}
    const nextTitle = normalized.title || null
    if (nextTitle !== post.title) patch.title = nextTitle
    if (normalized.text !== post.text) patch.text = text
    if (slice !== post.slice) patch.slice = slice
    if (category !== post.category) patch.category = category
    if (Object.keys(patch).length === 0) {
      onOpenChange(false)
      return
    }
    setSaving(true)
    setError(null)
    setFieldError(null)
    try {
      const updated = await data.editPost(visitorId, post.id, patch)
      onSaved(updated)
      onOpenChange(false)
      toast.success('已更新', { id: 'post-edited' })
    } catch (failure) {
      if (failure instanceof DataError && (failure.field === 'title' || failure.field === 'text')) {
        const field = failure.field
        setFieldError({ field, reason: failure.reason })
        requestAnimationFrame(() => (field === 'title' ? titleInputRef.current : textRef.current)?.focus())
      } else if (failure instanceof DataError && failure.field === 'category') {
        setFieldError({ field: 'category', reason: failure.reason })
        requestAnimationFrame(() => categoryRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
      } else if (failure instanceof DataError && failure.code === 'conflict') {
        onOpenChange(false)
        onConflict(editConflictText(failure.reason))
      } else {
        setError(failure instanceof DataError ? failure.reason : '没保存上，请稍后重试')
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <SheetRoot open={open} onOpenChange={(next) => !saving && onOpenChange(next)} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          data-testid="post-edit-sheet"
          onOpenAutoFocus={(event) => {
            // 与发帖抽屉一致：焦点先落在抽屉标题上，手机上不直接弹键盘
            if (headingRef.current) {
              event.preventDefault()
              headingRef.current.focus({ preventScroll: true })
            }
          }}
          onCloseAutoFocus={returnFocus}
          className={cx(SHEET_POSITION, SHEET_SURFACE, 'kb-sheet-inset-max h-[85dvh] md:h-[min(85dvh,720px)]')}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-4 pb-3">
            <Drawer.Title ref={headingRef} tabIndex={-1} className="text-base font-semibold outline-none">
              编辑帖子
            </Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty tnum" data-testid="post-edit-note">
              {editWindowNote(post)}。图片、视频和地点不能改，改动不会通知别人。
            </Drawer.Description>
          </header>

          <div
            inert={saving}
            aria-busy={saving || undefined}
            className={cx(
              'min-h-0 flex-1 overflow-y-auto px-4 pb-4 transition-opacity duration-micro ease-soft',
              saving && 'opacity-60',
            )}
          >
            {hasMedia ? (
              <>
                <FieldLabel id={ids.media}>{post.video ? '视频（不能改）' : '图片（不能改）'}</FieldLabel>
                <MediaStrip post={post} labelledBy={ids.media} />
              </>
            ) : null}

            <FieldLabel
              id={`${ids.title}-label`}
              htmlFor={ids.title}
              className={hasMedia ? 'mt-6' : undefined}
              aside={
                <span id={ids.titleCount} className={cx(titleLength >= POST_TITLE_MAX && 'font-medium text-text')}>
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
              data-testid="post-edit-title"
              value={title}
              readOnly={saving}
              enterKeyHint="next"
              autoComplete="off"
              onCompositionStart={() => {
                composing.current = true
              }}
              onCompositionEnd={(event) => {
                composing.current = false
                if (!saving) setTitle(clipTitle(event.currentTarget.value))
              }}
              onChange={(event) => changeTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && !composing.current) {
                  event.preventDefault()
                  textRef.current?.focus()
                }
              }}
              placeholder="给这篇起个名字"
              aria-invalid={fieldError?.field === 'title' || undefined}
              aria-describedby={fieldError?.field === 'title' ? `${ids.titleCount} ${ids.title}-error` : ids.titleCount}
              className={cx(
                'focus-ring block h-11 w-full rounded-card bg-subtle px-2.5 text-[16px] outline-none placeholder:text-text-secondary md:px-3 md:text-base',
                fieldError?.field === 'title' && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-text-secondary!',
              )}
            />
            {fieldError?.field === 'title' ? (
              <FieldError id={`${ids.title}-error`} testId="post-edit-title-error">
                {fieldError.reason}
              </FieldError>
            ) : null}

            <FieldLabel
              id={ids.textCount}
              htmlFor={ids.text}
              className="mt-6"
              aside={
                textLength > 0 ? (
                  <span className={cx('tnum', tooLong && 'text-danger')}>
                    <span aria-hidden>
                      {textLength} / {POST_TEXT_MAX}
                    </span>
                    <span className="sr-only">
                      已写 {textLength} 字，最多 {POST_TEXT_MAX} 字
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
              data-testid="post-edit-text"
              value={text}
              rows={5}
              enterKeyHint="enter"
              readOnly={saving}
              onChange={(event) => {
                if (saving) return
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
                  'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-text-secondary!',
              )}
            />
            {fieldError?.field === 'text' ? (
              <FieldError id={`${ids.text}-error`} testId="post-edit-text-error">
                {fieldError.reason}
              </FieldError>
            ) : null}
            <div className="-mr-1.5 mt-1 flex flex-col items-end gap-1">
              {emoji.button}
              {emoji.panel}
            </div>

            <FieldLabel id={ids.category} className="mt-6">
              内容分区
            </FieldLabel>
            <div ref={categoryRef}>
              <CategoryChips
                value={category}
                onChange={(next) => {
                  if (saving || next === null) return
                  setCategory(next)
                  if (fieldError?.field === 'category') setFieldError(null)
                }}
                withAll={false}
                label="内容分区"
                wrap
                testId="post-edit-categories"
              />
            </div>
            {fieldError?.field === 'category' ? (
              <FieldError id={`${ids.category}-error`} testId="post-edit-category-error">
                {fieldError.reason}
              </FieldError>
            ) : (
              // 与发帖抽屉同一口径的门槛提示（design-v1.3-4b 低）：选约局返图 / 精选视频时先说清楚，不等保存才知道
              <p className="mt-1 text-xs text-text-secondary text-pretty" data-testid="post-edit-category-hint">
                {category === 'meetup'
                  ? '约局返图需要你近 30 天有过一次线下碰面。'
                  : category === 'video'
                    ? '精选视频需要附一段视频。'
                    : '换分区不影响谁能看到这篇。'}
              </p>
            )}

            <FieldLabel id={ids.slice} className="mt-6">
              信号切片（选填）
            </FieldLabel>
            <SliceChips
              value={slice}
              onChange={(next) => {
                if (!saving) setSlice(next)
              }}
              allLabel="不选"
              label="信号切片（选填）"
              withIcons
              wrap
              testId="post-edit-slices"
            />

            {post.placeLabel ? (
              <>
                <FieldLabel id={`${ids.media}-place`} className="mt-6">
                  地点（不能改）
                </FieldLabel>
                <p
                  aria-labelledby={`${ids.media}-place`}
                  className="flex min-h-11 items-center gap-2 rounded-card border border-line px-3 text-sm text-text-secondary"
                >
                  <MapPin size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{post.placeLabel}</span>
                </p>
              </>
            ) : null}
          </div>

          <div className="shrink-0 border-t border-line">
            {error ? (
              <p id={ids.error} role="alert" data-testid="post-edit-error" className="px-5 pt-2 text-xs text-danger text-pretty">
                {error}
              </p>
            ) : null}
            <footer className="flex items-center justify-between gap-3 px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
              <Button variant="text" data-testid="post-edit-cancel" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button
                className="px-6"
                data-testid="post-edit-save"
                aria-disabled={saving || undefined}
                aria-busy={saving || undefined}
                onClick={() => void save()}
              >
                {saving ? '正在保存…' : '保存'}
              </Button>
            </footer>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}

/** 只读的图片 / 视频条：56 高的小格，最多 5 格，多出来的写「+n」；不可点，只让人认得是哪篇 */
function MediaStrip({ post, labelledBy }: { post: PostView; labelledBy: string }) {
  const video = post.video
  const images: PostImage[] = video
    ? [{ ref: video.posterRef, width: video.width, height: video.height }]
    : post.images.slice(0, 5)
  const more = video ? 0 : post.images.length - images.length
  return (
    <ul
      aria-labelledby={labelledBy}
      data-testid="post-edit-media"
      className="flex gap-2"
    >
      {images.map((image, i) => (
        <li key={image.ref} className="relative size-14 shrink-0 overflow-hidden rounded-card bg-subtle">
          <PostPicture
            image={image}
            alt={video ? '视频封面' : `第 ${i + 1} 张图`}
            objectPosition={video ? focalPosition(video.focalX, video.focalY) : undefined}
          />
          {video ? (
            <MediaBadge className="absolute bottom-1 left-1 h-4! gap-0.5 px-1! tnum">
              <Play size={8} strokeWidth={0} fill="currentColor" aria-hidden />
              {formatDuration(video.durationMs)}
            </MediaBadge>
          ) : null}
        </li>
      ))}
      {more > 0 ? (
        <li className="flex size-14 shrink-0 items-center justify-center rounded-card bg-subtle text-xs text-text-secondary tnum">
          +{more}
        </li>
      ) : null}
    </ul>
  )
}
