import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { canHistoryBack } from '@/app/profile/profileHelpers'
import { BackHeader } from '@/components/BackHeader'
import { BrandMark } from '@/components/BrandMark'

const BOUNDARIES: readonly string[] = [
  '不做颜值打分，不做左滑右滑，也不按性别、年龄筛人。',
  '陌生人只能先发一条消息请求，对方回了才能接着聊；任何一方拉黑，立即双向断开。',
  '绝不暴露你的精确位置：别人只看得到距离档位和公共地标。',
  '你上传的图片和视频，会先去掉拍摄地点等位置信息。',
  '演示内容只在你这台设备上生成，都标着「演示」，不会进公共数据库。',
]

const PACT: readonly string[] = [
  '第一次碰面选人多的公共场所，告诉朋友你去哪。',
  '对方说不方便，就到此为止；不纠缠，不追问。',
  '不发广告、引流和违法内容，不借组局之名做别的事。',
  '遇到骚扰、诈骗或让你不舒服的人，直接举报、拉黑。',
]

/**
 * 关于与社区公约（`/me/settings/about`，DATA §39.3 ⑦）：品牌 + 一句话 + 版本号，
 * 然后是产品边界（我们不做的事）和社区公约。纯阅读页，没有操作。
 */
export function AboutPage() {
  const navigate = useNavigate()
  return (
    <div data-testid="settings-about-page">
      <BackHeader
        title="关于与社区公约"
        backLabel="返回设置"
        backTestId="settings-about-back"
        onBack={() => (canHistoryBack() ? navigate(-1) : navigate('/me/settings'))}
      />
      <div className="px-4 pt-6 pb-8">
        <div className="flex flex-col items-center text-center">
          <BrandMark size={44} className="text-text" />
          <p className="mt-3 text-base font-semibold">引力切片</p>
          <p className="mt-1 max-w-[32ch] text-xs text-text-secondary text-balance">
            选一件此刻想做的事，附近想做同一件事的人回应，十几分钟内线下碰面。
          </p>
          <p className="mt-2 text-xs text-text-secondary tnum" data-testid="settings-about-version">
            版本 {__APP_VERSION__} · 构建 {__APP_BUILD__}
          </p>
        </div>

        <section aria-labelledby="about-boundaries" className="mt-8">
          <h2 id="about-boundaries" className="mb-2 px-4 text-xs text-text-secondary">
            我们不做的事
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="settings-about-boundaries">
            {BOUNDARIES.map((text) => (
              <li key={text} className="px-4 py-3 text-sm text-pretty">
                {text}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="about-pact" className="mt-8">
          <h2 id="about-pact" className="mb-2 px-4 text-xs text-text-secondary">
            社区公约
          </h2>
          <ol className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="settings-about-pact">
            {PACT.map((text, index) => (
              <li key={text} className="flex gap-3 px-4 py-3 text-sm">
                <span className="shrink-0 text-text-secondary tnum" aria-hidden>
                  {index + 1}
                </span>
                <span className="min-w-0 text-pretty">{text}</span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="about-compliance" className="mt-8">
          <h2 id="about-compliance" className="mb-2 px-4 text-xs text-text-secondary">
            协议、隐私与申诉
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="settings-about-compliance">
            <li>
              <Link
                to="/legal/terms"
                data-testid="about-terms-link"
                className="focus-ring-inset flex min-h-12 items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-subtle"
              >
                <span>用户服务协议</span>
                <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              </Link>
            </li>
            <li>
              <Link
                to="/legal/privacy"
                data-testid="about-privacy-link"
                className="focus-ring-inset flex min-h-12 items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-subtle"
              >
                <span>隐私政策（含推荐算法披露）</span>
                <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              </Link>
            </li>
            <li>
              <Link
                to="/appeal"
                data-testid="about-appeal-link"
                className="focus-ring-inset flex min-h-12 items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-subtle"
              >
                <span>账号处罚申诉入口</span>
                <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              </Link>
            </li>
          </ul>
        </section>
      </div>
    </div>
  )
}
