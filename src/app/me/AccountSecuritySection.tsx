import { Link } from 'react-router-dom'
import { ChevronRight, Hash, KeyRound, LogOut, Mail, Shield, Smartphone, UserX } from 'lucide-react'
import type { AccountView, AuthIdentityView } from '@/data'
import { useDataMode } from '@/app/dataMode'
import type { AuthDrawerTarget } from '@/app/me/AuthDrawer'
import { Button } from '@/components/Button'
import { InlineButton } from '@/components/InlineButton'

export interface AccountSecuritySectionProps {
  account: AccountView | null
  pendingReservedSliceId: string | null
  onOpenAuth: (target: AuthDrawerTarget) => void
  onOpenAdminSliceId: () => void
  onLogout: () => void
  onOpenDeleteAccount: () => void
}

export function AccountSecuritySection({
  account,
  pendingReservedSliceId,
  onOpenAuth,
  onOpenAdminSliceId,
  onLogout,
  onOpenDeleteAccount,
}: AccountSecuritySectionProps) {
  const isLocalMode = useDataMode() !== 'site'
  const isRegistered = Boolean(account?.isRegistered)

  const identities = account?.identities ?? []
  const phoneIdentity = identities.find((item) => item.provider === 'phone') ?? null
  const emailIdentity = identities.find((item) => item.provider === 'email') ?? null
  const canUnbind = identities.length >= 2

  return (
    <section aria-labelledby="me-security" className="mt-8">
      <h2 id="me-security" className="mb-2 px-4 text-xs text-text-secondary">
        账号与安全
      </h2>

      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        <li>
          <Link
            to="/me/privacy"
            data-testid="me-privacy-entry"
            className="focus-ring-inset flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
          >
            <Shield size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block">隐私与安全</span>
              <span className="block text-xs text-text-secondary">黑名单、私信请求、列表与搜索隐私</span>
            </span>
            <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
          </Link>
        </li>

        {isRegistered ? (
          <>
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
            <li className="flex min-h-12 items-center gap-3 px-4 py-3 text-sm">
              <KeyRound size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">微信 / Apple 登录</span>
              <span className="shrink-0 text-xs text-text-secondary">主体认证后开放</span>
            </li>
          </>
        ) : null}

        {isLocalMode ? (
          <li>
            <button
              type="button"
              data-testid="admin-slice-id-trigger"
              onClick={onOpenAdminSliceId}
              className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
            >
              <Hash size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block">预留靓号分配（管理员）</span>
                {!isRegistered && pendingReservedSliceId ? (
                  <span className="block text-xs text-text-secondary tnum">
                    已选待绑定靓号：{pendingReservedSliceId}
                  </span>
                ) : null}
              </span>
              <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
            </button>
          </li>
        ) : null}
      </ul>

      {isRegistered ? (
        <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card bg-surface">
          <li>
            <button
              type="button"
              data-testid="security-logout-button"
              onClick={onLogout}
              className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
            >
              <LogOut size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">退出登录</span>
              <span className="shrink-0 text-xs text-text-secondary">保留本机账号，可随时找回</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              data-testid="security-delete-account-trigger"
              onClick={onOpenDeleteAccount}
              className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
            >
              <UserX size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1 text-text-secondary">注销账号</span>
              <span className="shrink-0 text-xs text-text-secondary">
                {account?.status === 'pending_deletion' ? '冷静期中' : '7 天冷静期'}
              </span>
              <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
            </button>
          </li>
        </ul>
      ) : null}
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
