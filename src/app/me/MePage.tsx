import { History } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { UpcomingSection } from '@/app/placeholder/PlaceholderPage'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { VisitorAvatar } from '@/components/VisitorAvatar'

/**
 * 我的（`/me`）：顶部身份卡（代号 + 头像，M2-1 起真实可见）；记录与改代号在 M2-2 填满，这里先放空态与预告。
 */
export function MePage() {
  const { me } = useShell()
  const navigate = useNavigate()

  return (
    <div>
      <PageHeader title="我的" />

      <div className="px-4 pt-4">
        <section aria-label="我的代号" className="flex items-center gap-4 rounded-card bg-surface px-4 py-4">
          <VisitorAvatar seed={me.avatarSeed} size={56} />
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold break-words">{me.name}</p>
            <p className="text-xs text-text-secondary text-pretty">进入时随机分配的代号和头像，不用真名</p>
          </div>
        </section>

        <div className="mt-6 rounded-card bg-surface">
          <EmptyState
            icon={History}
            title="还没有记录"
            description="你发起的信号和想加入过的信号，以后都会列在这里。"
            action={
              <Button variant="secondary" className="px-6" onClick={() => navigate('/')}>
                先去看附近的信号
              </Button>
            }
          />
        </div>

        <UpcomingSection
          items={[
            { title: '改代号', detail: '不喜欢这个代号，可以换一个，不用真名' },
            { title: '我发起的、我参与的', detail: '最近的信号和碰头记录' },
            { title: '只放你自己的记录', detail: '不做关注和粉丝，别人看不到这一页' },
          ]}
        />
      </div>
    </div>
  )
}
