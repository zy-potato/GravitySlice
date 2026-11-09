import { useSyncExternalStore } from 'react'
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
 * 全站轻提示：胶囊形、surface 底 + 1px 描边、无阴影（DESIGN §8）。
 * 手机布局（<768）在底部、浮在「发起」按钮之上，不压页面标题；≥768 顶部居中。
 * sonner 只在 <600 时用 mobileOffset，600–767 也是手机布局，所以 offset 与 mobileOffset 都给。
 */
export function AppToaster({ theme = 'system' }: { theme?: 'light' | 'dark' | 'system' }) {
  const mobile = useSyncExternalStore(subscribe, isMobile, () => false)
  return (
    <Toaster
      position={mobile ? 'bottom-center' : 'top-center'}
      offset={mobile ? { bottom: MOBILE_BOTTOM } : undefined}
      mobileOffset={mobile ? { bottom: MOBILE_BOTTOM, left: 16, right: 16 } : undefined}
      containerAriaLabel="通知"
      theme={theme}
      toastOptions={{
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
