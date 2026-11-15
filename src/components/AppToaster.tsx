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
 * ≥768 顶部居中。顶距按页面取，让提示落在该页顶部没有操作的那一条上（全站只有这一处知道）：
 * - 缺省 24：与 44 高的标题行同一条带。附近、消息、我的标题行中间是空的；再往下是附近页的切片栏，不能盖
 * - 广场 72：标题行右侧有「发帖」，提示落到标题行下面那句说明上（说明是纯文字，筛选在它之下）
 * - 帖子详情、接头房间 88：页头是吸顶的一整条（返回键、头像、代号），提示落到它下面
 */
const WIDE_TOP = 24
const WIDE_TOP_BY_PAGE: readonly (readonly [RegExp, number])[] = [
  [/^\/plaza\/?$/, 72],
  [/^\/(plaza|meet)\/[^/]+/, 88],
]

/**
 * 全站轻提示：胶囊形、surface 底 + 1px 描边、无阴影（DESIGN §8）。
 * 手机布局（<768）在底部、浮在「发起」按钮之上，不压页面标题；≥768 顶部居中，顶距见 WIDE_TOP_BY_PAGE。
 * sonner 只在 <600 时用 mobileOffset，600–767 也是手机布局，所以 offset 与 mobileOffset 都给。
 */
export function AppToaster({ theme = 'system' }: { theme?: 'light' | 'dark' | 'system' }) {
  const mobile = useSyncExternalStore(subscribe, isMobile, () => false)
  const { pathname } = useLocation()
  const wideTop = WIDE_TOP_BY_PAGE.find(([page]) => page.test(pathname))?.[1] ?? WIDE_TOP
  return (
    <Toaster
      position={mobile ? 'bottom-center' : 'top-center'}
      offset={mobile ? { bottom: MOBILE_BOTTOM } : { top: wideTop }}
      mobileOffset={mobile ? { bottom: MOBILE_BOTTOM, left: 16, right: 16 } : undefined}
      containerAriaLabel="通知"
      theme={theme}
      toastOptions={{
        // 操作按钮（「去接头」「去看看」）：与行内 InlineButton secondary 同一外观——32 高 subtle 底胶囊、15/500 主文字色，
        // 不占强调色（主操作留在行里，轻提示只负责告诉你）；命中区用伪元素上下各扩 6px 到 44；按压 scale(0.97)。
        // sonner 自带样式（24 高、12px、4px 圆角）用 ! 覆盖
        classNames: {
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
          boxShadow: 'none',
          padding: '10px 20px',
        },
      }}
    />
  )
}
