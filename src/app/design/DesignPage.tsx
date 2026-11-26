import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useReduceMotion } from '@/components/motionPreference'
import { Moon, Radar, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { CardLikeButton, PostActionBar } from '@/app/plaza/PostActions'
import { PostVideoPlayer } from '@/app/plaza/PostVideoPlayer'
import { responseSummary } from '@/app/shell/useResponses'
import { AppToaster } from '@/components/AppToaster'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmitDrawer } from '@/components/EmitDrawer'
import { placeToEmitPlace } from '@/components/emit-place'
import { EmptyState } from '@/components/EmptyState'
import { GroupList, GroupListItem } from '@/components/GroupList'
import { MySignalCard } from '@/components/MySignalCard'
import { ResponderList } from '@/components/ResponderList'
import { SignalCard } from '@/components/SignalCard'
import { SliceBar } from '@/components/SliceBar'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES, type SliceKey, type SliceMeta } from '@/components/slices'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { AVATAR_COMBINATIONS } from '@/components/avatar'
import { DEFAULT_PLACE } from '@/lib/location'
import type { PostVideo, ResponseStatus, ResponseView } from '@/data'

/** 头像色板用的固定种子：结果确定，便于截图对比 */
const AVATAR_SAMPLE_SEEDS = Array.from({ length: 24 }, (_, i) => `sample${String(i).padStart(2, '0')}`)

const COFFEE_SLICE: SliceMeta = SLICES.find((s) => s.key === 'coffee') ?? {
  key: 'coffee',
  name: '咖啡',
  color: 'var(--slice-coffee)',
}

const BASE_COLORS = [
  { label: '底色 bg', css: 'var(--bg)' },
  { label: '列表面 surface', css: 'var(--surface)' },
  { label: '次级填充 subtle', css: 'var(--subtle)' },
  { label: '文字 text', css: 'var(--text)' },
  { label: '次级文字 text-secondary', css: 'var(--text-secondary)' },
  { label: '分隔线 line', css: 'var(--line)' },
  { label: '强调色 accent（候选 A · 待选定）', css: 'var(--accent)' },
  { label: '危险 danger', css: 'var(--danger)' },
]

const ACCENT_CANDIDATES = [
  {
    name: '候选 A · 信号橙',
    light: '#C2410C',
    dark: '#FB8C3C',
    reason: '黄昏路灯般的暖色信标，自带「限时信号」的紧迫感；与暖灰底色同族，避开 iOS 蓝。',
    active: true,
  },
  {
    name: '候选 B · 松石绿',
    light: '#0F766E',
    dark: '#2DD4BF',
    reason: '线下碰面的街道与户外，冷静克制；与社交产品惯用的蓝紫、紫粉彻底区隔。',
    active: false,
  },
  {
    name: '候选 C · 琥珀金',
    light: '#A16207',
    dark: '#EAB308',
    reason: '「引力」暖光的意象，友好中性；在浅底略低于 AA 上限，深底表现极佳。',
    active: false,
  },
]

/** 播放器展示：两段演示视频（DATA §24.1），测「同时只播一个」 */
const SAMPLE_VIDEOS: { video: PostVideo; label: string }[] = [
  {
    label: '演示视频：傍晚散步，时长 6 秒',
    video: { ref: '/demo/plaza/walk-dusk.mp4', posterRef: '/demo/plaza/walk-dusk-poster.webp', width: 720, height: 1280, durationMs: 6000, focalX: 0.5, focalY: 0.5 },
  },
  {
    label: '演示视频：投篮，时长 5 秒',
    video: { ref: '/demo/plaza/basketball-shot.mp4', posterRef: '/demo/plaza/basketball-shot-poster.webp', width: 1280, height: 720, durationMs: 5000, focalX: 0.78, focalY: 0.5 },
  },
]

const SPACING_SCALE = [4, 8, 12, 16, 24, 32, 48]

