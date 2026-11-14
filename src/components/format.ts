import type { RadiusMeters } from '@/data'
import type { DistanceBand } from '@/lib/distance'

/** 距离档位的界面文案，与 PRODUCT §8.1、DATA §10.1 一致（8 档）；只显示档位，不显示精确距离 */
const BAND_LABEL: Record<DistanceBand, string> = {
  '<100m': '100m 内',
  '~200m': '约 200m',
  '~500m': '约 500m',
  '~1km': '约 1km',
  '1-2km': '1–2km',
  '2-5km': '2–5km',
  '5-10km': '5–10km',
  '10km+': '10km 外',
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

/** 「同城」半径（DATA §10.1）。前端只在这里写一次，其余地方一律引用它 */
export const CITY_RADIUS = 50000 satisfies RadiusMeters

/** 半径切换上的档位名：同城档叫「同城」，其余同 formatRadius */
export function formatRadiusOption(meters: number): string {
  return meters === CITY_RADIUS ? '同城' : formatRadius(meters)
}

/**
 * 举手时间（发起人看「想加入的人」）：<1 分钟「刚刚」，<1 小时「N 分钟前」，否则「N 小时前」。
 * 信号最长 2 小时，不会出现跨天。
 */
export function formatRaisedAgo(iso: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  return `${Math.floor(minutes / 60)} 小时前`
}

/** 「我的」页记录时间：今天「14:20」，今年「11月8日 14:20」，更早「2025年11月8日」。按本机时区 */
export function formatRecordTime(iso: string, now: number = Date.now()): string {
  const date = new Date(iso)
  const today = new Date(now)
  const hhmm = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
  if (date.toDateString() === today.toDateString()) return `今天 ${hhmm}`
  if (date.getFullYear() === today.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

/**
 * 「消息」页每间房的最近动静：<1 分钟「刚刚」，<1 小时「N 分钟前」，<24 小时「N 小时前」，
 * 再早：今年「11月8日」，往年「2025年11月8日」。按本机时区
 */
export function formatActivityAgo(iso: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小时前`
  const date = new Date(iso)
  const md = `${date.getMonth() + 1}月${date.getDate()}日`
  return date.getFullYear() === new Date(now).getFullYear() ? md : `${date.getFullYear()}年${md}`
}

/** 碰面记录与搭子的「哪天」：今天 / 昨天 / 今年「11月8日」/ 往年「2025年11月8日」。按本机时区，不显示时刻 */
export function formatMeetDay(iso: string, now: number = Date.now()): string {
  const date = new Date(iso)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString()) return '今天'
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return '昨天'
  const md = `${date.getMonth() + 1}月${date.getDate()}日`
  return date.getFullYear() === today.getFullYear() ? md : `${date.getFullYear()}年${md}`
}

/** 接头房间里的时间分隔：今天「14:20」，其余「11月8日 14:20」。按本机时区 */
export function formatMessageTime(iso: string, now: number = Date.now()): string {
  const date = new Date(iso)
  const hhmm = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
  if (date.toDateString() === new Date(now).toDateString()) return hhmm
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`
}

/** 只显示「时:分」，如只读倒计时的截止时刻 */
export function formatClock(iso: string): string {
  const date = new Date(iso)
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
}
