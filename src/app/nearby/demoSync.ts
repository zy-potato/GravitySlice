import { clearDemoSignals, generateDemoSignals } from '@/demo'
import type { GridPoint } from '@/app/nearby/useOrigin'

/**
 * 本机演示数据与原点同步（DATA §9.4、§16.5）：记在模块里而不是附近页里。
 * generateDemoSignals 先清后建，会删掉演示信号上的回应、房间与消息，所以同一原点只生成一次：
 * 离开附近页再回来（页面重新挂载）不重新生成；只有原点变了、页面重新加载（模块重置）、
 * 隐藏后重新打开演示数据时才生成。
 */
let demoKey: string | null = null

export function syncDemo(origin: GridPoint, hidden: boolean): void {
  const key = hidden ? 'hidden' : `${origin.lat},${origin.lng}`
  if (key === demoKey) return
  if (hidden) clearDemoSignals()
  else generateDemoSignals({ origin })
  demoKey = key
}
