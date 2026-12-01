/**
 * V1.2-6 二期「切片精灵」贴纸包（纯 TS 零 DOM，供前端懒加载选择器、服务端校验、本地内存层共用）。
 * 注意：首包不引入本模块（api 首包余量受限），仅在 constants.ts 中 `import type { GsStickerId }`。
 */
export const GS_STICKERS = [
  { id: 'slice-hi', label: '出来放风' },
  { id: 'slice-coffee', label: '喝杯咖啡' },
  { id: 'slice-meal', label: '干饭啦' },
  { id: 'slice-hoop', label: '打球去' },
  { id: 'slice-shuttle', label: '挥一拍' },
  { id: 'slice-game', label: '来一把' },
  { id: 'slice-onway', label: '马上到' },
  { id: 'slice-here', label: '我到啦' },
  { id: 'slice-ok', label: '没问题' },
  { id: 'slice-thanks', label: '多谢搭子' },
  { id: 'slice-wait', label: '等我一下' },
  { id: 'slice-cheers', label: '下次还约' },
] as const

export type GsStickerId = (typeof GS_STICKERS)[number]['id']

export interface GsStickerMeta {
  id: GsStickerId
  label: string
}

const STICKER_MAP = new Map<string, GsStickerMeta>(GS_STICKERS.map((item) => [item.id, item]))

export function isGsStickerId(value: unknown): value is GsStickerId {
  return typeof value === 'string' && STICKER_MAP.has(value)
}

export function getGsSticker(id: string | null | undefined): GsStickerMeta | null {
  if (!id) return null
  return STICKER_MAP.get(id) ?? null
}

/** 贴纸静态 WebP 地址（可由外部传入 CDN baseUrl，默认走同源 /stickers/） */
export function gsStickerUrl(id: GsStickerId, baseUrl = '/stickers'): string {
  const clean = baseUrl.replace(/\/+$/, '')
  return `${clean}/gs-${id}.webp`
}

export function gsStickerPreview(id: string | null | undefined): string {
  const meta = getGsSticker(id)
  return meta ? `[贴纸·${meta.label}]` : '[贴纸]'
}

export function chatMessagePreviewText(msg: {
  type?: 'text' | 'image' | 'video' | 'sticker'
  text?: string
  stickerId?: string | null
}): string {
  if (msg.type === 'image') return '[图片]'
  if (msg.type === 'video') return '[视频]'
  if (msg.type === 'sticker') return gsStickerPreview(msg.stickerId)
  return msg.text ?? ''
}