const MOTION_TOKENS = [
  { label: '按压反馈', value: 'scale(0.97) · 140ms' },
  { label: '入场', value: 'opacity 0 + scale(0.96) · 200ms' },
  { label: '退场', value: '比入场快约 20% · 160ms' },
  { label: '微交互', value: '120–180ms' },
  { label: '底部抽屉', value: '进 280ms / 出 220ms' },
  { label: '缓动（出场）', value: 'cubic-bezier(0.23, 1, 0.32, 1)' },
  { label: '缓动（位移）', value: 'cubic-bezier(0.77, 0, 0.175, 1)' },
  { label: '缓动（抽屉）', value: 'cubic-bezier(0.32, 0.72, 0, 1)' },
  { label: '切片指示条', value: 'motion layoutId 弹簧 · duration 0.4 / bounce 0.12' },
  { label: '减弱动效偏好', value: '位移缩放关闭，仅保留透明度' },
]

const TYPE_SCALE = [
  { label: '28 / 40 · 页面标题', className: 'text-xl font-semibold', sample: '引力切片' },
  { label: '22 / 32 · 区块标题', className: 'text-lg font-semibold', sample: '附近的信号' },
  { label: '17 / 26 · 正文强调', className: 'text-base font-medium', sample: '下楼买杯咖啡，有人拼单吗' },
  { label: '15 / 22 · 正文', className: 'text-sm', sample: '信号到期后自动消失' },
  { label: '13 / 20 · 辅助信息', className: 'text-xs text-text-secondary', sample: '约 500m · 缺 2 人' },
]

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="text-lg font-semibold">{title}</h2>
      {note ? <p className="mt-1 mb-4 text-xs text-text-secondary">{note}</p> : <div className="mb-4" />}
      {children}
    </section>
  )
}

