import { Check, LocateFixed } from 'lucide-react'
import { Drawer } from 'vaul'
import type { Place } from '@/lib/location'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

export interface PlacePickerDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  places: readonly Place[]
  /** 当前选中的地标 id；浏览器定位时为 null */
  currentPlaceId: string | null
  locating: boolean
  onPick: (place: Place) => void
  onLocate: () => void
}

const rowClass =
  'focus-ring flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform] duration-press ease-soft active:scale-[0.99]'

/** 选位置抽屉：用浏览器定位，或从内置公开地标里选一个（定位被拒时的兜底入口） */
export function PlacePickerDrawer({
  open,
  onOpenChange,
  places,
  currentPlaceId,
  locating,
  onPick,
  onLocate,
}: PlacePickerDrawerProps) {
  const returnFocus = useReturnFocus(open)
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          // 进出场动画由 vaul 提供，时长在 index.css 按 DESIGN §6 改写（280ms / 220ms）；实底、对齐中栏见 sheet.ts
          className={`${SHEET_POSITION} ${SHEET_SURFACE}`}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />

          <header className="shrink-0 px-4 pt-4 pb-3">
            <Drawer.Title className="text-base font-semibold">看哪里的信号</Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary">
              位置只用来找附近的信号，会先模糊到约 200 米，不会显示给任何人。
            </Drawer.Description>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
            <div className="overflow-hidden rounded-card bg-surface">
              <button
                type="button"
                aria-current={currentPlaceId === null ? 'true' : undefined}
                className={rowClass}
                onClick={onLocate}
                disabled={locating}
              >
                <LocateFixed size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" />
                <span className="flex-1">用我现在的位置</span>
                {locating ? <span className="text-xs text-text-secondary">定位中…</span> : null}
                {!locating && currentPlaceId === null ? (
                  <Check size={18} strokeWidth={1.5} className="shrink-0 text-text" aria-hidden />
                ) : null}
              </button>
            </div>

            <h3 className="mt-6 mb-2 px-4 text-xs text-text-secondary">或者选一个地标</h3>
            <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              {places.map((place) => {
                const selected = place.id === currentPlaceId
                return (
                  <button
                    key={place.id}
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    className={rowClass}
                    onClick={() => onPick(place)}
                  >
                    <span className="flex-1">{place.name}</span>
                    {selected ? (
                      <Check size={18} strokeWidth={1.5} className="shrink-0 text-text" aria-hidden />
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
