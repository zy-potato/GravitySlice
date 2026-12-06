import { useId, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2 } from 'lucide-react'
import { useDataMode } from '@/app/dataMode'
import { canHistoryBack } from '@/app/profile/profileHelpers'
import { BackHeader } from '@/components/BackHeader'
import { Button } from '@/components/Button'
import { DataError, submitUnauthAppeal } from '@/data'
import { isValidSliceId, normalizeSliceId } from '@/lib/sliceId'

/**
 * 公开无会话账号申诉页（`/appeal`，V1.3-1）：
 * 位于 AppRoot 之外，允许处于封禁态无法登录的用户凭引力号直接提交申诉（POST /api/appeals，恒 202 防枚举）。
 */
export function AppealPage() {
  const navigate = useNavigate()
  const mode = useDataMode()
  const [params] = useSearchParams()
  const sliceInputId = useId()
  const reasonInputId = useId()

  const [sliceId, setSliceId] = useState(() => params.get('sliceId') ?? '')
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting) return
    const normalized = normalizeSliceId(sliceId)
    if (!isValidSliceId(normalized)) {
      setError('请输入正确的引力号（XL 或 GS 加 8 位数字）')
      return
    }
    const cleanReason = reason.trim()
    if (cleanReason.length < 10 || cleanReason.length > 500) {
      setError('申诉说明需在 10–500 字之间')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await submitUnauthAppeal({ sliceId: normalized, reason: cleanReason }, mode)
      setSubmitted(true)
    } catch (err) {
      setError(err instanceof DataError ? err.reason : '提交失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto min-h-dvh w-full max-w-[600px] bg-bg text-text" data-testid="appeal-page">
      <BackHeader
        title="账号处罚申诉"
        backLabel="返回"
        backTestId="appeal-back"
        onBack={() => (canHistoryBack() ? navigate(-1) : navigate('/'))}
      />
      <main className="px-4 pt-6 pb-12">
        {submitted ? (
          <section
            data-testid="appeal-submitted"
            className="rounded-card border border-line bg-surface p-6 text-center"
          >
            <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-subtle text-text">
              <CheckCircle2 size={22} strokeWidth={1.5} aria-hidden />
            </div>
            <h2 className="mt-4 text-base font-semibold">申诉已受理</h2>
            <p className="mt-2 text-sm text-text-secondary text-pretty">
              若该引力号存在生效中的处罚记录，我们会在人工复核后及时处理；复核通过后账号将自动恢复正常登录。
            </p>
            <div className="mt-6 flex justify-center">
              <Button variant="secondary" onClick={() => navigate('/')}>
                回到首页
              </Button>
            </div>
          </section>
        ) : (
          <section className="rounded-card border border-line bg-surface p-5">
            <h2 className="text-base font-semibold">提交人工复核</h2>
            <p className="mt-1 text-xs text-text-secondary text-pretty">
              账号被禁言或封禁时无需登录即可提交申诉。每次处罚仅保留一条待审核申诉，请说明情况与必要背景（10–500 字）。
            </p>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4" noValidate>
              <div>
                <label htmlFor={sliceInputId} className="mb-1.5 block text-xs text-text-secondary">
                  引力号
                </label>
                <input
                  id={sliceInputId}
                  type="text"
                  data-testid="appeal-slice-id"
                  value={sliceId}
                  onChange={(e) => {
                    setSliceId(e.target.value)
                    if (error) setError(null)
                  }}
                  placeholder="例如 GS12345678"
                  autoComplete="off"
                  autoCapitalize="characters"
                  enterKeyHint="next"
                  spellCheck={false}
                  className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none"
                />
              </div>

              <div>
                <label htmlFor={reasonInputId} className="mb-1.5 block text-xs text-text-secondary">
                  申诉说明（{reason.trim().length}/500）
                </label>
                <textarea
                  id={reasonInputId}
                  data-testid="appeal-reason"
                  rows={5}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value)
                    if (error) setError(null)
                  }}
                  enterKeyHint="enter"
                  placeholder="请客观描述经过及希望复核的原因（至少 10 个字）"
                  className="focus-ring w-full resize-none rounded-card bg-subtle p-3 text-base text-text outline-none"
                />
              </div>

              {error ? (
                <p role="alert" data-testid="appeal-error" className="text-xs text-danger">
                  {error}
                </p>
              ) : null}

              <Button type="submit" className="w-full" disabled={submitting} data-testid="appeal-submit">
                {submitting ? '提交中…' : '提交申诉'}
              </Button>
            </form>

            <p className="mt-4 text-xs text-text-secondary">
              提交前可查看
              <Link to="/legal/terms" className="mx-1 underline underline-offset-4 hover:text-text">
                《用户服务协议》
              </Link>
              与
              <Link to="/legal/privacy" className="ml-1 underline underline-offset-4 hover:text-text">
                《隐私政策》
              </Link>
            </p>
          </section>
        )}
      </main>
    </div>
  )
}
