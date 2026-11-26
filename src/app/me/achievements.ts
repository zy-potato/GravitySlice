import { CalendarCheck, CalendarCheck2, Handshake, Newspaper, Shapes, UsersRound, type LucideIcon } from 'lucide-react'
import type { AchievementKey } from '@/data'

/**
 * 六枚成就的界面文案（DATA §38.1、DESIGN §14.3 组局足迹）：名字短、说明只讲「做到了什么」，
 * 不写进度、排名、积分，也不出现「连续」。站内通知行、系统横幅、足迹页共用这一份。
 */
export const ACHIEVEMENT_META: Readonly<Record<AchievementKey, { name: string; detail: string; icon: LucideIcon }>> = {
  'first-meet': { name: '首次碰面', detail: '和附近的人第一次碰上面', icon: Handshake },
  'first-buddy': { name: '首个搭子', detail: '碰过面后，你们都点了「下次还约」', icon: UsersRound },
  'new-slice': { name: '解锁新切片', detail: '在第二个切片里也碰过面', icon: Shapes },
  'month-3': { name: '单月 3 局', detail: '同一个月里碰面满 3 次', icon: CalendarCheck },
  'month-5': { name: '单月 5 局', detail: '同一个月里碰面满 5 次', icon: CalendarCheck2 },
  'post-meet': { name: '帖子促成碰面', detail: '你的帖子转成的信号，约成了一次线下局', icon: Newspaper },
}

/** 通知与横幅的一句话：「解锁成就「首次碰面」」，不含人名、地点 */
export function achievementSentence(key: AchievementKey): string {
  return `解锁成就「${ACHIEVEMENT_META[key].name}」`
}

/** 足迹页地址；带 highlight 时进页后高亮那一枚约 2 秒 */
export function footprintPath(highlight?: AchievementKey | null): string {
  return highlight ? `/me/footprint?highlight=${encodeURIComponent(highlight)}` : '/me/footprint'
}

/** 四个数各自的钻取页（DATA §39.3） */
export const FOOTPRINT_STAT_PATH = {
  month: '/me/footprint/month',
  total: '/me/footprint/all',
  slices: '/me/footprint/slices',
  buddies: '/me/footprint/buddies',
} as const
