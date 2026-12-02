/**
 * V1.3-1 G1 二维码分享卡片数据模型（纯 TS，零 DOM 依赖，供单测与多端共用）。
 *
 * 隐私红线：仅允许承载公开引力号、昵称、简介/帖子公开摘要与公开站内链接，
 * 严禁包含精确坐标、邮箱、手机号或任何私域标识。
 */

export type ShareCardPayload =
  | {
      kind: 'profile'
      title: string
      sliceId: string | null
      subtitle: string
      url: string
      hint: string
    }
  | {
      kind: 'post'
      title: string
      authorName: string
      sliceId: string | null
      sliceLabel: string | null
      excerpt: string
      url: string
      hint: string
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

export function buildProfileShareCard(input: {
  origin: string
  path: string
  name: string
  sliceId: string | null
  bio?: string
}): ShareCardPayload {
  const url = `${normalizeOrigin(input.origin)}${input.path.startsWith('/') ? input.path : `/${input.path}`}`
  return {
    kind: 'profile',
    title: clipText(input.name, 24) || '引力切片用户',
    sliceId: input.sliceId,
    subtitle: clipText(input.bio ?? '', 68) || '在引力切片，按此刻想做的事约个真实线下局。',
    url,
    hint: input.sliceId ? `扫码或搜索引力号 ${input.sliceId} 找到我` : '扫码打开主页，一起约线下局',
  }
}

export function buildPostShareCard(input: {
  origin: string
  path: string
  title?: string | null
  text: string
  authorName: string
  authorSliceId: string | null
  sliceLabel?: string | null
}): ShareCardPayload {
  const url = `${normalizeOrigin(input.origin)}${input.path.startsWith('/') ? input.path : `/${input.path}`}`
  const headline = clipText(input.title ?? '', 36) || clipText(input.text, 36) || '引力切片广场分享'
  const excerpt = input.title ? clipText(input.text, 88) : clipText(input.text, 88)
  return {
    kind: 'post',
    title: headline,
    authorName: clipText(input.authorName, 20) || '引力切片用户',
    sliceId: input.authorSliceId,
    sliceLabel: input.sliceLabel ?? null,
    excerpt,
    url,
    hint: input.authorSliceId ? `扫码看帖 · 作者引力号 ${input.authorSliceId}` : '扫码看帖并一键转成信号约局',
  }
}
