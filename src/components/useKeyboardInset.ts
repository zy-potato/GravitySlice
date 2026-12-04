import { useEffect } from 'react'

/**
 * 手机软键盘适配（V1.3-6a T1）：全站底部抽屉（经 SheetRoot）与贴底输入条（帖子详情、私信、接头房间）共用。
 *
 * 为什么不用 vaul 自带的 repositionInputs（iOS Safari 真机：抽屉被顶到状态栏下、底栏与键盘之间空出一大段）：
 * 1. vaul 只把抽屉 `bottom` 设成 `innerHeight − visualViewport.height`（键盘高），完全不看 `visualViewport.offsetTop`。
 *    iOS 聚焦输入框时仍会把可视视口往下平移（vaul 的 translateY(-2000px) 小把戏拦不住程序聚焦与新系统），
 *    平移量又约等于键盘高——抽屉被抬了两次：顶部越出可视区顶边（落到状态栏下），底边离键盘再空出一个 offsetTop。
 * 2. 它只听 visualViewport 的 `resize`，不听 `scroll`：键盘弹完之后 iOS 再平移，不会被纠正。
 * 3. 键盘收起时把高度写死成首次量到的像素值，之后内容变高也撑不开。
 * 4. 原来抽屉里两处 revealAboveKeyboard 用 scrollIntoView：它会连带滚动视口，在 iOS 上又触发一次可视视口平移。
 *    所以抽屉内不用 scrollIntoView（只调抽屉滚动区的 scrollTop）；页面级定位（如帖子详情回复定位）本来就要滚页面，
 *    仍可用 scrollIntoView，由 .kb-dock 贴键盘兜底。
 *
 * 做法：抽屉一律关掉 repositionInputs，由这里统一测量。键盘弹起（文字输入框聚焦，且可视视口比布局视口矮过阈值）时，
 * 在 <html> 上挂 `data-keyboard` 与两个变量，样式在 index.css：
 * - `--kb-overlap` = 布局视口底边到可视视口底边的距离（已扣掉 offsetTop），抽屉 / 输入条的 `bottom` 取它，正好贴住键盘上沿；
 * - `--vv-height` = 可视视口高，抽屉 `max-height` 据此封顶，顶部把手与标题不进状态栏。
 * 底部安全区留白（home 条）键盘弹起时没有意义，样式里让它藏到键盘后面，底栏只留自身 12px 垫距（口径见 index.css --kb-sheet-inset）。
 * 然后把聚焦的字段（连同它上方的标签）滚进抽屉自己的滚动区，只调那个容器的 scrollTop，不碰视口。
 */

/** 可视视口比布局视口矮过这么多才算键盘弹起：地址栏伸缩约 50–80，iPad 外接键盘的快捷栏约 55，软键盘 ≥ 200 */
const KEYBOARD_MIN_PX = 120
/** 聚焦字段离滚动区上下边至少留这么多 */
const REVEAL_MARGIN_PX = 16
/**
 * 抽屉 bottom / max-height 随键盘过渡的时长（index.css `--kb-settle`，V1.3-6b design-v1.3-6a L-1）；
 * 过渡走完再对齐一次聚焦字段（第一次对齐时抽屉还在半路，滚动区高度不是最终值）
 */
const SETTLE_MS = 220
/**
 * 最后一处使用者撤下后，再留这么久才拆监听、清变量（V1.3-6b L-1）：抽屉在键盘未收时关闭，
 * 若立刻清掉 --kb-overlap，抽屉会先掉到键盘后面再滑出。留住变量，退场动画（220ms）就从键盘上沿滑进键盘；
 * 期间焦点一离开输入框（键盘开始收），监听照常清变量，bottom 有过渡跟着键盘下去。
 */
const TEARDOWN_DELAY_MS = 240

let users = 0
let uninstall: (() => void) | null = null
let teardownTimer: ReturnType<typeof setTimeout> | null = null

/** active 为真期间启用（抽屉打开、或带贴底输入条的页面挂着时）；多处同时启用只装一套监听 */
export function useKeyboardInset(active: boolean): void {
  useEffect(() => {
    if (!active) return
    users += 1
    if (teardownTimer) {
      clearTimeout(teardownTimer)
      teardownTimer = null
    }
    if (!uninstall) uninstall = install()
    return () => {
      users -= 1
      if (users > 0) return
      teardownTimer = setTimeout(() => {
        teardownTimer = null
        if (users > 0) return
        uninstall?.()
        uninstall = null
      }, TEARDOWN_DELAY_MS)
    }
  }, [active])
}

/**
 * 页面级（非抽屉）把目标滚进可见区：先滚一次（电脑与平板没有软键盘，不用等），
 * 键盘弹起、可视视口变完后再滚一次。帖子详情「回复某条评论」用。
 */
