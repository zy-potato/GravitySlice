import { useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'

/** 手机布局断点与外壳一致（DESIGN §4：<768 为底部标签栏布局） */
const MOBILE = '(max-width: 767px)'

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(MOBILE)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

function isMobile() {
  return window.matchMedia(MOBILE).matches
}

/** 手机：底部、浮在「发起」按钮之上（标签栏 + 安全区 + 站点标识预留 + 按钮间距 16 + 按钮 48 + 12） */
const MOBILE_BOTTOM = 'calc(var(--tabbar-h) + env(safe-area-inset-bottom) + var(--site-badge-reserve) + 76px)'

/**
 * 手机上的帖子详情例外：没有标签栏，贴底的是操作条，上面紧挨着元信息与「删除」，提示放在底部总会盖住其中一样。
 * 改放顶部、吸顶页头（56）之下 12，只短暂压在图片或视频的上沿
 */
const MOBILE_DETAIL = /^\/plaza\/[^/]+/
const MOBILE_DETAIL_TOP = 68

/**
 * ≥768 顶部居中。顶距按页面取，让提示落在该页顶部没有操作的那一条上（全站只有这一处知道）：
 * - 缺省 16：贴齐 44 高的标题行（两行操作轻提示高 63px，底边落在 79px，不明显压入附近页切片栏；A-4）
 * - 广场 72：标题行右侧有「发帖」，提示落到标题行下面那句说明上（说明是纯文字，筛选在它之下）
 * - 帖子详情、接头房间、我的同感与收藏、搜索页 88：页头是吸顶的一整条（返回键、头像、代号），提示落到它下面
 */
const WIDE_TOP = 16
const WIDE_TOP_BY_PAGE: readonly (readonly [RegExp, number])[] = [
  [/^\/plaza\/?$/, 72],
  [/^\/(?:u\/[^/]+\/follows|me\/follows)/, 112],
  [/^\/(plaza|meet|dm|u)\/[^/]+/, 88],
  [/^\/me\/(liked|favorites|privacy)/, 88],
  [/^\/search/, 88],
]

/**
 * 全站轻提示：胶囊形、surface 底 + 1px 描边；手机底部浮在卡片上方时带 `--float-shadow` 视觉分离，电脑与手机顶部无阴影（DESIGN §8）。
 * 手机布局（<768）在底部、浮在「发起」按钮之上，不压页面标题（帖子详情例外，见 MOBILE_DETAIL）；≥768 顶部居中，顶距见 WIDE_TOP_BY_PAGE。
 * sonner 只在 <600 时用 mobileOffset，600–767 也是手机布局，所以 offset 与 mobileOffset 都给。
 */
export function AppToaster({ theme = 'system' }: { theme?: 'light' | 'dark' | 'system' }) {
  const mobile = useSyncExternalStore(subscribe, isMobile, () => false)
  const { pathname } = useLocation()
  const wideTop = WIDE_TOP_BY_PAGE.find(([page]) => page.test(pathname))?.[1] ?? WIDE_TOP
  const atBottom = mobile && !MOBILE_DETAIL.test(pathname)
  const top = mobile ? MOBILE_DETAIL_TOP : wideTop
  return (
    <Toaster
      duration={1000}
      position={atBottom ? 'bottom-center' : 'top-center'}
      offset={atBottom ? { bottom: MOBILE_BOTTOM } : { top }}
      mobileOffset={mobile ? { ...(atBottom ? { bottom: MOBILE_BOTTOM } : { top }), left: 16, right: 16 } : undefined}
      containerAriaLabel="通知"
      theme={theme}
      toastOptions={{
        // 操作按钮（「去接头」「去看看」）：与行内 InlineButton secondary 同一外观——32 高 subtle 底胶囊、15/500 主文字色，
        // 不占强调色（主操作留在行里，轻提示只负责告诉你）；命中区用伪元素上下各扩 6px 到 44；按压 scale(0.97)。
        // sonner 自带样式（24 高、12px、4px 圆角）用 ! 覆盖
        classNames: {
          icon: 'size-5! m-0!',
          actionButton: [
            'relative! h-8! rounded-full! bg-subtle! px-4! text-sm! font-medium! text-text!',
            "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
            'transition-[transform]! duration-press! ease-soft! active:scale-[0.97]',
            'focus-visible:shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--focus-ring)]!',
          ].join(' '),
        },
        style: {
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          borderRadius: '999px',
          color: 'var(--text)',
          fontSize: '15px',
          lineHeight: '22px',
          boxShadow: atBottom ? 'var(--float-shadow)' : 'none',
          padding: '10px 20px',
        },
      }}
    />
  )
}
