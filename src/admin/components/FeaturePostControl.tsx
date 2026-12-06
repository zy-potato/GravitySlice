import { useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { AdminApiError, type AdminClient } from '../client'
import { ConfirmDialog } from './ConfirmDialog'

type Intent = { featured: boolean; postId: string } | null

function errorText(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.code === 'not_found') return '帖子不存在、已删除或已被隐藏，不能加精'
    return err.message
  }
  return '操作没成功，请稍后再试'
}

/**
 * 举报详情里的「加精 / 取消加精」（V1.3-4c，契约 §2.2 / §5.4）。
 * 写入走 `PUT /api/admin/posts/:id/featured`（服务端幂等 + 审计日志），一律二次确认；
 * 已隐藏的帖子服务端会拒绝加精，这里直接不给按钮。
 */
export function FeaturePostControl({
  client,
  postId,
  initialFeaturedAt,
  hidden,
  onToast,
}: {
  client: AdminClient
  postId: string
  initialFeaturedAt: string | null
  hidden: boolean
  onToast: (msg: string) => void
}) {
  const [featuredAt, setFeaturedAt] = useState(initialFeaturedAt)
  const [intent, setIntent] = useState<Intent>(null)
  const [busy, setBusy] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const featured = featuredAt !== null

  // 弹窗关闭后焦点还给触发按钮，键盘用户不会掉回 <body>（design-v1.3-4c）
  function close() {
    setIntent(null)
    window.requestAnimationFrame(() => triggerRef.current?.focus())
  }

  async function confirm() {
    if (!intent) return
    setBusy(true)
    try {
      const res = await client.setPostFeatured(intent.postId, intent.featured)
      setFeaturedAt(res.featuredAt)
      onToast(res.featuredAt ? '已加入引力精选' : '已取消加精')
      close()
    } catch (err) {
      onToast(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary" data-testid="admin-feature-control">
      <span data-testid="admin-feature-state" data-featured={featured ? 'true' : 'false'}>
        {featured ? '引力精选 · 已加精' : '未加精'}
      </span>
      {hidden ? null : (
        <Button
          ref={triggerRef}
          variant="secondary"
          data-testid="admin-feature-toggle"
          onClick={() => setIntent({ featured: !featured, postId })}
        >
          {featured ? '取消加精' : '加精'}
        </Button>
      )}
      <FeatureConfirm intent={intent} busy={busy} onConfirm={() => void confirm()} onCancel={close} />
    </div>
  )
}

/**
 * 精选专题页的「按帖子 ID 加精」：运营从前台复制帖子 ID 后直接加精 / 取消，不必等它被举报。
 * 不预读当前状态（后台没有单帖查询接口），两个动作都幂等，服务端返回值即最终状态。
 */
export function FeaturePostById({ client, onToast }: { client: AdminClient; onToast: (msg: string) => void }) {
  const [draft, setDraft] = useState('')
  const [intent, setIntent] = useState<Intent>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  function close() {
    setIntent(null)
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }
  const postId = draft.trim()
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(postId)

  function submit(event: FormEvent, featured: boolean) {
    event.preventDefault()
    if (!valid) return
    setIntent({ featured, postId })
  }

  async function confirm() {
    if (!intent) return
    setBusy(true)
    try {
      const res = await client.setPostFeatured(intent.postId, intent.featured)
      onToast(res.featuredAt ? '已加入引力精选' : '已取消加精')
      setDraft('')
      close()
    } catch (err) {
      onToast(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => submit(e, true)}
      className="rounded-card border border-line bg-surface p-4"
      data-testid="admin-feature-by-id"
      noValidate
    >
      <h2 className="text-sm font-semibold">引力精选 · 单帖加精</h2>
      <p className="mt-0.5 text-xs text-text-secondary">加精后出现在广场「引力精选」频道；已隐藏的帖子不能加精。</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="admin-feature-post-id">
          帖子 ID
        </label>
        <input
          ref={inputRef}
          id="admin-feature-post-id"
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="粘贴帖子 ID（UUID）"
          spellCheck={false}
          autoComplete="off"
          enterKeyHint="done"
          aria-invalid={draft.trim() !== '' && !valid}
          aria-describedby={draft.trim() !== '' && !valid ? 'admin-feature-post-id-error' : undefined}
          data-testid="admin-feature-post-id"
          className="focus-ring min-h-11 flex-1 rounded-card border border-line bg-bg px-3 font-mono text-base"
        />
        <div className="flex gap-2">
          <Button type="submit" disabled={!valid} data-testid="admin-feature-by-id-on">
            加精
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!valid}
            data-testid="admin-feature-by-id-off"
            onClick={(e) => submit(e, false)}
          >
            取消加精
          </Button>
        </div>
      </div>
      {draft.trim() !== '' && !valid ? (
        <p id="admin-feature-post-id-error" className="mt-1.5 text-xs text-danger">
          帖子 ID 格式不对，应为 36 位 UUID
        </p>
      ) : null}
      <FeatureConfirm intent={intent} busy={busy} onConfirm={() => void confirm()} onCancel={close} />
    </form>
  )
}

function FeatureConfirm({
  intent,
  busy,
  onConfirm,
  onCancel,
}: {
  intent: Intent
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <ConfirmDialog
      open={intent !== null}
      danger={intent?.featured === false}
      busy={busy}
      title={intent?.featured ? '把这篇帖子加入引力精选？' : '取消这篇帖子的加精？'}
      description={
        intent?.featured
          ? '加精后会出现在广场「引力精选」频道并带「精选」角标，操作会记入后台审计日志。'
          : '取消后它会从「引力精选」频道移出，帖子本身不受影响，操作会记入后台审计日志。'
      }
      confirmLabel={intent?.featured ? '加精' : '取消加精'}
      cancelLabel={intent?.featured ? '先不' : '保留加精'}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}
