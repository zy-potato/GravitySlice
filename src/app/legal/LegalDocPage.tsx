import { Link, useNavigate } from 'react-router-dom'
import { canHistoryBack } from '@/app/profile/profileHelpers'
import { BackHeader } from '@/components/BackHeader'

interface LegalSection {
  heading: string
  items: readonly string[]
}

const TERMS_SECTIONS: readonly LegalSection[] = [
  {
    heading: '1. 适用资格与账号规则',
    items: [
      '本服务仅面向年满 18 周岁且具有完全民事行为能力的成年用户。',
      '种子内测期采用邮箱验证码与内测邀请码机制；正式账号分配的引力号（GS/XL + 8 位数字）全局唯一且不可修改。',
      '请妥善保管登录凭据与密码，不得出借、转让账号，也不得使用自动化脚本批量注册或抓取数据。',
    ],
  },
  {
    heading: '2. 产品边界与社区规范',
    items: [
      '不做颜值打分、左滑右滑，不按性别或年龄筛人；陌生人仅可发送 1 条纯文字消息请求，任何一方拉黑立即双向断开。',
      '严禁发布违法违规、色情低俗、诈骗引流、恶意广告或侵权内容，严禁借组局名义开展违法线下活动。',
      '严禁骚扰纠缠、公开他人隐私，或试图通过高频变更位置探测他人精确坐标。',
    ],
  },
  {
    heading: '3. 线下碰面安全提示',
    items: [
      '引力切片仅提供信息匹配与临时接头工具，首次线下碰面请务必选择白天、人多的公共场所，并提前告知亲友行程。',
      '对方表示不便即应停止联系，遇骚扰或可疑行为请立即举报并拉黑。',
    ],
  },
  {
    heading: '4. 违规处置、申诉与注销',
    items: [
      '核实违规后，平台可采取隐藏/下架内容、重置违规资料、阶梯禁言（24h/7d）或封禁（30d/永久）措施，并向举报人发送脱敏系统回执。',
      '对处罚决定有异议时，可在无法登录状态下前往公开申诉页提交人工复核；复核通过即刻解封。',
      '你可随时在「设置 → 注销账号」发起注销，经 7 天冷静期后彻底删除账号及相关数据。',
    ],
  },
]

const PRIVACY_SECTIONS: readonly LegalSection[] = [
  {
    heading: '1. 我们收集的信息与加密防线',
    items: [
      '账号凭据：内测期收集邮箱用于验证码登录与找回；服务端以 HMAC-SHA256 盲索引去重、AES-256-GCM 加密存投递地址、Argon2id 单向哈希存密码，运行日志全程脱敏。',
      '模糊位置：精确坐标在端侧先吸附到约 200m 网格，查询原点吸附到约 100m 网格并做滑窗防三角定位；界面仅显示距离档位与公共地标，任何响应、分享卡片与日志不含精确坐标。',
      '媒体去位置：上传图片经端侧剥离 EXIF 与服务端重解码复检输出无元数据 WebP；上传短视频经服务端强制重封装转码剥离全部 GPS 与容器位置元数据。',
    ],
  },
  {
    heading: '2. 个性化内容推荐机制与关闭开关（G2 披露）',
    items: [
      '推荐原理：广场「发现」流采用轻量规则画像 + 多路召回（同城热门、偏好切片、二度关系、新帖探索）与曝光去重/多样性打散排序。',
      '使用特征：仅基于你的切片偏好、#标签、站内公开互动（同感/收藏/评论）、模糊常驻城市与关注关系。',
      '绝不使用：绝不采集或使用精确 GPS 坐标、性别、年龄或跨应用广告标识。',
      '关闭路径：你可随时在「设置 → 隐私与安全 → 个性化内容推荐」关闭该开关；关闭后立即回退为不依赖个人画像的全局衰减热度排序。',
    ],
  },
  {
    heading: '3. 你的隐私控制权与数据删除',
    items: [
      '可在「设置 → 隐私与安全」配置谁能发消息请求、隐藏关注/粉丝列表、禁止通过昵称搜到我及管理黑名单。',
      '未登录演示内容均标注「演示」，仅在当前设备生成，绝不写入公共数据库。',
      '在「设置 → 注销账号」完成身份验证并度过 7 天冷静期后，平台将彻底删除你的账号、帖子、评论、私信与对象存储媒体。',
    ],
  },
]

/**
 * 独立合规阅读页（`/legal/terms` 与 `/legal/privacy`，V1.3-1）：
 * 位于 AppRoot 之外，未进入首屏与被封禁用户均可直接打开；含 G2 算法推荐披露与注销/申诉入口。
 */
export function LegalDocPage({ doc }: { doc: 'terms' | 'privacy' }) {
  const navigate = useNavigate()
  const isPrivacy = doc === 'privacy'
  const title = isPrivacy ? '隐私政策' : '用户服务协议'
  const sections = isPrivacy ? PRIVACY_SECTIONS : TERMS_SECTIONS

  return (
    <div className="mx-auto min-h-dvh w-full max-w-[600px] bg-bg text-text" data-testid={`legal-${doc}-page`}>
      <BackHeader
        title={title}
        backLabel="返回"
        backTestId={`legal-${doc}-back`}
        onBack={() => (canHistoryBack() ? navigate(-1) : navigate('/'))}
      />
      <main className="px-4 pt-5 pb-12">
        <p className="px-1 text-xs text-text-secondary">更新日期：2026-12-02 · 引力切片 GravitySlice（版本 {__APP_VERSION__}）</p>

        <div className="mt-5 space-y-6">
          {sections.map((section) => (
            <section key={section.heading}>
              <h2 className="mb-2 px-1 text-xs font-medium text-text-secondary">{section.heading}</h2>
              <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                {section.items.map((item) => (
                  <li key={item} className="px-4 py-3 text-sm leading-relaxed text-pretty">
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <section className="mt-8 rounded-card border border-line bg-surface p-4 text-xs text-text-secondary">
          <p className="font-medium text-text">相关入口</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {isPrivacy ? (
              <Link to="/legal/terms" className="underline underline-offset-4 hover:text-text">
                阅读《用户服务协议》
              </Link>
            ) : (
              <Link to="/legal/privacy" className="underline underline-offset-4 hover:text-text">
                阅读《隐私政策》
              </Link>
            )}
            <Link to="/me/privacy" className="underline underline-offset-4 hover:text-text">
              隐私与个性化推荐开关
            </Link>
            <Link to="/me/settings" className="underline underline-offset-4 hover:text-text">
              设置与注销账号
            </Link>
            <Link to="/appeal" className="underline underline-offset-4 hover:text-text" data-testid="legal-appeal-link">
              账号处罚申诉
            </Link>
          </div>
        </section>
      </main>
    </div>
  )
}
