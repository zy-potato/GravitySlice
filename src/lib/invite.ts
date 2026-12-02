/**
 * V1.3-1 邀请码格式规范与校验（纯 TS，零 DOM 依赖，供前后端共用）。
 */
export const INVITE_CODE_PATTERN = /^[A-Z0-9-]{4,32}$/

export function normalizeInviteCode(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.trim().toUpperCase()
}

export function isValidInviteCodeFormat(code: string): boolean {
  return INVITE_CODE_PATTERN.test(code)
}
