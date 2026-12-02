import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, Hash, KeyRound, LogIn, Mail, Smartphone, UserRoundPlus } from 'lucide-react'
import { fetchPublicConfig, type AccountView, type AuthIdentityView } from '@/data'
import { useDataMode } from '@/app/dataMode'
import type { AuthDrawerTarget } from '@/app/me/AuthDrawer'
import { Button } from '@/components/Button'
import { InlineButton } from '@/components/InlineButton'

export interface AccountSecuritySectionProps {
  account: AccountView | null
  pendingReservedSliceId: string | null
  onOpenAuth: (target: AuthDrawerTarget) => void
  onOpenAdminSliceId: () => void
  /** 「登录密码」行（DATA §39.3）：正式账号才有；由设置页决定内容 */
  passwordRow?: ReactNode
}

const row =
  'focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]'

/**
 * 设置 → 账号与安全（DATA §39.3 ①）：正式账号为引力号（只读）、手机号 / 邮箱（绑定 / 换绑 / 解绑，沿用 §32）、
 * 登录密码、微信 / Apple 占位；游客为升级 / 登录两行。管理员靓号分配只在 local 模式出现。
 */
export function AccountSecuritySection({
  account,
  pendingReservedSliceId,
  onOpenAuth,
  onOpenAdminSliceId,
  passwordRow,
}: AccountSecuritySectionProps) {
  const mode = useDataMode()
  const isLocalMode = mode === 'local' || mode === 'fallback'
  const isRegistered = Boolean(account?.isRegistered)
  const [phoneAllowed, setPhoneAllowed] = useState(true)

  useEffect(() => {
    if (mode !== 'api') return
    let alive = true
    void fetchPublicConfig('api').then((cfg) => {
      if (alive) setPhoneAllowed(cfg.authProviders.includes('phone'))
    })
    return () => {
      alive = false
    }
  }, [mode])

  const identities = account?.identities ?? []
  const phoneIdentity = identities.find((item) => item.provider === 'phone') ?? null
  const emailIdentity = identities.find((item) => item.provider === 'email') ?? null
  const canUnbind = identities.length >= 2

  return (
    <section aria-labelledby="settings-account" data-testid="settings-account">
      <h2 id="settings-account" className="mb-2 px-4 text-xs text-text-secondary">
        账号与安全
      </h2>

      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {isRegistered ? (
          <>
            <li className="flex min-h-12 items-center gap-3 px-4 py-3 text-sm" data-testid="settings-slice-id-row">
              <Hash size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">引力号</span>
              <span className="shrink-0 text-text-secondary tnum" data-testid="settings-slice-id">
                {account?.sliceId}
              </span>
            </li>
            {phoneAllowed || phoneIdentity ? (
              <IdentityBindingRow
                rowTestId="security-phone-row"
                bindTestId="security-phone-bind"
                rebindTestId="security-phone-rebind"
                unbindTestId="security-phone-unbind"
                icon={Smartphone}
                label="手机号"
                identity={phoneIdentity}
                canUnbind={canUnbind}
                onBind={() => onOpenAuth({ mode: 'bind', initialProvider: 'phone' })}
                onRebind={(identity) => onOpenAuth({ mode: 'rebind', identity })}
                onUnbind={(identity) => onOpenAuth({ mode: 'unbind', identity })}
              />
            ) : null}
            <IdentityBindingRow
              rowTestId="security-email-row"
              bindTestId="security-email-bind"
              rebindTestId="security-email-rebind"
              unbindTestId="security-email-unbind"
              icon={Mail}
              label="邮箱"
              identity={emailIdentity}
              canUnbind={canUnbind}
              onBind={() => onOpenAuth({ mode: 'bind', initialProvider: 'email' })}
              onRebind={(identity) => onOpenAuth({ mode: 'rebind', identity })}
              onUnbind={(identity) => onOpenAuth({ mode: 'unbind', identity })}
            />
            {passwordRow}
            <li className="flex min-h-12 items-center gap-3 px-4 py-3 text-sm">
              <KeyRound size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">微信 / Apple 登录</span>
              <span className="shrink-0 text-xs text-text-secondary">主体认证后开放</span>
            </li>
          </>
        ) : (
          <>
            <li>
              <button
                type="button"
                data-testid="settings-upgrade-trigger"
                onClick={() => onOpenAuth({ mode: 'upgrade' })}
                className={row}
              >
                <UserRoundPlus size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block">升级正式账号</span>
                  <span className="block text-xs text-text-secondary text-pretty">
                    {phoneAllowed ? '绑定手机号或邮箱，领取专属引力号，本机内容全部保留' : '绑定邮箱，领取专属引力号，本机内容全部保留'}
                    {pendingReservedSliceId ? (
                      <>
                        （已选预留靓号 <span className="tnum">{pendingReservedSliceId}</span>）
                      </>
                    ) : null}
                  </span>
                </span>
                <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              </button>
            </li>
            <li>
              <button
                type="button"
                data-testid="settings-login-trigger"
                onClick={() => onOpenAuth({ mode: 'login', context: 'guest' })}
                className={row}
              >
                <LogIn size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                <span className="flex-1">登录已有账号</span>
                <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              </button>
            </li>
          </>
        )}

        {isLocalMode ? (
          <li>
            <button type="button" data-testid="admin-slice-id-trigger" onClick={onOpenAdminSliceId} className={row}>
              <Hash size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block">预留靓号分配（管理员）</span>
                {!isRegistered && pendingReservedSliceId ? (
                  <span className="block text-xs text-text-secondary tnum">已选待绑定靓号：{pendingReservedSliceId}</span>
                ) : null}
              </span>
              <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  )
}

function IdentityBindingRow({
  rowTestId,
  bindTestId,
  rebindTestId,
  unbindTestId,
  icon: Icon,
  label,
  identity,
  canUnbind,
  onBind,
  onRebind,
  onUnbind,
}: {
  rowTestId: string
  bindTestId: string
  rebindTestId: string
  unbindTestId: string
  icon: typeof Smartphone
  label: string
  identity: AuthIdentityView | null
  canUnbind: boolean
  onBind: () => void
  onRebind: (identity: AuthIdentityView) => void
  onUnbind: (identity: AuthIdentityView) => void
}) {
  if (!identity) {
    return (
      <li data-testid={rowTestId}>
        <button
          type="button"
          data-testid={bindTestId}
          onClick={onBind}
          className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
        >
          <Icon size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
          <span className="flex-1">{label}</span>
          <span className="shrink-0 text-xs text-text-secondary">去绑定</span>
          <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
        </button>
      </li>
    )
  }

  return (
    <li data-testid={rowTestId} className="flex min-h-12 items-center gap-3 px-4 py-2.5 text-sm">
      <Icon size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
      <div className="min-w-0 flex-1">
        <span className="block text-sm">{label}</span>
        <span className="block truncate text-xs text-text-secondary tnum">{identity.maskedIdentifier}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <InlineButton
          type="button"
          variant="secondary"
          data-testid={rebindTestId}
          aria-label={`换绑${label}`}
          onClick={() => onRebind(identity)}
        >
          换绑
        </InlineButton>
        {canUnbind ? (
          <Button
            type="button"
            variant="text"
            data-testid={unbindTestId}
            aria-label={`解绑${label}`}
            onClick={() => onUnbind(identity)}
            className="px-2.5! text-xs"
          >
            解绑
          </Button>
        ) : null}
      </div>
    </li>
  )
}
