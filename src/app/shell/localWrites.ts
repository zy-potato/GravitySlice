/**
 * 「本机刚写过一次」的信号（DATA §34.6）：同感、收藏、评论、关注、发帖、发信号、拉黑等写操作成功后，
 * 各处原本就会调一次 localPosts / identity 里的 persist*，在那里顺手 emit 一次。
 * 外壳的未读数订阅它：立即刷新红点、去抖落盘通知，local 模式下再短时加快几次（演示互动会在几秒后落地）。
 * 只是一个通知，不带数据；没有订阅者时什么都不做。
 */
const listeners = new Set<() => void>()
let scheduled = false

export function emitLocalWrite(): void {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    for (const listener of [...listeners]) listener()
  })
}

export function onLocalWrite(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
