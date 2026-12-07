/**
 * 全屏视频静音偏好（V1.4-3 F4）：设备级偏好 `gs.settings.videoMuted`（'1' | '0'），不含坐标与凭证。
 * 默认 null（未设置过，由用户主动点开全屏时优先尝试有声播放，浏览器策略拒绝时回退静音）。
 */
export const VIDEO_MUTED_KEY = 'gs.settings.videoMuted'

export function getVideoMutedPreference(): boolean | null {
  try {
    const raw = window.localStorage.getItem(VIDEO_MUTED_KEY)
    if (raw === '1') return true
    if (raw === '0') return false
    return null
  } catch {
    return null
  }
}

export function setVideoMutedPreference(muted: boolean): void {
  try {
    window.localStorage.setItem(VIDEO_MUTED_KEY, muted ? '1' : '0')
  } catch {
    // 存储不可用时仅本次会话有效
  }
}
