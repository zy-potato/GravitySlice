/**
 * `/login` 全屏路由的回跳地址解析与安全校验（V1.4-4，纯 TS 零 DOM 依赖）。
 * 防开放重定向：只允许同源站内相对路径（单 `/` 开头、不含 `//` / `\` / 控制字符），且禁止回跳 `/login` 形成死循环。
 */

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export interface LoginRouteState {
  from?: string
  hint?: string
  fromGate?: boolean
}

/** 校验并归一化登录后的站内回跳路径；非法路径或指向 `/login` 自身一律回退到 `/` */
export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '/'
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/')) return '/'
  if (trimmed.startsWith('//') || trimmed.includes('\\') || hasControlChar(trimmed)) return '/'
  const pathname = (trimmed.split(/[?#]/, 1)[0] ?? '/').toLowerCase()
  if (pathname === '/login' || pathname.startsWith('/login/')) return '/'
  return trimmed
}

/** 构造跳转到 `/login` 的 URL；站内非根路径写入 `?from=` 以便刷新页面后仍能回跳 */
export function buildLoginUrl(from?: string | null): string {
  const safe = sanitizeReturnTo(from)
  return safe === '/' ? '/login' : `/login?from=${encodeURIComponent(safe)}`
}

/** 从 router state 或 URL `?from=` 读取安全的回跳路径（state 优先，刷新后回退 query） */
export function readReturnTo(search: string, state: unknown): string {
  const fromState =
    state && typeof state === 'object' && 'from' in state && typeof (state as LoginRouteState).from === 'string'
      ? (state as LoginRouteState).from
      : null
  if (fromState) return sanitizeReturnTo(fromState)
  const params = new URLSearchParams(search)
  return sanitizeReturnTo(params.get('from'))
}

/** 从 router state 读取场景提示文案（如游客写拦截传入的「登录后就能给帖子同感。」） */
export function readLoginHint(state: unknown): string | undefined {
  if (state && typeof state === 'object' && 'hint' in state && typeof (state as LoginRouteState).hint === 'string') {
    const trimmed = (state as LoginRouteState).hint?.trim()
    return trimmed ? trimmed : undefined
  }
  return undefined
}
