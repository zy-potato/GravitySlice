import { POST_CATEGORIES, type PostCategory } from '@/data'

/** 内容分区的展示名（契约 v1.3-4 §1.1）：精选视频 / 学习站 / 生活分享 / 城市探索 / 运动户外 / 约局返图 */
export function categoryLabel(category: PostCategory): string {
  return POST_CATEGORIES.find((item) => item.key === category)?.label ?? category
}
