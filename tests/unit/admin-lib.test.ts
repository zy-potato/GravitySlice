import { describe, expect, it } from 'vitest'
import {
  buildAppealsPath,
  buildPenaltiesPath,
  buildReportsPath,
  canRemoveReportTarget,
  defaultLevelForKind,
  formatAdminTime,
  formatPenaltyBrief,
  isSingleMessageAuditTarget,
  normalizeUserLookupInput,
  sanitizeAdminDisplayText,
  shortId,
  validateTextLength,
} from '@/admin/lib'

describe('src/admin/lib 纯工具函数', () => {
  it('正确拼装举报/处罚/申诉查询参数与 HMAC 游标并限制 limit 范围', () => {
    expect(buildReportsPath()).toBe('/admin/reports?limit=20')
    expect(buildReportsPath({ targetType: 'all', limit: 999 })).toBe('/admin/reports?limit=50')
    expect(buildReportsPath({ targetType: 'dm_message', cursor: 'sig.payload+=/', limit: 15 })).toBe(
      '/admin/reports?targetType=dm_message&cursor=sig.payload%2B%3D%2F&limit=15',
    )

    expect(buildPenaltiesPath({ userId: '  XL12345678  ', status: 'all', cursor: 'c1', limit: 0 })).toBe(
      '/admin/penalties?userId=XL12345678&status=all&cursor=c1&limit=1',
    )
    expect(buildAppealsPath({ status: 'pending', cursor: 'ap_cursor' })).toBe(
      '/admin/appeals?status=pending&cursor=ap_cursor&limit=20',
    )
  })

  it('严格区分可下架目标与单条审计聊天目标（D3 / D9 契约）', () => {
    expect(canRemoveReportTarget('post')).toBe(true)
    expect(canRemoveReportTarget('comment')).toBe(true)
    expect(canRemoveReportTarget('signal')).toBe(true)
    expect(canRemoveReportTarget('visitor')).toBe(false)
    expect(canRemoveReportTarget('dm_message')).toBe(false)
    expect(canRemoveReportTarget('meet_message')).toBe(false)

    expect(isSingleMessageAuditTarget('dm_message')).toBe(true)
    expect(isSingleMessageAuditTarget('meet_message')).toBe(true)
    expect(isSingleMessageAuditTarget('post')).toBe(false)
    expect(isSingleMessageAuditTarget('signal')).toBe(false)
  })

  it('脱敏错误与预览文本：剥离管理员口令与高精度经纬度数字', () => {
    const token = 'super-secret-admin-999'
    const dirty = `请求头携带 ${token} 失败，位置 31.230416, 121.473701`
    const cleaned = sanitizeAdminDisplayText(dirty, token)
    expect(cleaned).not.toContain(token)
    expect(cleaned).not.toMatch(/\b\d{2,3}\.\d{5,}\b/)
    expect(cleaned).toContain('[已脱敏]')
    expect(cleaned).toContain('[坐标已隐藏]')
  })

  it('格式化 ID、时间、处罚摘要与校验 Unicode 字数', () => {
    expect(shortId('GS88888888')).toBe('GS88888888')
    expect(shortId('123e4567-e89b-12d3-a456-426614174000')).toBe('123e4567…4000')
    expect(normalizeUserLookupInput(' xl00000001 ')).toBe('XL00000001')
    expect(normalizeUserLookupInput(' 123e4567-e89b-12d3-a456-426614174000 ')).toBe(
      '123e4567-e89b-12d3-a456-426614174000',
    )

    expect(defaultLevelForKind('mute')).toBe(1)
    expect(defaultLevelForKind('ban')).toBe(3)
    expect(formatPenaltyBrief({ kind: 'ban', level: 4, status: 'active' })).toBe('封禁（4 级 · 永久） · 生效中')
    expect(formatAdminTime('invalid-date')).toBe('—')
    expect(formatAdminTime('2026-12-01T12:30:00.000Z')).toMatch(/^2026-12-01 \d{2}:30$/)

    const shortErr = validateTextLength('太短了', 10, 500, '处罚理由')
    expect(shortErr.ok).toBe(false)
    const emojiTen = validateTextLength('违规引流😀😀😀😀😀😀', 10, 500, '处罚理由')
    expect(emojiTen).toEqual({ ok: true, value: '违规引流😀😀😀😀😀😀' })
  })
})
