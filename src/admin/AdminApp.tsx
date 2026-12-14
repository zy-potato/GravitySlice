import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Lock } from 'lucide-react'
import { Button } from '@/components/Button'
import {
  AdminApiError,
  clearSessionAdminToken,
  createAdminClient,
  readSessionAdminToken,
  saveSessionAdminToken,
  setTransientAdminToken,
  type AdminStatsView,
} from './client'
import { AdminLayout, type AdminModuleKey } from './components/AdminLayout'
import { OverviewPage } from './pages/OverviewPage'

// V1.3-4c：默认首页「数据总览」随入口加载，其余模块按需懒加载，后台首屏只付一页的代价（契约 §5.4）
const AgentWorkbenchPage = lazy(() =>
  import('./pages/AgentWorkbenchPage').then((m) => ({ default: m.AgentWorkbenchPage })),
)
const AnnouncementPage = lazy(() => import('./pages/AnnouncementPage').then((m) => ({ default: m.AnnouncementPage })))
const AppealPage = lazy(() => import('./pages/AppealPage').then((m) => ({ default: m.AppealPage })))
const CollectionAdminPage = lazy(() =>
  import('./pages/CollectionAdminPage').then((m) => ({ default: m.CollectionAdminPage })),
)
const InvitePage = lazy(() => import('./pages/InvitePage').then((m) => ({ default: m.InvitePage })))
const ModerationQueuePage = lazy(() =>
  import('./pages/ModerationQueuePage').then((m) => ({ default: m.ModerationQueuePage })),
)
const OpsFunnelPage = lazy(() => import('./pages/OpsFunnelPage').then((m) => ({ default: m.OpsFunnelPage })))
const ReportQueuePage = lazy(() => import('./pages/ReportQueuePage').then((m) => ({ default: m.ReportQueuePage })))
const SliceIdPage = lazy(() => import('./pages/SliceIdPage').then((m) => ({ default: m.SliceIdPage })))
const UserPage = lazy(() => import('./pages/UserPage').then((m) => ({ default: m.UserPage })))

function ModuleFallback() {
  return (
    <div className="mx-auto max-w-[920px] space-y-3 p-4 lg:p-6" aria-busy="true" data-testid="admin-module-loading">
      <div className="h-6 w-40 rounded-card bg-subtle motion-safe:animate-pulse" />
      <div className="h-40 rounded-card bg-subtle motion-safe:animate-pulse" />
    </div>
  )
}

