/** 广场列表加载骨架：与 SignalCard row 版同高同结构，避免数据到达时跳动 */
export function SignalListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-label="正在加载附近的信号"
      className="divide-y divide-line overflow-hidden rounded-card bg-surface"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="animate-pulse px-4 py-3">
          <div className="flex h-[26px] items-center justify-between gap-3">
            <span className="h-4 w-3/5 rounded-full bg-subtle" />
            <span className="h-3 w-16 rounded-full bg-subtle" />
          </div>
          <div className="mt-1 flex h-5 items-center justify-between gap-3">
            <span className="h-3 w-1/2 rounded-full bg-subtle" />
            <span className="h-3 w-10 rounded-full bg-subtle" />
          </div>
        </div>
      ))}
    </div>
  )
}
