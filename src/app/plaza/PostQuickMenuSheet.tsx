import { useEffect, useRef } from 'react'
import { EyeOff, Heart, Pencil, Radio, Share2, ShieldAlert, Star } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import type { PostView } from '@/data'
import { firstLine } from '@/app/plaza/postLayout'
import { Button } from '@/components/Button'
import { prefersReducedMotion } from '@/components/motionPreference'
import { SheetRoot } from '@/components/SheetRoot'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

/** 链式打开二级抽屉前等待本抽屉退场动画结束（design-v1.4-6b M-3，减弱动效下 0ms） */
const SHEET_OUT_MS = 240

const rowClass =
  'focus-ring-inset flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]'

export interface PostQuickMenuSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  post: PostView | null
  onToggleLike: (post: PostView) => void
  onToggleFavorite: (post: PostView) => void
  onConvertToSignal: (post: PostView) => void
  onShare: (post: PostView) => void
  onNotInterested?: (post: PostView) => void
  onSafety?: (post: PostView) => void
  onEdit?: (post: PostView) => void
}

/**
 * 长按帖子卡片快捷菜单（V1.4-6 C1，DESIGN §18 三分法：纯操作菜单放底部抽屉，零文本输入）：
 * - 按帖子身份展示可用快捷项：同感、收藏、转成信号、复制/分享链接；
 * - 他人帖子补充「减少此类推荐」与「举报或拉黑」；本人可编辑帖子补充「去编辑」。
 */
export function PostQuickMenuSheet({
  open,
  onOpenChange,
  post,
  onToggleLike,
  onToggleFavorite,
  onConvertToSignal,
  onShare,
  onNotInterested,
  onSafety,
  onEdit,
}: PostQuickMenuSheetProps) {
  const returnFocus = useReturnFocus(open)
  const skipReturnFocusRef = useRef(false)
  const handoffTimerRef = useRef<number | null>(null)
  const summary = post ? post.title || firstLine(post.text) || `${post.author.name}的帖子` : ''

  useEffect(() => {
    if (open) skipReturnFocusRef.current = false
  }, [open])

  useEffect(
    () => () => {
      if (handoffTimerRef.current !== null) clearTimeout(handoffTimerRef.current)
    },
    [],
  )

  function run(action: (target: PostView) => void, { opensSheet = false }: { opensSheet?: boolean } = {}) {
    if (!post) return
    const target = post
    if (opensSheet) {
      skipReturnFocusRef.current = true
      onOpenChange(false)
      const delay = prefersReducedMotion() ? 0 : SHEET_OUT_MS
      if (delay === 0) {
        action(target)
      } else {
        if (handoffTimerRef.current !== null) clearTimeout(handoffTimerRef.current)
        handoffTimerRef.current = window.setTimeout(() => {
          handoffTimerRef.current = null
          action(target)
        }, delay)
      }
      return
    }
    onOpenChange(false)
    action(target)
  }

  return (
    <SheetRoot open={open && post !== null} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          data-testid="post-quick-menu"
          onCloseAutoFocus={(event) => {
            if (skipReturnFocusRef.current) {
              event.preventDefault()
              return
            }
            returnFocus(event)
          }}
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title className="truncate text-base font-semibold">{summary || '快捷操作'}</Drawer.Title>
            <Drawer.Description className="mt-0.5 truncate text-xs text-text-secondary">
              {post ? `${post.author.name} 的帖子` : '选择一项快捷操作'}
            </Drawer.Description>
          </header>
          {post ? (
            <div className="px-4 pb-[calc(16px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
              <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                <button
                  type="button"
                  data-testid="post-quick-like"
                  className={rowClass}
                  onClick={() => run(onToggleLike)}
                >
                  <Heart
                    size={18}
                    strokeWidth={1.5}
                    fill={post.liked ? 'currentColor' : 'none'}
                    className={cx('shrink-0', post.liked ? 'text-text' : 'text-text-secondary')}
                    aria-hidden
                  />
                  <span>{post.liked ? '取消同感' : '同感'}</span>
                </button>
                <button
                  type="button"
                  data-testid="post-quick-favorite"
                  className={rowClass}
                  onClick={() => run(onToggleFavorite)}
                >
                  <Star
                    size={18}
                    strokeWidth={1.5}
                    fill={post.favorited ? 'currentColor' : 'none'}
                    className={cx('shrink-0', post.favorited ? 'text-text' : 'text-text-secondary')}
                    aria-hidden
                  />
                  <span>{post.favorited ? '取消收藏' : '收藏'}</span>
                </button>
                <button
                  type="button"
                  data-testid="post-quick-signal"
                  className={rowClass}
                  onClick={() => run(onConvertToSignal, { opensSheet: true })}
                >
                  <Radio size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                  <span>转成信号</span>
                </button>
                <button
                  type="button"
                  data-testid="post-quick-share"
                  className={rowClass}
                  onClick={() => run(onShare)}
                >
                  <Share2 size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                  <span>复制帖子链接</span>
                </button>
                {post.isMine && post.editableUntil !== null && onEdit ? (
                  <button
                    type="button"
                    data-testid="post-quick-edit"
                    className={rowClass}
                    onClick={() => run(onEdit)}
                  >
                    <Pencil size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                    <span>查看与编辑</span>
                  </button>
                ) : null}
                {!post.isMine && onNotInterested ? (
                  <button
                    type="button"
                    data-testid="post-quick-not-interested"
                    className={rowClass}
                    onClick={() => run(onNotInterested)}
                  >
                    <EyeOff size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                    <span>减少此类推荐</span>
                  </button>
                ) : null}
                {!post.isMine && onSafety ? (
                  <button
                    type="button"
                    data-testid="post-quick-safety"
                    className={cx(rowClass, 'text-danger')}
                    onClick={() => run(onSafety, { opensSheet: true })}
                  >
                    <ShieldAlert size={18} strokeWidth={1.5} className="shrink-0 text-danger" aria-hidden />
                    <span>举报或拉黑</span>
                  </button>
                ) : null}
              </div>
              <Button variant="secondary" className="mt-3 w-full" onClick={() => onOpenChange(false)}>
                取消
              </Button>
            </div>
          ) : null}
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
