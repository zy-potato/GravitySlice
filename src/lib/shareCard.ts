/**
 * V1.3-1 G1 二维码分享卡片数据模型（纯 TS，零 DOM 依赖，供单测与多端共用）。
 * V1.3-4c 按契约 v1.3-4 §6 调整：个人名片加 `avatarUrl`；帖子版用内容分区 `categoryLabel`
 * 替代原信号切片 `sliceLabel`，并加首图 `coverUrl`。
 *
 * 隐私红线：仅允许承载公开引力号、昵称、简介/帖子公开摘要、同源公开媒体地址与公开站内链接，
 * 严禁包含精确坐标、邮箱、手机号或任何私域标识。
 */

export type ShareCardPayload =
  | {
      kind: 'profile'
      title: string
      sliceId: string | null
      subtitle: string
      /** 仅同源头像地址；否则 null，绘首字徽章 */
      avatarUrl: string | null
      url: string
      hint: string
    }
  | {
      kind: 'post'
      title: string
      authorName: string
      sliceId: string | null
      /** 内容分区名（替代原 sliceLabel） */
      categoryLabel: string
      excerpt: string
      /** 首图或视频封面（同源）；纯文字或无封面时 null */
      coverUrl: string | null
      url: string
      hint: string
    }

/** 二维码纠错级别（契约 §6：Q，约 25% 码字可恢复，中心品牌圆点占位后仍可秒扫） */
export const SHARE_CARD_QR_ECC = 'Q' as const
/** 二维码白底静区宽度（模块数），规范要求 ≥ 4 */
export const SHARE_CARD_QR_QUIET_MODULES = 4
/** 中心品牌圆点（含白色描边圈）遮挡码区面积上限比例：契约 ≤ 6%，取 5% 留余量 */
export const SHARE_CARD_QR_MARK_AREA_RATIO = 0.05

/**
 * 中心品牌圆点（含白圈）半径：遮挡面积 = π r² ≤ 码区（不含静区）面积 × 5%。
 * @param symbolSize 码区边长（像素或模块，同单位返回）
 */
export function shareCardQrMarkRadius(symbolSize: number): number {
  return Math.sqrt((SHARE_CARD_QR_MARK_AREA_RATIO * symbolSize * symbolSize) / Math.PI)
}

function clipText(raw: string, maxChars: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  const chars = [...clean]
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : clean
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '')
}

/**
 * 只放行同源媒体地址（站内绝对路径或与 origin 同源的完整地址），其余（`idb:` 本机库、
 * `data:` / `blob:`、协议相对 `//`、跨域地址）一律 null，避免 Canvas 跨域污染导致无法导出。
 */
export function sameOriginMediaUrl(ref: string | null | undefined, origin: string): string | null {
  if (!ref) return null
  const base = normalizeOrigin(origin)
  if (ref.startsWith('/') && !ref.startsWith('//')) return `${base}${ref}`
  if (base && ref.startsWith(`${base}/`)) return ref
  return null
}

export function buildProfileShareCard(input: {
  origin: string
  path: string
  name: string
  sliceId: string | null
  bio?: string
  avatarUrl?: string | null
}): ShareCardPayload {
  const url = `${normalizeOrigin(input.origin)}${input.path.startsWith('/') ? input.path : `/${input.path}`}`
  return {
    kind: 'profile',
    title: clipText(input.name, 24) || '引力切片用户',
    sliceId: input.sliceId,
    subtitle: clipText(input.bio ?? '', 68) || '在引力切片，按此刻想做的事约个真实线下局。',
    avatarUrl: sameOriginMediaUrl(input.avatarUrl, input.origin),
    url,
    // 引力号已在卡片胶囊里，提示语不再重复，避免窄宽下把号码折成两行（design-v1.3-4c）
    hint: input.sliceId ? '扫码或搜索上方引力号找到我' : '扫码打开主页，一起约线下局',
  }
}

export function buildPostShareCard(input: {
  origin: string
  path: string
  title?: string | null
  text: string
  authorName: string
  authorSliceId: string | null
  categoryLabel: string
  /** 首图 ref 或视频封面 ref；非同源时自动置 null */
  coverRef?: string | null
}): ShareCardPayload {
  const url = `${normalizeOrigin(input.origin)}${input.path.startsWith('/') ? input.path : `/${input.path}`}`
  const headline = clipText(input.title ?? '', 36) || clipText(input.text, 36) || '引力切片广场分享'
  // 无标题时标题已取正文前 36 字，摘要不再重复同一段
  const cleanText = input.text.replace(/\s+/g, ' ').trim()
  const excerpt = input.title?.trim() ? clipText(cleanText, 88) : clipText([...cleanText].slice(36).join(''), 88)
  return {
    kind: 'post',
    title: headline,
    authorName: clipText(input.authorName, 20) || '引力切片用户',
    sliceId: input.authorSliceId,
    categoryLabel: clipText(input.categoryLabel, 8) || '广场',
    excerpt,
    coverUrl: sameOriginMediaUrl(input.coverRef, input.origin),
    url,
    hint: '扫码看帖并一键转成信号约局',
  }
}
