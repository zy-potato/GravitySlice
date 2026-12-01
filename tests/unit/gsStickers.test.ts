/**
 * V1.2-6 二期「切片精灵」贴纸包单测：
 * 验证 12 个贴纸 ID 唯一性、查询/预览辅助函数，以及 public/stickers/gs-*.webp 磁盘资产头校验。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  GS_STICKERS,
  chatMessagePreviewText,
  getGsSticker,
  gsStickerPreview,
  gsStickerUrl,
  isGsStickerId,
} from '@/lib/gsStickers'

describe('GS_STICKERS 贴纸包注册表', () => {
  it('共 12 个贴纸且 id / label 不重复，短码格式合法', () => {
    expect(GS_STICKERS).toHaveLength(12)
    const ids = new Set(GS_STICKERS.map((s) => s.id))
    const labels = new Set(GS_STICKERS.map((s) => s.label))
    expect(ids.size).toBe(12)
    expect(labels.size).toBe(12)
    for (const s of GS_STICKERS) {
      expect(s.id).toMatch(/^slice-[a-z]+$/)
      expect(s.label.length).toBeGreaterThanOrEqual(2)
      expect(isGsStickerId(s.id)).toBe(true)
      expect(getGsSticker(s.id)).toEqual(s)
    }
  })

  it('未知贴纸 id 被拒绝且 getGsSticker 返回 null', () => {
    expect(isGsStickerId('slice-unknown')).toBe(false)
    expect(isGsStickerId('')).toBe(false)
    expect(isGsStickerId(null)).toBe(false)
    expect(isGsStickerId(123)).toBe(false)
    expect(getGsSticker('slice-unknown')).toBeNull()
    expect(getGsSticker(undefined)).toBeNull()
  })

  it('URL、预览与列表摘要格式化正确', () => {
    expect(gsStickerUrl('slice-hi')).toBe('/stickers/gs-slice-hi.webp')
    expect(gsStickerUrl('slice-coffee', 'https://cdn.example.com/static/')).toBe(
      'https://cdn.example.com/static/gs-slice-coffee.webp',
    )
    expect(gsStickerPreview('slice-cheers')).toBe('[贴纸·下次还约]')
    expect(gsStickerPreview('bad-id')).toBe('[贴纸]')
    expect(chatMessagePreviewText({ type: 'image', text: '' })).toBe('[图片]')
    expect(chatMessagePreviewText({ type: 'video', text: '' })).toBe('[视频]')
    expect(chatMessagePreviewText({ type: 'sticker', text: '', stickerId: 'slice-ok' })).toBe('[贴纸·没问题]')
    expect(chatMessagePreviewText({ type: 'text', text: '晚上见' })).toBe('晚上见')
    expect(chatMessagePreviewText({ text: '旧消息' })).toBe('旧消息')
  })

  it('public/stickers/gs-*.webp 12 个 WebP 资源全部存在且带合法 RIFF WEBP 头', () => {
    for (const { id } of GS_STICKERS) {
      const file = path.join(process.cwd(), 'public', 'stickers', `gs-${id}.webp`)
      const buf = readFileSync(file)
      expect(buf.byteLength, `${file} 太小`).toBeGreaterThan(500)
      expect(buf.byteLength, `${file} 过大`).toBeLessThan(30_000)
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF')
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP')
    }
  })
})
