import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronLeft, CloudOff, Shield, ShieldCheck } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  data,
  type BlockedUserView,
  type DmRequestPolicy,
  type PrivacySettings,
} from '@/data'
import { useDataMode } from '@/app/dataMode'
import { commitDmWrite, persistLocalSession, persistPrivacySettings, restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { canHistoryBack, errorReason, prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatRecordTime } from '@/components/format'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { SwitchRow } from '@/components/SwitchRow'
import { useReturnFocus } from '@/components/useReturnFocus'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { AuthDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

const press = 'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]'

const DEFAULT_PRIVACY: PrivacySettings = {
  hideFollowLists: false,
  hideFromNicknameSearch: false,
}

const DM_POLICY_OPTIONS: readonly {
  value: DmRequestPolicy
  label: string
  description: string
  testId: string
}[] = [
  {
    value: 'everyone',
    label: '所有人',
    description: '陌生人可先发 1 条消息请求',
    testId: 'privacy-dm-policy-everyone',
  },
  {
    value: 'following',
    label: '仅我关注的人',
    description: '只接收我关注的人发来的消息请求',
    testId: 'privacy-dm-policy-following',
  },
  {
    value: 'none',
    label: '关闭',
    description: '不接收任何陌生人的消息请求',
    testId: 'privacy-dm-policy-none',
  },
]

type SettingsState =
  | { status: 'loading' }
  | { status: 'ready'; policy: DmRequestPolicy; privacy: PrivacySettings }
  | { status: 'error'; reason: string }

type BlockedState =
  | { status: 'loading' }
  | {
      status: 'ready'
      items: BlockedUserView[]
      nextCursor: string | null
      total: number
      loadingMore: boolean
      moreError: string | null
    }
  | { status: 'error'; reason: string }

/**
 * 隐私与安全中心（`/me/privacy`，DATA §36.4）：
 * 1. 谁能给我发消息请求（所有人 / 仅我关注的人 / 关闭）；
 * 2. 主页与搜索隐私（隐藏关注与粉丝列表、不允许通过昵称搜到我）；
 * 3. 黑名单（已拉黑列表、分页加载与二次确认解除拉黑）。
 */
export function PrivacySettingsPage() {
  const {
    visitorId,
    me,
    account,
    location,
    blockTick,
    notifyBlocked,
    notifySocialChanged,
    applyAccount,
    switchAccountSession,
  } = useShell()
  const navigate = useNavigate()
  const mode = useDataMode()
  const isSite = false
  const isLocalMode = mode === 'local'
  const originPoint = location.origin?.point ?? null
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null

  const isRegistered = Boolean(account?.isRegistered && account.sliceId)
  const isCooling = Boolean(account?.isRegistered && account.status === 'pending_deletion')
  const isActiveFormal = isRegistered && account?.status === 'active'

  const [ownerKey, setOwnerKey] = useState(visitorId)
  const [settingsState, setSettingsState] = useState<SettingsState>({ status: 'loading' })
  const [blockedState, setBlockedState] = useState<BlockedState>({ status: 'loading' })
  const [settingsReloadTick, setSettingsReloadTick] = useState(0)
  const [blockedReloadTick, setBlockedReloadTick] = useState(0)

  if (ownerKey !== visitorId) {
    setOwnerKey(visitorId)
    setSettingsState({ status: 'loading' })
    setBlockedState({ status: 'loading' })
  }

  const [policySaving, setPolicySaving] = useState(false)
  const policySavingRef = useRef(false)
  const policyBtnRefs = useRef(new Map<DmRequestPolicy, HTMLButtonElement>())

  const [privacySaving, setPrivacySaving] = useState<Partial<Record<keyof PrivacySettings, boolean>>>({})
  const privacySavingRef = useRef<Partial<Record<keyof PrivacySettings, boolean>>>({})
  const privacyRef = useRef<PrivacySettings>(DEFAULT_PRIVACY)

  const [authOpen, setAuthOpen] = useState(false)
  /** 登录抽屉的说明跟着触发入口走（design-v1.3-4c 低）：私信请求入口说私信，主页与搜索隐私的开关说隐私 */
  const [authTopic, setAuthTopic] = useState<'dm' | 'visibility'>('dm')
  const [unblockTarget, setUnblockTarget] = useState<BlockedUserView | null>(null)
  const blacklistHeadingRef = useRef<HTMLHeadingElement>(null)
  const policyNoteId = useId()

  // 加载隐私开关与消息请求策略
  useEffect(() => {
    let alive = true
    const loadSettings = async () => {
      if (isLocalMode) {
        await restoreLocalPostsOnce(visitorId)
      }
      const [policy, privacy] = await Promise.all([
        data.getDmRequestPolicy(visitorId),
        data.getPrivacySettings(visitorId),
      ])
      return { policy, privacy }
    }
    loadSettings().then(
      ({ policy, privacy }) => {
        if (!alive) return
        privacyRef.current = privacy
        setSettingsState({ status: 'ready', policy, privacy })
      },
      (error: unknown) => {
        if (!alive) return
        setSettingsState({ status: 'error', reason: errorReason(error, '设置没加载出来，请稍后重试') })
      },
    )
    return () => {
      alive = false
    }
  }, [visitorId, isLocalMode, settingsReloadTick])

  // 加载黑名单列表（随 blockTick 自动同步）
  useEffect(() => {
    if (isSite) return
    let alive = true
    const loadBlocked = async () => {
      await prepareLocalSocialData(visitorId, originPoint, demoCityId)
      return data.listBlockedUsers(visitorId)
    }
    loadBlocked().then(
      (page) => {
        if (!alive) return
        setBlockedState({
          status: 'ready',
          items: page.items,
          nextCursor: page.nextCursor,
          total: page.total,
          loadingMore: false,
          moreError: null,
        })
      },
      (error: unknown) => {
        if (!alive) return
        setBlockedState({ status: 'error', reason: errorReason(error, '黑名单没加载出来，请稍后重试') })
      },
    )
    return () => {
      alive = false
    }
  }, [visitorId, isSite, originPoint, demoCityId, blockTick, blockedReloadTick])

  useLayoutEffect(() => {
    if (settingsState.status === 'ready') {
      privacyRef.current = settingsState.privacy
    }
  }, [settingsState])

  function goBack() {
    if (canHistoryBack()) navigate(-1)
    else navigate('/me')
  }

  const currentPolicy: DmRequestPolicy = settingsState.status === 'ready' ? settingsState.policy : 'everyone'
  const currentPrivacy: PrivacySettings = settingsState.status === 'ready' ? settingsState.privacy : DEFAULT_PRIVACY
  const policyDisabled = isSite || !isActiveFormal || settingsState.status !== 'ready' || policySaving
  // 游客不能改隐私开关（契约 v1.3-4 §7.3 统一 auth_required）：开关置灰并给登录引导，不再先乐观切换再被拒
  const privacyDisabled = isSite || isCooling || !isRegistered || settingsState.status !== 'ready'
  /** 私信请求单选组下方是否有说明块（游客 / 冷静期 / 站点模式）：有时末项不是卡片的最后一行 */
  const hasPolicyFooter = isSite || !isRegistered || isCooling
  /** 游客登录引导：说明块按钮与点置灰开关共用（design-v1.3-4b 中：点置灰开关不再毫无反馈） */
  const openGuestLogin = (topic: 'dm' | 'visibility' = 'visibility') => {
    toast.dismiss()
    setAuthTopic(topic)
    setAuthOpen(true)
  }
  const guestPress = !isSite && !isRegistered ? () => openGuestLogin('visibility') : undefined
  const guestDmPress = !isSite && !isRegistered ? () => openGuestLogin('dm') : undefined

  const selectPolicy = useCallback(
    async (next: DmRequestPolicy) => {
      if (isSite || !isActiveFormal || settingsState.status !== 'ready' || policySavingRef.current) return
      const prev = settingsState.policy
      if (prev === next) return
      policySavingRef.current = true
      setPolicySaving(true)
      setSettingsState((curr) => (curr.status === 'ready' ? { ...curr, policy: next } : curr))
      try {
        const saved = await data.setDmRequestPolicy(visitorId, next)
        setSettingsState((curr) => (curr.status === 'ready' ? { ...curr, policy: saved } : curr))
        commitDmWrite(visitorId)
      } catch (error) {
        setSettingsState((curr) => (curr.status === 'ready' ? { ...curr, policy: prev } : curr))
        toast.error(errorReason(error, '设置未保存，请稍后重试'), { id: 'privacy-dm-policy' })
      } finally {
        policySavingRef.current = false
        setPolicySaving(false)
      }
    },
    [isSite, isActiveFormal, settingsState, visitorId],
  )

  function handlePolicyKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = DM_POLICY_OPTIONS.findIndex((item) => item.value === currentPolicy)
    const last = DM_POLICY_OPTIONS.length - 1
    let nextIndex = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = index === last ? 0 : index + 1
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = index === 0 ? last : index - 1
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = last
    }
    const target = DM_POLICY_OPTIONS[nextIndex]
    if (!target) return
    event.preventDefault()
    policyBtnRefs.current.get(target.value)?.focus()
    if (!policyDisabled) {
      void selectPolicy(target.value)
    }
  }

  async function togglePrivacy(key: keyof PrivacySettings, nextVal: boolean) {
    if (isSite || isCooling || !isRegistered || settingsState.status !== 'ready' || privacySavingRef.current[key]) return
    const prevVal = privacyRef.current[key]
    const optimistic = { ...privacyRef.current, [key]: nextVal }
    privacyRef.current = optimistic
    setSettingsState((curr) => (curr.status === 'ready' ? { ...curr, privacy: optimistic } : curr))
    privacySavingRef.current = { ...privacySavingRef.current, [key]: true }
    setPrivacySaving((curr) => ({ ...curr, [key]: true }))
    try {
      const saved = await data.setPrivacySettings(visitorId, { [key]: nextVal })
      const merged = { ...privacyRef.current, [key]: saved[key] }
      privacyRef.current = merged
      setSettingsState((curr) => (curr.status === 'ready' ? { ...curr, privacy: merged } : curr))
      await persistPrivacySettings(visitorId)
      notifySocialChanged()
    } catch (error) {
      const rolledBack = { ...privacyRef.current, [key]: prevVal }
      privacyRef.current = rolledBack
      setSettingsState((curr) => (curr.status === 'ready' ? { ...curr, privacy: rolledBack } : curr))
      toast.error(errorReason(error, '设置未保存，请稍后重试'), { id: `privacy-${key}` })
    } finally {
      privacySavingRef.current = { ...privacySavingRef.current, [key]: false }
      setPrivacySaving((curr) => ({ ...curr, [key]: false }))
    }
  }

  async function handleLoadMoreBlocked() {
    if (blockedState.status !== 'ready' || !blockedState.nextCursor || blockedState.loadingMore) return
    const cursor = blockedState.nextCursor
    setBlockedState((curr) => (curr.status === 'ready' ? { ...curr, loadingMore: true, moreError: null } : curr))
    try {
      const page = await data.listBlockedUsers(visitorId, { cursor })
      setBlockedState((curr) => {
        if (curr.status !== 'ready') return curr
        const seen = new Set(curr.items.map((item) => item.user.id))
        return {
          ...curr,
          items: [...curr.items, ...page.items.filter((item) => !seen.has(item.user.id))],
          nextCursor: page.nextCursor,
          total: page.total,
          loadingMore: false,
          moreError: null,
        }
      })
    } catch (error) {
      setBlockedState((curr) =>
        curr.status === 'ready'
          ? { ...curr, loadingMore: false, moreError: errorReason(error, '没加载出来，请稍后重试') }
          : curr,
      )
    }
  }

  async function handleConfirmUnblock(target: BlockedUserView): Promise<boolean> {
    try {
      await data.unblock(visitorId, target.user.id)
      await persistLocalSession(visitorId)
      setBlockedState((curr) => {
        if (curr.status !== 'ready') return curr
        const nextItems = curr.items.filter((item) => item.user.id !== target.user.id)
        return {
          ...curr,
          items: nextItems,
          total: Math.max(0, curr.total - 1),
        }
      })
      notifyBlocked()
      toast.success('已解除拉黑', { id: 'privacy-unblocked' })
      return true
    } catch (error) {
      toast.error(errorReason(error, '没解除成功，请稍后重试'), {
        id: 'privacy-unblocked',
        position: 'top-center',
      })
      return false
    }
  }

  return (
    <div data-testid="privacy-page" className="pb-6">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg pr-4 pl-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="返回我的"
          data-testid="privacy-back"
          className={cx(
            'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text',
            press,
          )}
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>
        <h1 tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold outline-none">
          隐私与安全
        </h1>
      </header>

      <div className="px-4 pt-4">
        {isSite ? (
          <p
            role="status"
            data-testid="privacy-site-note"
            className="mb-4 flex items-center gap-2 rounded-card bg-subtle px-4 py-3 text-xs text-text-secondary text-pretty"
          >
            <CloudOff size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
            <span>当前站点模式暂不支持修改隐私设置与解除拉黑。</span>
          </p>
        ) : null}

        {settingsState.status === 'error' ? (
          <div className="mb-6 rounded-card bg-surface" data-testid="privacy-settings-error">
            <EmptyState
              icon={CloudOff}
              title="隐私设置没加载出来"
              description={settingsState.reason}
              action={
                <Button
                  variant="secondary"
                  className="px-6"
                  onClick={() => {
                    setSettingsState({ status: 'loading' })
                    setSettingsReloadTick((t) => t + 1)
                  }}
                >
                  重试
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* 分组 1 · 谁能给我发消息请求 */}
            <section aria-labelledby="privacy-dm-policy-heading" data-testid="privacy-dm-policy-section">
              <h2 id="privacy-dm-policy-heading" className="mb-2 px-4 text-xs text-text-secondary">
                谁能给我发消息请求
              </h2>

              <div className="overflow-hidden rounded-card bg-surface">
                <div
                  role="radiogroup"
                  aria-labelledby="privacy-dm-policy-heading"
                  aria-describedby={policyNoteId}
                  onKeyDown={handlePolicyKeyDown}
                  className="divide-y divide-line"
                >
                  {DM_POLICY_OPTIONS.map((opt, idx) => {
                    const selected = currentPolicy === opt.value
                    const disabled = policyDisabled
                    // 单选组包在一层 div 里，命不中 index.css 的首末行圆角选择器：首项、无底部说明时的末项自己补圆角（design-v1.1-4 L-1）
                    const isFirst = idx === 0
                    const isLast = idx === DM_POLICY_OPTIONS.length - 1 && !hasPolicyFooter
                    return (
                      <button
                        key={opt.value}
                        ref={(node) => {
                          if (node) policyBtnRefs.current.set(opt.value, node)
                          else policyBtnRefs.current.delete(opt.value)
                        }}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-disabled={disabled || undefined}
                        tabIndex={selected ? 0 : -1}
                        data-testid={opt.testId}
                        onClick={() => {
                          if (!disabled) void selectPolicy(opt.value)
                          else guestDmPress?.()
                        }}
                        className={cx(
                          'focus-ring-inset flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-[background-color] duration-micro',
                          isFirst && 'rounded-t-card',
                          isLast && 'rounded-b-card',
                          disabled ? 'cursor-default opacity-50' : 'cursor-pointer hover:bg-subtle',
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className={cx('block text-sm', selected && !disabled ? 'font-medium text-text' : 'text-text')}>
                            {opt.label}
                          </span>
                          <span className="mt-0.5 block text-xs text-text-secondary text-pretty">
                            {opt.description}
                          </span>
                        </span>
                        <span
                          aria-hidden
                          className={cx(
                            'flex size-[22px] shrink-0 items-center justify-center rounded-full transition-colors duration-micro',
                            selected ? 'bg-text text-bg' : 'border border-line-strong bg-transparent',
                          )}
                        >
                          {selected ? <Check size={14} strokeWidth={2.5} /> : null}
                        </span>
                      </button>
                    )
                  })}
                </div>

                {!isSite && !isRegistered ? (
                  <div className="border-t border-line px-4 py-3">
                    <p className="text-xs text-text-secondary text-pretty">
                      游客身份暂不支持接收或设置私信消息请求，升级正式账号后可随时调整。
                    </p>
                    <div className="mt-2.5">
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="privacy-upgrade-trigger"
                        onClick={() => openGuestLogin('dm')}
                      >
                        升级正式账号
                      </Button>
                    </div>
                  </div>
                ) : !isSite && isCooling ? (
                  <p className="border-t border-line px-4 py-3 text-xs text-text-secondary text-pretty">
                    账号处于注销冷静期，撤销注销后才能修改私信请求权限。
                  </p>
                ) : isSite ? (
                  <p className="border-t border-line px-4 py-3 text-xs text-text-secondary text-pretty">
                    当前站点模式暂不支持修改私信请求权限。
                  </p>
                ) : null}
              </div>

              <p id={policyNoteId} className="mt-2 px-4 text-xs text-text-secondary text-pretty">
                互相关注和搭子始终可直接发私信，不受此限制。
              </p>
            </section>

            {/* 分组 2 · 主页与搜索隐私 */}
            <section
              aria-labelledby="privacy-visibility-heading"
              data-testid="privacy-visibility-section"
              className="mt-8"
            >
              <h2 id="privacy-visibility-heading" className="mb-2 px-4 text-xs text-text-secondary">
                主页与搜索隐私
              </h2>
              <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                <SwitchRow
                  label="隐藏我的关注和粉丝列表"
                  hint="开启后他人仍能看到关注与粉丝数，但打不开具体名单"
                  checked={currentPrivacy.hideFollowLists}
                  disabled={privacyDisabled || Boolean(privacySaving.hideFollowLists)}
                  onChange={(next) => void togglePrivacy('hideFollowLists', next)}
                  onDisabledPress={guestPress}
                  testId="privacy-hide-follows"
                />
                <SwitchRow
                  label="不允许通过昵称搜到我"
                  hint="开启后不会出现在昵称搜索结果中，仍可通过引力号直达"
                  checked={currentPrivacy.hideFromNicknameSearch}
                  disabled={privacyDisabled || Boolean(privacySaving.hideFromNicknameSearch)}
                  onChange={(next) => void togglePrivacy('hideFromNicknameSearch', next)}
                  onDisabledPress={guestPress}
                  testId="privacy-hide-search"
                />
                <SwitchRow
                  label="个性化内容推荐"
                  hint="关闭后广场「发现」流将回退按全局热度与时间排序"
                  checked={currentPrivacy.personalizeEnabled ?? true}
                  disabled={privacyDisabled || Boolean(privacySaving.personalizeEnabled)}
                  onChange={(next) => void togglePrivacy('personalizeEnabled', next)}
                  onDisabledPress={guestPress}
                  testId="privacy-personalize"
                />
              </div>
              {isSite ? (
                <p data-testid="privacy-visibility-disabled-note" className="mt-2 px-4 text-xs text-text-secondary text-pretty">
                  当前站点模式暂不支持修改主页与搜索隐私。
                </p>
              ) : !isRegistered ? (
                <div data-testid="privacy-visibility-disabled-note" className="mt-2 px-4">
                  <p className="text-xs text-text-secondary text-pretty">游客的主页不对外展示，登录正式账号后再调整这些开关。</p>
                  <div className="mt-2.5">
                    <Button
                      type="button"
                      variant="secondary"
                      data-testid="privacy-visibility-login"
                      onClick={() => openGuestLogin('visibility')}
                    >
                      登录正式账号
                    </Button>
                  </div>
                </div>
              ) : isCooling ? (
                <p data-testid="privacy-visibility-disabled-note" className="mt-2 px-4 text-xs text-text-secondary text-pretty">
                  账号处于注销冷静期，撤销注销后才能修改隐私开关。
                </p>
              ) : null}
            </section>
          </>
        )}

        {/* 分组 3 · 黑名单 */}
        <section aria-labelledby="privacy-blacklist-heading" data-testid="privacy-blacklist-section" className="mt-8">
          <div className="mb-2 flex items-baseline justify-between px-4">
            <h2
              ref={blacklistHeadingRef}
              id="privacy-blacklist-heading"
              tabIndex={-1}
              className="text-xs text-text-secondary outline-none"
            >
              黑名单
            </h2>
            {!isSite && blockedState.status === 'ready' && blockedState.total > 0 ? (
              <p className="text-xs text-text-secondary tnum" data-testid="privacy-blacklist-count">
                已拉黑 {blockedState.total} 人
              </p>
            ) : null}
          </div>

          {isSite ? (
            <div className="rounded-card bg-surface">
              <EmptyState
                icon={Shield}
                title="当前站点模式暂不支持管理黑名单"
                description="在本地或演示模式下，可以在这里查看已拉黑的用户并随时解除。"
              />
            </div>
          ) : blockedState.status === 'loading' ? (
            <BlacklistSkeleton />
          ) : blockedState.status === 'error' ? (
            <div className="rounded-card bg-surface" data-testid="privacy-blacklist-error">
              <EmptyState
                icon={CloudOff}
                title="黑名单没加载出来"
                description={blockedState.reason}
                action={
                  <Button
                    variant="secondary"
                    className="px-6"
                    onClick={() => {
                      setBlockedState({ status: 'loading' })
                      setBlockedReloadTick((t) => t + 1)
                    }}
                  >
                    重试
                  </Button>
                }
              />
            </div>
          ) : blockedState.items.length === 0 ? (
            <div className="rounded-card bg-surface" data-testid="privacy-blacklist-empty">
              <EmptyState
                icon={ShieldCheck}
                title="还没有拉黑过任何人"
                description="在信号、帖子、评论或私信里拉黑的用户会显示在这里，你可以随时解除。"
              />
            </div>
          ) : (
            <>
              <ul data-testid="privacy-blacklist" className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                {blockedState.items.map((item) => {
                  const subline = item.user.sliceId
                    ? item.bio
                      ? `${item.user.sliceId} · ${item.bio}`
                      : `引力号：${item.user.sliceId}`
                    : item.bio || (item.user.isDemo ? '演示用户' : '游客身份')
                  return (
                    <li
                      key={item.user.id}
                      data-testid="privacy-blocked-row"
                      data-visitor-id={item.user.id}
                      className="flex min-h-14 items-center gap-3 px-4 py-3"
                    >
                      <VisitorAvatar
                        seed={item.user.avatarSeed}
                        avatarUrl={item.user.avatarUrl}
                        size={40}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                          <span className="min-w-[3.5em] max-w-full truncate text-sm font-medium text-text">
                            {item.user.name}
                          </span>
                          {item.user.isDemo ? <DemoBadge quiet /> : null}
                        </div>
                        <p className={cx('mt-0.5 truncate text-xs text-text-secondary', item.user.sliceId && 'tnum')}>
                          {subline}
                        </p>
                        <p className="mt-0.5 text-xs text-text-secondary tnum">
                          拉黑于 {formatRecordTime(item.blockedAt)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="privacy-unblock-trigger"
                        aria-label={`解除拉黑 ${item.user.name}`}
                        onClick={() => setUnblockTarget(item)}
                        className="shrink-0 px-3.5"
                      >
                        解除拉黑
                      </Button>
                    </li>
                  )
                })}
              </ul>

              {blockedState.nextCursor ? (
                <div className="mt-4">
                  {blockedState.moreError ? (
                    <p role="alert" className="mb-2 text-center text-xs text-text-secondary">
                      {blockedState.moreError}
                    </p>
                  ) : null}
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="privacy-blacklist-load-more"
                    aria-busy={blockedState.loadingMore || undefined}
                    aria-disabled={blockedState.loadingMore || undefined}
                    onClick={() => void handleLoadMoreBlocked()}
                    className="w-full"
                  >
                    {blockedState.loadingMore ? '正在加载…' : blockedState.moreError ? '重试' : '加载更多'}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>

      <UnblockConfirmSheet
        target={unblockTarget}
        onClose={() => setUnblockTarget(null)}
        returnFallback={() => blacklistHeadingRef.current}
        onConfirm={handleConfirmUnblock}
      />

      <LazySheet open={authOpen}>
        <AuthDrawer
          open={authOpen}
          onOpenChange={setAuthOpen}
          target={{ mode: 'upgrade' }}
          visitorId={visitorId}
          currentName={me.name}
          descriptionHint={
            authTopic === 'dm'
              ? '升级正式账号并获得引力号后，可设置谁能给你发消息请求。'
              : '升级正式账号并获得引力号后，可调整主页与搜索隐私。'
          }
          onAccountUpdated={(next) => {
            applyAccount(next)
            setSettingsReloadTick((t) => t + 1)
          }}
          onAuthenticated={switchAccountSession}
        />
      </LazySheet>
    </div>
  )
}

function UnblockConfirmSheet({
  target,
  onClose,
  returnFallback,
  onConfirm,
}: {
  target: BlockedUserView | null
  onClose: () => void
  returnFallback: () => HTMLElement | null
  onConfirm: (target: BlockedUserView) => Promise<boolean>
}) {
  const open = target !== null
  const returnFocus = useReturnFocus(open, returnFallback)
  const [displayTarget, setDisplayTarget] = useState<BlockedUserView | null>(target)
  const [wasOpen, setWasOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const goneAfterClose = useRef(false)

  if (target !== null && target !== displayTarget) {
    setDisplayTarget(target)
  }
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setBusy(false)
  }

  useEffect(() => {
    if (open) {
      goneAfterClose.current = false
    }
  }, [open])

  async function confirm() {
    if (!target || busy) return
    setBusy(true)
    const ok = await onConfirm(target)
    setBusy(false)
    if (!ok) return
    goneAfterClose.current = true
    onClose()
  }

  const name = displayTarget?.user.name ?? ''

  return (
    <SheetRoot
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onClose()
      }}
      shouldScaleBackground={false}
      autoFocus
    >
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={(event) => returnFocus(event, { preferFallback: goneAfterClose.current })}
          data-testid="privacy-unblock-sheet"
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title asChild>
              <h2 tabIndex={-1} className="text-base font-semibold break-words outline-none">
                解除拉黑 {name}？
              </h2>
            </Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
              确认解除拉黑后的影响：
            </Drawer.Description>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(16px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
            <ul className="flex flex-col gap-2 rounded-card bg-surface px-4 py-3 text-sm">
              <li>解除后，你们可以重新看到彼此的信号和帖子</li>
              <li>之前已清空的关注、搭子和私信不会自动恢复</li>
            </ul>
            <div className="mt-3 flex justify-end gap-2">
              <Button variant="text" disabled={busy} onClick={onClose}>
                先不
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                data-testid="privacy-unblock-confirm"
                onClick={() => void confirm()}
                className="bg-text! px-6 text-bg!"
              >
                {busy ? '正在解除…' : '确定解除'}
              </Button>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}

function BlacklistSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载黑名单"
      data-testid="privacy-blacklist-skeleton"
      className="divide-y divide-line overflow-hidden rounded-card bg-surface"
    >
      {[0, 1].map((i) => (
        <div key={i} className="flex motion-safe:animate-pulse items-center gap-3 px-4 py-3">
          <span className="size-10 shrink-0 rounded-full bg-subtle" />
          <div className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 w-24 rounded-full bg-subtle" />
            <span className="h-3 w-36 rounded-full bg-subtle" />
          </div>
          <span className="h-11 w-20 shrink-0 rounded-card bg-subtle" />
        </div>
      ))}
    </div>
  )
}
