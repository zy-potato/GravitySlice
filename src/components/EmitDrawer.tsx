import { useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { Drawer } from 'vaul'
import { toast } from 'sonner'
import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'
import { SLICES, type SliceKey } from '@/components/slices'

const PHRASES = ['下楼透口气', '拼一杯咖啡', '现在就去', '球场缺我一个', '等我 5 分钟']
const DURATIONS = [
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '1 小时' },
  { value: 120, label: '2 小时' },
]
const STEP_TITLES = ['选择话题', '写一句话、选地标', '选择有效期']
const NOTE_MAX = 40 // 与 docs/DATA.md §5 数据契约一致
const LANDMARK_MAX = 30

/** 按码位计数，与 store.ts 的 [...text].length 口径一致 */
function textLength(text: string) {
  return [...text].length
}

export function EmitDrawer({ trigger }: { trigger: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  const [sliceKey, setSliceKey] = useState<SliceKey>('coffee')
  const [message, setMessage] = useState('')
  const [landmark, setLandmark] = useState('')
  const [duration, setDuration] = useState(30)

  const note = message.trim()
  const place = landmark.trim()
  const canPublish =
    note.length > 0 &&
    textLength(note) <= NOTE_MAX &&
    place.length > 0 &&
    textLength(place) <= LANDMARK_MAX

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) setStep(0)
  }

  function handlePublish() {
    if (!canPublish) return
    setOpen(false)
    setStep(0)
    toast.success('信号已发布（演示，不会真的发出）')
  }

  return (
    <Drawer.Root open={open} onOpenChange={handleOpenChange} shouldScaleBackground={false}>
      <Drawer.Trigger asChild>{trigger}</Drawer.Trigger>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 bg-overlay" />
        <Drawer.Content
          aria-describedby={undefined}
          className={cx(
            'fixed inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full max-w-[480px] flex-col outline-none',
            // 进出场动画由 vaul 提供，时长在 index.css 按 DESIGN §6 改写（280ms / 220ms）
            'rounded-t-sheet border-t border-line bg-glass backdrop-blur-xl',
          )}
        >
          <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />

          <header className="shrink-0 px-4 pt-4 pb-2">
            <p className="text-xs text-text-secondary tnum">
              第 {step + 1} / 3 步
            </p>
            <Drawer.Title className="mt-1 text-base font-semibold">
              {STEP_TITLES[step]}
            </Drawer.Title>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">
            {step === 0 ? (
              <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                {SLICES.map((slice) => (
                  <button
                    key={slice.key}
                    type="button"
                    onClick={() => setSliceKey(slice.key)}
                    className="focus-ring flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left"
                  >
                    <span
                      className="size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: slice.dot }}
                    />
                    <span className="flex-1 text-sm">{slice.name}</span>
                    {slice.key === sliceKey ? (
                      <Check size={18} strokeWidth={1.5} className="text-accent" />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}

            {step === 1 ? (
              <div className="space-y-4">
                <div>
                  <label htmlFor="emit-note" className="mb-2 block text-xs text-text-secondary">
                    此刻想说的一句话（40 字内）
                  </label>
                  <textarea
                    id="emit-note"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={3}
                    maxLength={NOTE_MAX}
                    placeholder="例如：下楼买杯咖啡，有人拼单吗"
                    className="focus-ring w-full resize-none rounded-card bg-subtle px-3 py-3 text-sm placeholder:text-text-secondary"
                  />
                </div>
                <div>
                  <p className="mb-2 text-xs text-text-secondary">或者选一句短语</p>
                  <div className="flex flex-wrap gap-2">
                    {PHRASES.map((phrase) => (
                      <button
                        key={phrase}
                        type="button"
                        onClick={() => setMessage(phrase)}
                        className={cx(
                          'focus-ring h-11 cursor-pointer rounded-full px-4 text-sm transition-colors duration-micro',
                          message === phrase
                            ? 'bg-accent text-on-accent'
                            : 'bg-subtle text-text',
                        )}
                      >
                        {phrase}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label htmlFor="landmark" className="mb-2 block text-xs text-text-secondary">
                    附近地标（模糊即可，不要写门牌号）
                  </label>
                  <input
                    id="landmark"
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    maxLength={LANDMARK_MAX}
                    placeholder="例如：3 号楼咖啡机旁"
                    className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-sm placeholder:text-text-secondary"
                  />
                </div>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                {DURATIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setDuration(option.value)}
                    className="focus-ring flex min-h-11 w-full cursor-pointer items-center px-4 py-3 text-left text-sm"
                  >
                    <span className="flex-1 tnum">{option.label}</span>
                    {option.value === duration ? (
                      <Check size={18} strokeWidth={1.5} className="text-accent" />
                    ) : null}
                  </button>
                ))}
                <p className="px-4 py-3 text-xs text-text-secondary">
                  到期后信号自动消失。发起新信号会自动结束旧的。
                </p>
              </div>
            ) : null}
          </div>

          {step === 2 && !canPublish ? (
            <p className="shrink-0 px-4 pt-2 text-xs text-text-secondary">
              一句话和地标都填好才能发布，点「上一步」回去补全
            </p>
          ) : null}

          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
            {step > 0 ? (
              <Button variant="text" onClick={() => setStep(step - 1)}>
                上一步
              </Button>
            ) : (
              <span />
            )}
            {step < 2 ? (
              <Button className="px-6" onClick={() => setStep(step + 1)}>
                下一步
              </Button>
            ) : (
              <Button className="px-6" disabled={!canPublish} onClick={handlePublish}>
                发布信号
              </Button>
            )}
          </footer>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
