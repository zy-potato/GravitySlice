import { useLocation, useNavigate } from 'react-router-dom'
import { DraftList } from '@/app/plaza/DraftList'
import { useShell } from '@/app/shell/ShellContext'
import { BackHeader } from '@/components/BackHeader'

/**
 * 草稿箱（`/me/drafts`，DATA §38.4）：这台设备上本账号的草稿，最近改的在前。
 * 点一篇 → 去广场打开发帖抽屉续写（带着 { openDraft }，广场页接住后读进来）；单条删除二次确认。
 * 本机库用不了时列表给一句说明（我的页那边入口本来就隐藏，这里兜直接打开链接的情况）。
 */
export function DraftsPage() {
  const { visitorId, requireRegistered } = useShell()
  const navigate = useNavigate()
  const fromMe = (useLocation().state as { fromMe?: boolean } | null)?.fromMe === true

  return (
    <div data-testid="drafts-page">
      <BackHeader
        title="草稿箱"
        backLabel="返回我的"
        backTestId="drafts-back"
        onBack={() => (fromMe ? navigate(-1) : navigate('/me'))}
      />
      <div className="px-4 pt-3 pb-8">
        <p className="mb-3 text-xs text-text-secondary text-pretty">
          写到一半关掉发帖抽屉，会自动存在这里。点一篇接着写，发出去后草稿自动删掉。
        </p>
        <DraftList
          visitorId={visitorId}
          onPick={(id) =>
            requireRegistered(() => navigate('/plaza', { state: { openDraft: id } }), '登录后就能接着写这篇草稿。')
          }
          emptyHint="在广场点「发帖」写几句，没发就关掉，下次从这里接着写。"
        />
      </div>
    </div>
  )
}
