import { CircleUser, Images, MessageCircle, type LucideIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'

interface Upcoming {
  title: string
  detail: string
}

interface PlaceholderProps {
  title: string
  icon: LucideIcon
  heading: string
  description: string
  upcoming: Upcoming[]
}

/**
 * 还没开发的页面：大白话说清这里以后会有什么，不放假数据；唯一的操作把人带回附近页。
 * 标题 h1 可接焦点（换页时外壳把焦点交给它）。
 */
function Placeholder({ title, icon, heading, description, upcoming }: PlaceholderProps) {
  const navigate = useNavigate()
  return (
    <div>
      <PageHeader title={title} />

      <div className="px-4 pt-4">
        <div className="rounded-card bg-surface">
          <EmptyState
            icon={icon}
            title={heading}
            description={description}
            action={
              <Button variant="secondary" className="px-6" onClick={() => navigate('/')}>
                先去看附近的信号
              </Button>
            }
          />
        </div>

        <section aria-labelledby="upcoming" className="mt-8">
          <h2 id="upcoming" className="mb-2 px-4 text-xs text-text-secondary">
            以后这里会有
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {upcoming.map((item) => (
              <li key={item.title} className="px-4 py-3">
                <p className="text-sm font-medium">{item.title}</p>
                <p className="text-xs text-text-secondary text-pretty">{item.detail}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}

export function PlazaPlaceholder() {
  return (
    <Placeholder
      title="广场"
      icon={Images}
      heading="广场还在做"
      description="以后可以在这里发几张照片或一段短视频，说说今天在做什么。发帖的人还能把它转成信号，约附近的人一起去。"
      upcoming={[
        { title: '图文和短视频', detail: '最多 9 张图，或一段 60 秒以内的视频' },
        { title: '按城市和话题看', detail: '默认看你所在的城市，也可以只看咖啡、篮球这些话题' },
        { title: '同感、评论、收藏', detail: '喜欢就点个同感。不做关注和粉丝' },
        { title: '一键转成信号', detail: '把一条分享变成一次线下组局' },
      ]}
    />
  )
}

export function MessagesPlaceholder() {
  return (
    <Placeholder
      title="消息"
      icon={MessageCircle}
      heading="约好的碰头会出现在这里"
      description="你想加入的信号被同意了，或者你同意了别人，就会多一个临时碰头房间，用来说清在哪儿见。"
      upcoming={[
        { title: '只有你们两个人看得到', detail: '用快捷短语和 40 字以内的短消息约地方' },
        { title: '用完就收起', detail: '信号结束 2 小时后，房间变成只读' },
        { title: '不做长期私聊', detail: '见完面就散，不用加好友' },
      ]}
    />
  )
}

export function MePlaceholder() {
  return (
    <Placeholder
      title="我的"
      icon={CircleUser}
      heading="你的代号和记录"
      description="进入时已经给你分了一个随机代号和头像，不用注册。以后在这里改代号，看看自己发起过、参与过的信号。"
      upcoming={[
        { title: '代号和头像', detail: '随机生成，可以改，不用真名' },
        { title: '我发起的、我参与的', detail: '最近的信号和碰头记录' },
        { title: '不做关注和粉丝', detail: '这里只放你自己的记录' },
      ]}
    />
  )
}
