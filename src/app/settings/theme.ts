import { useSyncExternalStore } from 'react'

/**
 * 外观（DATA §39.3 设置 ④）：跟随系统 / 浅色 / 深色，设备级偏好 `gs.settings.theme`，不随账号。
 * 'system' 时移除 `<html data-theme>`，交给 index.css 的 prefers-color-scheme；其余写 data-theme。
 * 同步改 `meta[name=theme-color]`（index.html 里浅深各一条，带 media）：手动选定时两条都写成所选主题的 --bg，
 * 跟随系统时恢复各自原值。首帧前由 index.html 内联脚本按同一规则先应用，刷新不闪色。
 */
export type ThemePreference = 'system' | 'light' | 'dark'

export const THEME_PREFERENCE_KEY = 'gs.settings.theme'

/** 与 index.css 的 --bg 浅 / 深两值一致 */
const THEME_COLOR = { light: '#F7F7F5', dark: '#0B0B0C' } as const

const listeners = new Set<() => void>()

function readPreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(THEME_PREFERENCE_KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

let preference: ThemePreference = typeof window === 'undefined' ? 'system' : readPreference()

function apply(next: ThemePreference) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (next === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', next)
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    const media = meta.getAttribute('media') ?? ''
    const own = media.includes('dark') ? THEME_COLOR.dark : THEME_COLOR.light
    meta.setAttribute('content', next === 'system' ? own : THEME_COLOR[next])
  })
}

export function getThemePreference(): ThemePreference {
  return preference
}

export function setThemePreference(next: ThemePreference) {
  preference = next
  try {
    if (next === 'system') window.localStorage.removeItem(THEME_PREFERENCE_KEY)
    else window.localStorage.setItem(THEME_PREFERENCE_KEY, next)
  } catch {
    // 存储不可用：本次会话仍生效
  }
  apply(next)
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, getThemePreference, () => 'system')
}

/** 启动时调用一次：与 index.html 内联脚本对齐（脚本失败或被拦时兜底） */
export function initThemePreference() {
  preference = readPreference()
  apply(preference)
}
