/**
 * 同时只播一个（DATA §24.2）：模块级协调器。任一播放器开始播放时登记自己，上一个登记的被要求让出（它自己暂停，
 * 并记下「是被让出的」，不算用户手动暂停）。播放器暂停或卸载时注销。
 */
interface Holder {
  media: HTMLMediaElement
  yieldTo: () => void
}

let current: Holder | null = null

export function claimPlayback(media: HTMLMediaElement, yieldTo: () => void): void {
  if (current && current.media !== media) {
    const previous = current
    current = null
    previous.yieldTo()
  }
  current = { media, yieldTo }
}

export function releasePlayback(media: HTMLMediaElement): void {
  if (current?.media === media) current = null
}