export function DesignPage() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  )
  const [slice, setSlice] = useState<SliceKey>('fresh-air')
  const [enterKey, setEnterKey] = useState(0)
  const [sampleExpiresAt] = useState(() => new Date(Date.now() + 765_000).toISOString())
  const reduceMotion = useReduceMotion()

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  return (
    <main className="mx-auto min-h-dvh max-w-[480px] bg-bg px-4 pt-8 pb-[max(64px,env(safe-area-inset-bottom))]">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">设计规范</h1>
          <p className="mt-1 text-sm text-text-secondary">
            引力切片 · 内部展示页（M0），示例数据全部写死
          </p>
        </div>
        <Button
          variant="secondary"
          aria-label={theme === 'dark' ? '切换到浅色' : '切换到深色'}
          className="size-11 rounded-full p-0"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? <Sun size={20} strokeWidth={1.5} /> : <Moon size={20} strokeWidth={1.5} />}
        </Button>
      </header>

      <Section
        title="颜色"
        note="90% 以上面积为中性色；全站只有 1 个品牌强调色（主按钮、「在线」状态、切片指示条）"
      >
        <GroupList>
          {BASE_COLORS.map((color) => (
            <GroupListItem
              key={color.label}
              leading={
                <span
                  className="size-8 shrink-0 rounded-[8px] border border-line"
                  style={{ backgroundColor: color.css }}
                />
              }
              label={color.label}
            />
          ))}
        </GroupList>

        <h3 className="mt-8 mb-2 text-sm font-medium">强调色候选（待用户选定）</h3>
        <div className="grid grid-cols-3 gap-2">
          {ACCENT_CANDIDATES.map((candidate) => (
            <div
              key={candidate.name}
              className={`rounded-card bg-surface p-3 ${candidate.active ? 'border border-accent' : 'border border-line'}`}
            >
              <div className="flex h-10 overflow-hidden rounded-[8px]">
                <span className="flex-1" style={{ backgroundColor: candidate.light }} />
                <span className="flex-1" style={{ backgroundColor: candidate.dark }} />
              </div>
              <p className="mt-2 text-xs font-medium">{candidate.name.split(' · ')[1]}</p>
              <p className="mt-0.5 text-xs text-text-secondary tnum">
                浅 {candidate.light}
                <br />
                深 {candidate.dark}
              </p>
            </div>
          ))}
        </div>
        <ul className="mt-2 space-y-1">
          {ACCENT_CANDIDATES.map((candidate) => (
            <li key={candidate.name} className="text-xs text-text-secondary">
              {candidate.name.split(' · ')[1]}：{candidate.reason}
            </li>
          ))}
        </ul>

        <h3 className="mt-8 mb-2 text-sm font-medium">切片图标</h3>
        <p className="mb-3 text-xs text-text-secondary">
          自绘线条图标（24 视窗、1.5 线宽、圆端），只给图标上切片色，不给整块上色；尺寸 16 / 18 / 20
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-3 rounded-card bg-surface px-4 py-3">
          {SLICES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5 text-xs text-text-secondary">
              <SliceIcon slice={s.key} size={16} />
              {s.name}
            </span>
          ))}
        </div>
      </Section>

      <Section
        title="字体"
        note="拉丁与数字用 Geist Variable（npm 包自托管）；中文用系统字体栈，不加载中文 webfont"
      >
        <div className="divide-y divide-line rounded-card bg-surface">
          {TYPE_SCALE.map((row) => (
            <div key={row.label} className="px-4 py-3">
              <p className={row.className}>{row.sample}</p>
              <p className="mt-1 text-xs text-text-secondary tnum">{row.label}</p>
            </div>
          ))}
          <div className="px-4 py-3">
            <p className="text-lg font-medium tnum">12:45</p>
            <p className="mt-1 text-xs text-text-secondary">
              倒计时 / 距离一律 tabular-nums，数字跳动不抖行宽
            </p>
          </div>
        </div>
      </Section>

      <Section
        title="访客头像"
        note="按 avatarSeed 确定性绘制：6 色调 × 6 构图 × 每构图各自的旋转表；不画人脸、不用 emoji。尺寸 20 / 32 / 56"
      >
        <div className="rounded-card bg-surface px-4 py-4">
          <div className="flex flex-wrap gap-3">
            {AVATAR_SAMPLE_SEEDS.map((seed) => (
              <VisitorAvatar key={seed} seed={seed} size={32} />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {AVATAR_SAMPLE_SEEDS.slice(0, 8).map((seed) => (
              <VisitorAvatar key={seed} seed={seed} size={20} />
            ))}
            {AVATAR_SAMPLE_SEEDS.slice(0, 3).map((seed) => (
              <VisitorAvatar key={seed} seed={seed} size={56} />
            ))}
          </div>
          <p className="mt-3 text-xs text-text-secondary tnum">
            组合数 {AVATAR_COMBINATIONS}
          </p>
        </div>
      </Section>

      <Section title="间距与圆角" note="间距取 4 的倍数；圆角只有 12（列表组）与 20（底部抽屉）；几乎不用阴影，靠 1px 分隔线与背景层级区分">
        <div className="rounded-card bg-surface px-4 py-4">
          {SPACING_SCALE.map((value) => (
            <div key={value} className="mb-2 flex items-center gap-3 last:mb-0">
              <span className="w-8 text-xs text-text-secondary tnum">{value}</span>
              <span className="h-2 rounded-full bg-line-strong" style={{ width: value }} />
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-3">
          <div className="flex size-20 items-end rounded-card border border-line bg-surface p-2">
            <span className="text-xs text-text-secondary tnum">radius 12</span>
          </div>
          <div className="flex size-20 items-end rounded-t-sheet border border-line bg-surface p-2">
            <span className="text-xs text-text-secondary tnum">radius 20（抽屉顶部）</span>
          </div>
        </div>
      </Section>

      <Section title="动效" note="UI 动效一律 300ms 以内；退场比入场快约 20%；尊重 prefers-reduced-motion">
        <GroupList>
          {MOTION_TOKENS.map((token) => (
            <GroupListItem key={token.label} label={token.label} value={token.value} />
          ))}
        </GroupList>
        <div className="mt-3 flex items-center gap-3">
          <Button className="px-5" onClick={() => setEnterKey((k) => k + 1)}>
            重播入场
          </Button>
          <AnimatePresence mode="wait">
            <motion.span
              key={enterKey}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={
                reduceMotion
                  ? { duration: 0.15 }
                  : { duration: 0.2, ease: [0.23, 1, 0.32, 1] }
              }
              className="text-sm text-text-secondary"
            >
              opacity 0 + scale(0.96) → 1
            </motion.span>
          </AnimatePresence>
        </div>
      </Section>

      <Section title="组件" note="以下全部是可交互的真实组件，位于 src/components/">
        <h3 className="mt-4 mb-2 text-sm font-medium">Button</h3>
        <div className="flex flex-wrap items-center gap-3 rounded-card bg-surface px-4 py-4">
          <Button onClick={() => toast('主按钮被按下了')}>主按钮</Button>
          <Button variant="secondary">次按钮</Button>
          <Button variant="text">文字按钮</Button>
          <Button variant="danger">危险操作</Button>
        </div>

        <h3 className="mt-8 mb-2 text-sm font-medium">分组列表 GroupList</h3>
        <GroupList title="示例设置组">
          <GroupListItem
            leading={
              <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="在线" />
            }
            label="在线状态（强调色唯一的状态用法）"
          />
          <GroupListItem label="搜索半径" value="500m" chevron />
          <GroupListItem label="演示模式" value="已开启" chevron />
          <GroupListItem label="安全提示" chevron />
        </GroupList>

        <h3 className="mt-8 mb-2 text-sm font-medium">切片栏 SliceBar</h3>
        <p className="mb-3 text-xs text-text-secondary">
          横向滚动 · motion layoutId 弹簧指示条 · 毛玻璃背板（全站仅两处毛玻璃之一）
        </p>
        <SliceBar value={slice} onChange={setSlice} className="rounded-card" />
        <p className="mt-2 text-xs text-text-secondary">
          当前选中：{SLICES.find((s) => s.key === slice)?.name}
        </p>

        <h3 className="mt-8 mb-2 text-sm font-medium">底部抽屉（vaul）</h3>
        <p className="mb-3 text-xs text-text-secondary">
          圆角 20 · 实底 · 3 步发起表单（演示：「咖啡」已有进行中信号，发出不会真的发）
        </p>
        <EmitDrawerDemo />

        <h3 className="mt-8 mb-2 text-sm font-medium">轻提示（sonner）</h3>
        <p className="mb-3 text-xs text-text-secondary">顶部居中 · 胶囊形</p>
        <Button variant="secondary" className="px-5" onClick={() => toast('有人回应了你的信号')}>
          显示轻提示
        </Button>

        <h3 className="mt-8 mb-2 text-sm font-medium">空状态</h3>
        <div className="rounded-card bg-surface">
          <EmptyState
            icon={Radar}
            title="这会儿附近还没人冒泡"
            description="发一条信号，想做同一件事的人就能看到"
            actionLabel="发起一个"
            onAction={() => toast('示例：这里会打开「发起」抽屉')}
          />
        </div>

        <h3 className="mt-8 mb-2 text-sm font-medium">信号卡片（广场列表基础样式）</h3>
        <div className="flex items-center gap-2">
          <p className="text-xs text-text-secondary">演示标签示例：</p>
          <DemoBadge />
        </div>
        <SignalCard
          className="mt-3"
          slice={COFFEE_SLICE}
          message="下楼买杯咖啡，有人拼单吗"
          landmark="3 号楼咖啡机旁"
          distance="约 500m"
          remaining={2}
          expiresAt={sampleExpiresAt}
          demo
          onJoin={() => toast.success('已回应（演示）')}
        />

        <RespondDemo expiresAt={sampleExpiresAt} />

        <h3 className="mt-8 mb-2 text-sm font-medium">视频播放器 PostVideoPlayer</h3>
        <p className="mb-3 text-xs text-text-secondary">
          半数可见时静音自动播放 · 出画面后完整显示加黑底 · 同时只播一个：播下面这个，上面那个会停
        </p>
        <div className="flex flex-col gap-4" data-testid="design-video-players">
          {SAMPLE_VIDEOS.map(({ video, label }) => (
            <PostVideoPlayer key={video.ref} video={video} aspect={video.width > video.height ? '4:3' : '3:4'} label={label} />
          ))}
        </div>

        <PostActionsDemo />
      </Section>

      <footer className="mt-12 border-t border-line pt-4">
        <p className="text-xs text-text-secondary">
          规范详见 docs/DESIGN.md · 图标 lucide-react（strokeWidth 1.5，18/20）· 可点区域 ≥ 44×44px
        </p>
      </footer>

      <AppToaster theme={theme} />
    </main>
  )
}

/** /design 展示用：帖子操作条与卡片同感，和详情页同一组件，状态只在本页 */
function PostActionsDemo() {
  const [liked, setLiked] = useState(false)
  const [favorited, setFavorited] = useState(false)
  const [cardLiked, setCardLiked] = useState(true)
  const base = 11
  return (
    <>
      <h3 className="mt-8 mb-2 text-sm font-medium">帖子操作条 PostActionBar</h3>
      <p className="mb-3 text-xs text-text-secondary">
        同感 · 收藏 · 评论 · 分享，「更多」靠右；点亮 = 实心 + 主文字色，只在点亮时轻弹一下（减弱动效下不弹）；全部中性色
      </p>
      <div className="rounded-card bg-surface px-2 sm:px-1" data-testid="design-post-actions">
        <PostActionBar
          liked={liked}
          likeCount={base + (liked ? 1 : 0)}
          favorited={favorited}
          onLike={() => setLiked((v) => !v)}
          onFavorite={() => setFavorited((v) => !v)}
          onShare={() => toast.success('链接已复制')}
          commentCount={154}
          onComment={() => toast('这里去评论区并聚焦输入框（演示）')}
          onMore={() => toast('这里打开举报与拉黑（演示）')}
        />
      </div>
      <h3 className="mt-6 mb-2 text-sm font-medium">卡片同感 CardLikeButton</h3>
      <div className="flex items-center gap-2 rounded-card bg-surface px-3 text-xs text-text-secondary">
        <VisitorAvatar seed="design-like" size={20} />
        <span className="flex-1">晚风里的猫</span>
        <CardLikeButton liked={cardLiked} count={cardLiked ? 4 : 3} onToggle={() => setCardLiked((v) => !v)} className="-mr-3" />
      </div>
    </>
  )
}

/** /design 展示用：与正式发起抽屉同一组件，只是不接数据层 */
function EmitDrawerDemo() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button className="px-6" onClick={() => setOpen(true)}>
        发起信号（打开抽屉）
      </Button>
      <EmitDrawer
        open={open}
        onOpenChange={setOpen}
        defaultSlice="fresh-air"
        defaultPlace={placeToEmitPlace(DEFAULT_PLACE)}
        activeSlices={['coffee']}
        maxActive={3}
        recentPlaceIds={[]}
        onLocate={async () => ({ error: '展示页不请求定位，从下面选一个地点吧' })}
        onSubmit={async () => {
          setOpen(false)
          toast('示例：信号不会真的发出')
          return null
        }}
      />
    </>
  )
}

const SAMPLE_JOIN_ROWS: {
  message: string
  landmark: string
  distance: string
  remaining: number
  status: ResponseStatus | null
}[] = [
  { message: '下楼买杯咖啡，有人拼单吗', landmark: '3 号楼咖啡机旁', distance: '约 500m', remaining: 2, status: null },
  { message: '午后来杯冰美式', landmark: '园区南门', distance: '约 200m', remaining: 1, status: 'pending' },
  { message: '拼一单瑞幸，凑满减', landmark: '图书馆一楼', distance: '约 1km', remaining: 1, status: 'accepted' },
  { message: '有人一起去星巴克吗', landmark: '东门', distance: '1–2km', remaining: 2, status: 'declined' },
  { message: '咖啡外带，路上聊两句', landmark: '北门', distance: '约 500m', remaining: 0, status: null },
]

function sampleResponses(): ResponseView[] {
  const now = Date.now()
  const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
  const make = (id: string, name: string, minutes: number, status: ResponseStatus, isDemo = false): ResponseView => ({
    id,
    signalId: 'design-sample',
    responderId: `visitor-${id}`,
    status,
    createdAt: at(minutes),
    responder: { id: `visitor-${id}`, name, avatarSeed: `sample${id}`, isDemo },
  })
  return [
    make('03', '晚风里的橘子', 6, 'accepted'),
    make('07', '小林同学', 3, 'pending', true),
    make('11', '一只路过的鲸鱼', 0, 'pending'),
    make('15', '阿杰', 12, 'declined'),
  ]
}

/** /design 展示：回应方四种状态（可点）与发起方「想加入的人」（同意 / 婉拒只改本页，不接数据层） */
function RespondDemo({ expiresAt }: { expiresAt: string }) {
  const [rows, setRows] = useState(() => SAMPLE_JOIN_ROWS.map((row) => row.status))
  const [responses, setResponses] = useState(sampleResponses)
  const [loading, setLoading] = useState(false)
  const pendingCount = responses.filter((item) => item.status !== 'declined').length
  const summary = responseSummary(loading ? { status: 'loading' } : { status: 'ready', items: responses }, pendingCount)
  // 样例信号还缺 2 人：再同意一位就人齐了，剩下的「同意」置灰（DATA §16.1）
  const remaining = Math.max(0, 2 - responses.filter((item) => item.status === 'accepted').length)

  return (
    <>
      <h3 className="mt-8 mb-2 text-sm font-medium">
        想加入（回应方：还没举手 / 等对方同意 / 对方已同意 / 这次没约上 / 人齐了）
      </h3>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {SAMPLE_JOIN_ROWS.map((row, i) => (
          <li key={row.message}>
            <SignalCard
              variant="row"
              showSlice={false}
              slice={COFFEE_SLICE}
              message={row.message}
              landmark={row.landmark}
              distance={row.distance}
              remaining={row.remaining}
              expiresAt={expiresAt}
              demo
              myResponse={rows[i] ?? null}
              onJoin={() => setRows((prev) => prev.map((value, j) => (j === i ? 'pending' : value)))}
            />
          </li>
        ))}
      </ul>

      <div className="mt-8 mb-2 flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">想加入的人（发起方）</h3>
        <Button
          variant="text"
          onClick={() => {
            setResponses(sampleResponses())
            setLoading(true)
            setTimeout(() => setLoading(false), 1200)
          }}
        >
          重置并看骨架
        </Button>
      </div>
      <MySignalCard
        slice="coffee"
        note="下楼买杯咖啡，有人拼单吗"
        placeLabel="3 号楼咖啡机旁"
        remaining={remaining}
        expiresAt={expiresAt}
        responseCount={pendingCount}
        statusText={summary}
        showSlice={false}
        onEnd={async () => {
          toast('示例：不会真的结束')
          return false
        }}
      >
        <ResponderList
          loading={loading}
          skeletonRows={2}
          items={responses}
          full={remaining === 0}
          onAct={async (kind, id) => {
            setResponses((prev) =>
              prev.map((item) => (item.id === id ? { ...item, status: kind === 'accept' ? 'accepted' : 'declined' } : item)),
            )
            return true
          }}
        />
      </MySignalCard>
      <div className="mt-3">
        <MySignalCard
          slice="coffee"
          note="想加入的人没加载出来时"
          placeLabel="3 号楼咖啡机旁"
          remaining={1}
          expiresAt={expiresAt}
          responseCount={1}
          showSlice={false}
          onEnd={async () => false}
        >
          <ResponderList items={[]} failed onRetry={() => toast('示例：重试')} onAct={async () => false} />
        </MySignalCard>
      </div>
    </>
  )
}
