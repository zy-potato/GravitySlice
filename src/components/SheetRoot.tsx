import type { ComponentProps } from 'react'
import { Drawer } from 'vaul'

/**
 * 全站底部抽屉的 Root（V1.4-2 三分法收口，docs/DESIGN.md §18）：
 * 底部抽屉仅承载选择 / 确认 / 操作菜单（安全提示、分享卡、更多操作、通知设置、隐私确认、发起双选等），
 * 严禁放多字段文本表单（表单均已迁入 FormModal）。统一关闭 shouldScaleBackground 与 repositionInputs，
 * 不再挂载旧的全局抽屉键盘补偿钩子。
 */
export function SheetRoot(props: ComponentProps<typeof Drawer.Root>) {
  return <Drawer.Root shouldScaleBackground={false} {...props} repositionInputs={false} />
}
