import type { ComponentProps } from 'react'
import { Drawer } from 'vaul'
import { useKeyboardInset } from '@/components/useKeyboardInset'

/**
 * 全站底部抽屉的 Root（V1.3-6a T1）：等同 vaul 的 Drawer.Root，另外
 * - 关掉 vaul 的 repositionInputs（它在 iOS 上算错键盘位置，成因见 useKeyboardInset.ts），
 * - 打开期间启用 useKeyboardInset，键盘弹起时抽屉贴住键盘上沿、聚焦字段滚进抽屉内部滚动区。
 * 新抽屉一律用它，不直接用 Drawer.Root。
 */
export function SheetRoot(props: ComponentProps<typeof Drawer.Root>) {
  useKeyboardInset(Boolean(props.open))
  return <Drawer.Root shouldScaleBackground={false} {...props} repositionInputs={false} />
}