export function AdminApp() {
  const [unlocked, setUnlocked] = useState(false)
  const [bootChecking, setBootChecking] = useState(() => Boolean(readSessionAdminToken()))
  const [tokenInput, setTokenInput] = useState('')
  const [unlockBusy, setUnlockBusy] = useState(false)
  const [unlockError, setUnlockError] = useState<{ message: string; canRetry: boolean } | null>(null)

  const [activeModule, setActiveModule] = useState<AdminModuleKey>('overview')
  const [userLookupSeed, setUserLookupSeed] = useState('')
  const [stats, setStats] = useState<AdminStatsView | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const handleLock = useCallback(() => {
    clearSessionAdminToken()
    setUnlocked(false)
    setStats(null)
    setTokenInput('')
  }, [])

  const client = useMemo(
    () => createAdminClient(readSessionAdminToken, handleLock),
    [handleLock],
  )

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg)
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null)
      toastTimerRef.current = null
    }, 3200)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current)
      }
    }
  }, [])

  const refreshStats = useCallback(() => {
    if (!readSessionAdminToken()) return
    client
      .getStats()
      .then((s) => setStats(s))
      .catch(() => undefined)
  }, [client])

  // 同一标签页内若已有 sessionStorage 口令，启动时静默核验一次
  useEffect(() => {
    const saved = readSessionAdminToken()
    if (!saved) return
    let alive = true
    client
      .getStats()
      .then((s) => {
        if (!alive) return
        setStats(s)
        setUnlocked(true)
      })
      .catch((err) => {
        if (!alive) return
        if (err instanceof AdminApiError && err.status === 403) {
          clearSessionAdminToken()
        }
      })
      .finally(() => {
        if (alive) setBootChecking(false)
      })
    return () => {
      alive = false
    }
  }, [client])

  async function attemptUnlock(rawToken: string) {
    const candidate = rawToken.trim()
    if (!candidate || unlockBusy) return
    setUnlockBusy(true)
    setUnlockError(null)
    setTransientAdminToken(candidate)
    try {
      const s = await client.getStats()
      saveSessionAdminToken(candidate)
      setStats(s)
      setUnlocked(true)
      setTokenInput('')
    } catch (err) {
      clearSessionAdminToken()
      if (err instanceof AdminApiError) {
        if (err.status === 403) {
          setUnlockError({ message: '口令不对', canRetry: false })
        } else if (err.status === 429) {
          setUnlockError({ message: '试得太频繁，请 1 分钟后再试', canRetry: false })
        } else if (err.status === 0) {
          setUnlockError({ message: '没能连上', canRetry: true })
        } else {
          setUnlockError({ message: err.message, canRetry: true })
        }
      } else {
        setUnlockError({ message: '没能连上', canRetry: true })
      }
    } finally {
      setUnlockBusy(false)
    }
  }

  function handleUnlockSubmit(event: FormEvent) {
    event.preventDefault()
    void attemptUnlock(tokenInput)
  }

  function handleInspectUser(userIdOrSliceId: string) {
    setUserLookupSeed(userIdOrSliceId)
    setActiveModule('users')
  }

  if (bootChecking) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg px-4 text-sm text-text-secondary">
        正在核验后台会话…
      </div>
    )
  }

  if (!unlocked) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-bg px-4 py-12 text-text">
        <section
          aria-labelledby="admin-unlock-heading"
          data-testid="admin-unlock-gate"
          className="w-full max-w-sm rounded-card border border-line bg-surface p-6"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-card bg-subtle text-text">
              <Lock size={18} strokeWidth={1.5} aria-hidden />
            </div>
            <div>
              <h1 id="admin-unlock-heading" className="text-lg font-semibold">
                管理后台
              </h1>
              <p className="text-xs text-text-secondary">引力切片 · 仅限授权维护人员</p>
            </div>
          </div>

          <form onSubmit={handleUnlockSubmit} className="mt-5 space-y-4" noValidate>
            <div>
              <label htmlFor="admin-token-field" className="mb-1.5 block text-xs text-text-secondary">
                管理员口令
              </label>
              <input
                id="admin-token-field"
                type="password"
                data-testid="admin-token-input"
                autoComplete="current-password"
                enterKeyHint="go"
                spellCheck={false}
                placeholder="输入管理员口令"
                value={tokenInput}
                onChange={(e) => {
                  setTokenInput(e.target.value)
                  if (unlockError) setUnlockError(null)
                }}
                className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none"
              />
            </div>

            {unlockError ? (
              <div
                role="alert"
                data-testid="admin-unlock-error"
                className="flex items-center justify-between gap-2 rounded-card border border-line bg-bg px-3 py-2 text-xs text-danger"
              >
                <span>{unlockError.message}</span>
                {unlockError.canRetry && tokenInput.trim() ? (
                  <button
                    type="button"
                    data-testid="admin-unlock-retry"
                    onClick={() => void attemptUnlock(tokenInput)}
                    className="focus-ring shrink-0 cursor-pointer rounded-card px-2 py-1 font-medium text-text hover:bg-subtle"
                  >
                    重试
                  </button>
                ) : null}
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              disabled={!tokenInput.trim() || unlockBusy}
              data-testid="admin-unlock-submit"
              className="w-full"
            >
              {unlockBusy ? '核验中…' : '进入后台'}
            </Button>
          </form>

          <p className="mt-4 text-xs text-text-secondary">
            口令仅保存在当前标签页会话内，关闭标签页自动清除。
          </p>
        </section>
      </main>
    )
  }

  return (
    <>
      <AdminLayout
        active={activeModule}
        stats={stats}
        onSelect={(key) => {
          setActiveModule(key)
          refreshStats()
        }}
        onLock={handleLock}
      >
        {activeModule === 'overview' ? <OverviewPage client={client} /> : null}
        <Suspense fallback={<ModuleFallback />}>
        {activeModule === 'reports' ? (
          <ReportQueuePage
            client={client}
            stats={stats}
            onRefreshStats={refreshStats}
            onToast={showToast}
            onInspectUser={handleInspectUser}
          />
        ) : null}
        {activeModule === 'users' ? (
          <UserPage
            client={client}
            initialLookup={userLookupSeed}
            onRefreshStats={refreshStats}
            onToast={showToast}
          />
        ) : null}
        {activeModule === 'appeals' ? (
          <AppealPage
            client={client}
            onRefreshStats={refreshStats}
            onToast={showToast}
            onInspectUser={handleInspectUser}
          />
        ) : null}
        {activeModule === 'slice-id' ? <SliceIdPage client={client} onToast={showToast} /> : null}
        {activeModule === 'announcements' ? <AnnouncementPage client={client} onToast={showToast} /> : null}
        {activeModule === 'invites' ? <InvitePage client={client} onToast={showToast} /> : null}
        {activeModule === 'moderation' ? <ModerationQueuePage client={client} onToast={showToast} /> : null}
        {activeModule === 'agent' ? <AgentWorkbenchPage onToast={showToast} onUnauthorized={handleLock} /> : null}
        {activeModule === 'collections' ? <CollectionAdminPage client={client} onToast={showToast} /> : null}
        {activeModule === 'ops' ? <OpsFunnelPage client={client} onToast={showToast} /> : null}
        </Suspense>
      </AdminLayout>

      {toastMessage ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="admin-toast"
          className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border border-line-strong bg-surface px-4 py-2 text-sm font-medium text-text shadow-float"
        >
          {toastMessage}
        </div>
      ) : null}
    </>
  )
}
