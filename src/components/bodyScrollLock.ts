/**
 * 引用计数式底层页面滚动锁（FormModal 与 CommentInputOverlay 共用）：
 * 多个模态层叠加开关时避免先关闭的一层提前恢复 body overflow，同时防止 iOS / WebKit 点击 Portal 按钮时触发页面滚动并吞掉 click。
 */
let lockCount = 0
let savedOverflow = ''

export function lockBodyScroll(): () => void {
  if (typeof document === 'undefined') return () => undefined
  if (lockCount === 0) {
    savedOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  lockCount += 1
  let released = false
  return () => {
    if (released) return
    released = true
    lockCount = Math.max(0, lockCount - 1)
    if (lockCount === 0) {
      document.body.style.overflow = savedOverflow
    }
  }
}
