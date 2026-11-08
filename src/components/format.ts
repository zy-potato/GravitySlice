import type { DistanceBand } from '@/lib/distance'

/** 距离档位的界面文案，与 PRODUCT §8.1 一致；只显示档位，不显示精确距离 */
const BAND_LABEL: Record<DistanceBand, string> = {
  '<100m': '100m 内',
  '~200m': '约 200m',
  '~500m': '约 500m',
  '~1km': '约 1km',
  '1-2km': '1–2km',
  '2km+': '2km 外',
}

export function formatDistanceBand(band: DistanceBand): string {
  return BAND_LABEL[band]
}

/**
 * 剩余时间按量级显示：<10 分钟才按秒走（m:ss），10–59 分钟显示「N 分钟」（向上取整），
 * ≥1 小时显示「H 小时 M 分」。避免一屏几个秒表同时跳动，「快到期」反而更醒目。
 */
export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  if (safe < 600) return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
  const minutes = Math.ceil(safe / 60)
  if (minutes < 60) return `${minutes} 分钟`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`
}

export function formatRadius(meters: number): string {
  return meters >= 1000 ? `${meters / 1000}km` : `${meters}m`
}