export function afterKeyboardSettles(run: () => void): void {
  run()
  const vv = window.visualViewport
  if (!vv) return
  vv.addEventListener('resize', run, { once: true })
  window.setTimeout(() => vv.removeEventListener('resize', run), 800)
}

function isTextEntry(el: Element | null): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly
  if (el instanceof HTMLInputElement) {
    return !el.readOnly && !/^(checkbox|radio|range|color|file|image|button|submit|reset|hidden)$/.test(el.type)
  }
  return el instanceof HTMLElement && el.isContentEditable
}

function install(): () => void {
  const vv = window.visualViewport
  if (!vv) return () => {}
  const root = document.documentElement
  let frame = 0
  let open = false
  let lastFocus: Element | null = null
  let lastHeight = 0
  // 对齐聚焦字段的两次排程（下一帧 + 过渡走完）；换字段、拆监听时一并取消（code-v1.3-6a L-3）
  let revealFrame = 0
  let revealTimer: ReturnType<typeof setTimeout> | null = null
  const cancelReveal = () => {
    if (revealFrame) cancelAnimationFrame(revealFrame)
    if (revealTimer) clearTimeout(revealTimer)
    revealFrame = 0
    revealTimer = null
  }

  const clear = () => {
    root.removeAttribute('data-keyboard')
    root.style.removeProperty('--kb-overlap')
    root.style.removeProperty('--vv-height')
  }

  const update = () => {
    frame = 0
    const active = document.activeElement
    const focused = isTextEntry(active) ? active : null
    // 双指放大时可视视口同样变矮，那不是键盘
    if (!focused || vv.scale >= 1.05 || window.innerHeight - vv.height <= KEYBOARD_MIN_PX) {
      cancelReveal()
      if (open) clear()
      open = false
      lastFocus = null
      return
    }
    const overlap = Math.max(0, window.innerHeight - vv.offsetTop - vv.height)
    root.style.setProperty('--kb-overlap', `${Math.round(overlap)}px`)
    root.style.setProperty('--vv-height', `${Math.round(vv.height)}px`)
    if (!open) root.setAttribute('data-keyboard', '')
    // 刚弹起、换了字段、或键盘换了高度（切表情键盘）才重新对齐；只是平移不动，免得和用户手动滚动打架
    const needReveal = !open || focused !== lastFocus || Math.abs(vv.height - lastHeight) > 1
    open = true
    lastFocus = focused
    lastHeight = vv.height
    if (needReveal) {
      cancelReveal()
      revealFrame = requestAnimationFrame(() => {
        revealFrame = 0
        revealInSheet(focused)
      })
      revealTimer = setTimeout(() => {
        revealTimer = null
        revealInSheet(focused)
      }, SETTLE_MS)
    }
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update)
  }

  vv.addEventListener('resize', schedule)
  vv.addEventListener('scroll', schedule)
  document.addEventListener('focusin', schedule)
  document.addEventListener('focusout', schedule)
  schedule()

  return () => {
    vv.removeEventListener('resize', schedule)
    vv.removeEventListener('scroll', schedule)
    document.removeEventListener('focusin', schedule)
    document.removeEventListener('focusout', schedule)
    if (frame) cancelAnimationFrame(frame)
    cancelReveal()
    clear()
  }
}

/**
 * 把抽屉里聚焦的字段滚进它所在的滚动区（只改该容器 scrollTop）；字段在抽屉外或没有可滚容器时不动。
 * 横屏键盘下整只抽屉自己滚（index.css「横屏键盘」），所以抽屉本身也算候选容器。
 */
function revealInSheet(el: HTMLElement): void {
  if (!el.isConnected || document.activeElement !== el) return
  const sheet = el.closest('[data-vaul-drawer]')
  if (!sheet) return
  let box: HTMLElement | null = el.parentElement
  while (box) {
    const oy = getComputedStyle(box).overflowY
    if ((oy === 'auto' || oy === 'scroll') && box.scrollHeight > box.clientHeight) break
    box = box === sheet ? null : box.parentElement
  }
  if (!box) return
  const rect = el.getBoundingClientRect()
  let top = rect.top
  // 连同紧挨在上方的标签一起露出来（「个人简介」这类标题不该被裁掉）
  const label = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.labels?.[0] : undefined
  if (label && box.contains(label)) {
    const lr = label.getBoundingClientRect()
    if (lr.bottom <= rect.top + 1 && rect.top - lr.top < 72) top = lr.top
  }
  const area = box.getBoundingClientRect()
  if (top < area.top + REVEAL_MARGIN_PX) {
    box.scrollTop -= area.top + REVEAL_MARGIN_PX - top
  } else if (rect.bottom > area.bottom - REVEAL_MARGIN_PX) {
    // 字段比可见区还高（多行简介）时先保证它的顶部可见
    box.scrollTop += Math.min(rect.bottom - area.bottom + REVEAL_MARGIN_PX, top - area.top - REVEAL_MARGIN_PX)
  }
}
