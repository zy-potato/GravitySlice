/** 广场列表加载骨架：与 SignalCard row 版同高同结构，避免数据到达时跳动 */
export function SignalListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-label="正在加载附近的信号"
      className="divide-y divide-line overflow-hidden rounded-card bg-surface"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="motion-safe:animate-pulse px-4 py-3">
          <div className="flex h-[26px] items-center justify-between gap-3">
            <span className="h-4 w-3/5 rounded-full bg-subtle" />
            <span className="h-3 w-16 rounded-full bg-subtle" />
          </div>
          {/* 元信息行右侧是 32 高的「想加入」胶囊（M3-1），骨架同高 */}
          <div className="mt-1 flex h-8 items-center justify-between gap-3">
            <span className="h-3 w-1/2 rounded-full bg-subtle" />
            <span className="h-8 w-18 rounded-full bg-subtle" />
          </div>
        </div>
      ))}
    </div>
  )
}
