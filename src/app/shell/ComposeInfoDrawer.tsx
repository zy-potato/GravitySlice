import { Drawer } from 'vaul'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

const STEPS = [
  { title: '选一个话题', detail: '下楼放风、咖啡、饭搭子、篮球、羽毛球、开黑' },
  { title: '写一句话，说个大概的地方', detail: '比如「3 号楼咖啡机旁」，不用写门牌号' },
  { title: '定个有效期', detail: '15 分钟到 2 小时，到点自动消失' },
]

/**
 * 「发起」在 M2-2 之前的说明抽屉：告诉用户马上开放，并把人引回附近页先去回应别人的信号。
 * 与选位置抽屉同规格（vaul、顶部圆角 20、实底，对齐中栏）。
 * autoFocus：打开时焦点进抽屉（vaul 默认不进），抽屉里没有输入框，不会弹出键盘。
 */
export function ComposeInfoDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate()
  const returnFocus = useReturnFocus(open)
  const { pathname } = useLocation()

  function goNearby() {
    onOpenChange(false)
    if (pathname !== '/') navigate('/')
  }

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          // 进出场动画由 vaul 提供，时长在 index.css 按 DESIGN §6 改写（280ms / 220ms）
          className={`${SHEET_POSITION} ${SHEET_SURFACE}`}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />

          <header className="shrink-0 px-4 pt-4 pb-3">
            <Drawer.Title className="text-base font-semibold">发起信号，马上开放</Drawer.Title>
            <Drawer.Description className="mt-1 text-sm text-text-secondary text-pretty">
              到时候三步就能把信号发给附近的人。现在可以先看看附近有谁在约。
            </Drawer.Description>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">
            <ol className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex gap-3 px-4 py-3">
                  <span
                    aria-hidden
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-subtle text-xs font-medium tnum"
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{step.title}</p>
                    <p className="text-xs text-text-secondary text-pretty">{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <footer className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3 pb-[max(16px,env(safe-area-inset-bottom))]">
            <Button variant="text" onClick={() => onOpenChange(false)}>
              知道了
            </Button>
            <Button className="px-6" onClick={goNearby}>
              去看附近的信号
            </Button>
          </footer>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
