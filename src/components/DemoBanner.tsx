import { X } from 'lucide-react'

/** 顶部演示模式提示条：低调实底，可关闭（关闭状态由调用方持久化到 gs.demoBannerClosed） */
export function DemoBanner({ onClose }: { onClose: () => void }) {
  return (
    <div
      role="note"
      aria-label="演示模式说明"
      className="flex items-start gap-1 rounded-card border border-line bg-surface py-1 pr-1 pl-4"
    >
      <p className="min-w-0 flex-1 py-2 text-xs text-text-secondary text-pretty">
        <span className="font-medium text-text">演示模式</span>
        <span aria-hidden> · </span>
        <span className="sr-only">：</span>
        附近标着「演示」的信号是为你生成的示例，只在这台设备上，可在页面底部隐藏。
      </p>
      <button
        type="button"
        aria-label="关闭演示模式提示"
        onClick={onClose}
        className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-text-secondary transition-[transform] duration-press ease-soft active:scale-[0.97]"
      >
        <X size={18} strokeWidth={1.5} />
      </button>
    </div>
  )
}
