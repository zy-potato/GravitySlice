import type { CSSProperties } from 'react'

/**
 * 带操作按钮的轻提示（「去接头」「去看看」，DATA §16.4）：右侧按钮 32 高，四周留 8px，
 * 左侧文字仍离边 20px（与普通轻提示同一起点），整条高 48。按钮样式见 AppToaster 的 actionButton。
 */
export const ACTION_TOAST_STYLE: CSSProperties = { padding: '8px 8px 8px 20px' }
