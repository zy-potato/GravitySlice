import { describe, expect, it } from 'vitest'
import { encode } from 'uqr'
import { buildSmtpTransportOptions } from '../../server/src/mailer'
import { isValidInviteCodeFormat, normalizeInviteCode } from '@/lib/invite'
import {
  SHARE_CARD_QR_ECC,
  SHARE_CARD_QR_QUIET_MODULES,
  buildPostShareCard,
  buildProfileShareCard,
  sameOriginMediaUrl,
  shareCardQrMarkRadius,
} from '@/lib/shareCard'

describe('V1.3-1 launch helpers', () => {
  describe('SMTP transport options (Resend 465 TLS / STARTTLS 587 / Mailpit 1025)', () => {
    it('configures Mailpit local 1025 without TLS or auth', () => {
      const opts = buildSmtpTransportOptions({
        smtpHost: 'mailpit',
        smtpPort: 1025,
        smtpSecure: false,
        smtpUser: '',
        smtpPass: '',
        smtpTimeoutMs: 10_000,
      })
      expect(opts.host).toBe('mailpit')
      expect(opts.port).toBe(1025)
      expect(opts.secure).toBe(false)
      expect(opts.ignoreTLS).toBe(true)
      expect(opts.auth).toBeUndefined()
    })

    it('configures Resend 465 SMTPS with strict TLS and auth', () => {
      const opts = buildSmtpTransportOptions({
        smtpHost: 'smtp.resend.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'resend',
        smtpPass: 're_test_placeholder',
        smtpTimeoutMs: 8000,
      })
      expect(opts.host).toBe('smtp.resend.com')
      expect(opts.port).toBe(465)
      expect(opts.secure).toBe(true)
      expect(opts.requireTLS).toBe(true)
      expect(opts.ignoreTLS).toBeUndefined()
      expect(opts.auth).toEqual({ user: 'resend', pass: 're_test_placeholder' })
      expect(opts.connectionTimeout).toBe(8000)
    })

    it('configures 587 STARTTLS when auth is present and secure is false', () => {
      const opts = buildSmtpTransportOptions({
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'mailer',
        smtpPass: 'secret_placeholder',
        smtpTimeoutMs: 10_000,
      })
      expect(opts.secure).toBe(false)
      expect(opts.requireTLS).toBe(true)
      expect(opts.ignoreTLS).toBeUndefined()
      expect(opts.auth).toEqual({ user: 'mailer', pass: 'secret_placeholder' })
    })
  })

  describe('invite code format helpers', () => {
    it('normalizes whitespace and casing', () => {
      expect(normalizeInviteCode('  gs-ab12-cd34  ')).toBe('GS-AB12-CD34')
      expect(normalizeInviteCode(null)).toBe('')
    })

    it('validates allowed length and character set', () => {
      expect(isValidInviteCodeFormat('GS-ABCD-2345')).toBe(true)
      expect(isValidInviteCodeFormat('SEED2026')).toBe(true)
      expect(isValidInviteCodeFormat('AB1')).toBe(false)
      expect(isValidInviteCodeFormat('GS_BAD_CHAR')).toBe(false)
      expect(isValidInviteCodeFormat('A'.repeat(33))).toBe(false)
    })
  })

  describe('G1 QR share card payloads (zero coordinates / zero PII)', () => {
    it('builds profile share card with canonical URL and valid QR matrix', () => {
      const card = buildProfileShareCard({
        origin: 'https://gravityslice.cn/',
        path: '/u/GS12345678',
        name: '山海咖啡',
        sliceId: 'GS12345678',
        bio: '周末手冲与城市漫步',
      })
      expect(card.kind).toBe('profile')
      expect(card.url).toBe('https://gravityslice.cn/u/GS12345678')
      expect(card.sliceId).toBe('GS12345678')
      expect(JSON.stringify(card)).not.toMatch(/lat|lng|coords|@|138/)

      const qr = encode(card.url, { ecc: SHARE_CARD_QR_ECC, border: 0 })
      expect(qr.size).toBeGreaterThanOrEqual(21)
      expect(qr.data.length).toBe(qr.size)
    })

    it('builds post share card with category label, author sliceId, and scannable URL', () => {
      const card = buildPostShareCard({
        origin: 'https://gravityslice.cn',
        path: '/plaza/post-abc-123',
        title: '今晚去滨海公园放风',
        text: '微风正好，带了手冲壶，欢迎附近同好一起来坐坐。',
        authorName: '青柠汽水',
        authorSliceId: 'XL87654321',
        categoryLabel: '生活分享',
        coverRef: '/api/post-images/img-1',
      })
      expect(card.kind).toBe('post')
      expect(card.url).toBe('https://gravityslice.cn/plaza/post-abc-123')
      expect(card.sliceId).toBe('XL87654321')
      if (card.kind === 'post') {
        expect(card.categoryLabel).toBe('生活分享')
        expect(card.coverUrl).toBe('https://gravityslice.cn/api/post-images/img-1')
        expect('sliceLabel' in card).toBe(false)
      }
      expect(JSON.stringify(card)).not.toMatch(/lat|lng|coords/)
    })
  })

  describe('V1.3-4c 分享卡契约 §6（同源媒体、纠错 Q、中心圆点面积）', () => {
    it('只放行同源媒体地址，idb / data / blob / 协议相对 / 跨域一律 null', () => {
      const origin = 'https://gravityslice.cn/'
      expect(sameOriginMediaUrl('/api/avatars/a.webp', origin)).toBe('https://gravityslice.cn/api/avatars/a.webp')
      expect(sameOriginMediaUrl('https://gravityslice.cn/demo/p.jpg', origin)).toBe('https://gravityslice.cn/demo/p.jpg')
      for (const ref of ['idb:post-1', 'data:image/png;base64,AAAA', 'blob:https://gravityslice.cn/x', '//cdn.example.com/a.jpg', 'https://cdn.example.com/a.jpg', 'https://gravityslice.cn.evil.com/a.jpg', '', null, undefined]) {
        expect(sameOriginMediaUrl(ref, origin), String(ref)).toBeNull()
      }
    })

    it('个人名片：同源头像保留，非同源头像置 null；默认简介兜底', () => {
      const base = { origin: 'https://gravityslice.cn', path: '/u/GS1', name: '  山海  咖啡 ', sliceId: 'GS1' }
      const withAvatar = buildProfileShareCard({ ...base, avatarUrl: '/api/avatars/u1.webp' })
      const crossOrigin = buildProfileShareCard({ ...base, avatarUrl: 'https://cdn.example.com/u1.webp' })
      const local = buildProfileShareCard({ ...base, avatarUrl: 'idb:avatar-1' })
      if (withAvatar.kind !== 'profile' || crossOrigin.kind !== 'profile' || local.kind !== 'profile') throw new Error('kind')
      expect(withAvatar.avatarUrl).toBe('https://gravityslice.cn/api/avatars/u1.webp')
      expect(crossOrigin.avatarUrl).toBeNull()
      expect(local.avatarUrl).toBeNull()
      expect(withAvatar.title).toBe('山海 咖啡')
      expect(withAvatar.subtitle.length).toBeGreaterThan(0)
    })

    it('帖子卡：分区名必有、纯文字无封面、长文本截断，无标题时摘要不重复标题', () => {
      const long = '一'.repeat(36) + '二'.repeat(120)
      const card = buildPostShareCard({
        origin: 'https://gravityslice.cn',
        path: 'plaza/p1',
        title: null,
        text: long,
        authorName: '青柠汽水',
        authorSliceId: null,
        categoryLabel: '学习站',
      })
      if (card.kind !== 'post') throw new Error('kind')
      expect(card.url).toBe('https://gravityslice.cn/plaza/p1')
      expect(card.coverUrl).toBeNull()
      expect(card.categoryLabel).toBe('学习站')
      expect(card.title).toBe(`${'一'.repeat(36)}…`)
      expect(card.excerpt.startsWith('二')).toBe(true)
      expect([...card.excerpt].length).toBe(89)
      expect(card.hint).toContain('扫码看帖')
    })

    it('二维码纠错 Q、静区 ≥ 4 模块，中心圆点遮挡面积 ≤ 6%', () => {
      expect(SHARE_CARD_QR_ECC).toBe('Q')
      expect(SHARE_CARD_QR_QUIET_MODULES).toBeGreaterThanOrEqual(4)
      const qr = encode('https://gravityslice.cn/plaza/0b6f4c3e-7d1a-4c55-9a43-2f6d2b8b7e11', { ecc: SHARE_CARD_QR_ECC, border: 0 })
      expect(qr.data.length).toBe(qr.size)
      const r = shareCardQrMarkRadius(qr.size)
      expect((Math.PI * r * r) / (qr.size * qr.size)).toBeLessThanOrEqual(0.06)
      expect(r).toBeGreaterThan(1)
    })
  })
})
