import { describe, expect, it } from 'vitest'
import { encode } from 'uqr'
import { buildSmtpTransportOptions } from '../../server/src/mailer'
import { isValidInviteCodeFormat, normalizeInviteCode } from '@/lib/invite'
import { buildPostShareCard, buildProfileShareCard } from '@/lib/shareCard'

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

      const qr = encode(card.url, { ecc: 'M', border: 0 })
      expect(qr.size).toBeGreaterThanOrEqual(21)
      expect(qr.data.length).toBe(qr.size)
    })

    it('builds post share card with slice label, author sliceId, and scannable URL', () => {
      const card = buildPostShareCard({
        origin: 'https://gravityslice.cn',
        path: '/plaza/post-abc-123',
        title: '今晚去滨海公园放风',
        text: '微风正好，带了手冲壶，欢迎附近同好一起来坐坐。',
        authorName: '青柠汽水',
        authorSliceId: 'XL87654321',
        sliceLabel: '下楼放风',
      })
      expect(card.kind).toBe('post')
      expect(card.url).toBe('https://gravityslice.cn/plaza/post-abc-123')
      expect(card.sliceId).toBe('XL87654321')
      if (card.kind === 'post') {
        expect(card.sliceLabel).toBe('下楼放风')
      }
      expect(JSON.stringify(card)).not.toMatch(/lat|lng|coords/)
    })
  })
})
