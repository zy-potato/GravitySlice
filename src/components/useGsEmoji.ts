import { useEffect, useState } from 'react'

/**
 * 首包里的表情短码（附近页、右栏的信号一句话）：首包预算只剩几百字节，解析器与渲染不进首包。
 * 文本里出现 `[gs:` 才去拿 gsEmojiText 分块（全站共用一次），返回已加载的模块；拿到前为 undefined，调用方按原文显示：
 *   const gs = useGsEmoji(text)
 *   gs ? gs.GsEmojiText({ text }) : text        // 渲染（纯函数，可直接调用）
 *   gs ? gs.gsEmojiToPlain(text) : text         // 读屏标签等纯文本出口
 * 其余页面本来就是懒加载分块，直接用 GsEmojiText / gsEmojiToPlain。
 */
type Mod = typeof import('@/components/gsEmojiText')
let mod: Mod | undefined
let pending: Promise<unknown> | undefined

/** text 可拼接多条：含短码时触发加载 */
export function useGsEmoji(text: string): Mod | undefined {
  const need = !mod && text.includes('[gs:')
  const [, setLoaded] = useState(false)
  useEffect(() => {
    if (!need) return
    pending ??= import('@/components/gsEmojiText').then(
      (m) => (mod = m),
      () => (pending = undefined),
    )
    void pending.then(() => setLoaded(Boolean(mod)))
  }, [need])
  return mod
}
