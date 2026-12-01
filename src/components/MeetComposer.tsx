import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import type { ChatMessageAttachmentInput } from '@/data'
import { Button } from '@/components/Button'
import { ChatMediaActions } from '@/components/ChatMediaActions'
import { InlineButton } from '@/components/InlineButton'
import { MEET_MESSAGE_MAX, MEET_PHRASES, messageLength } from '@/components/meet-phrases'
import { useGsEmojiPicker } from '@/components/useGsEmojiPicker'

export interface MeetComposerProps {
  visitorId?: string
  /** 发送中：短语与发送按钮都挡住（aria-disabled，焦点不掉） */
  sending: boolean
  /** 发一条；返回是否成功（失败的轻提示由调用方负责）。成功才清空输入框 */
  onSend: (text: string, attachment?: ChatMessageAttachmentInput) => Promise<boolean>
  /** 输入区上方的一行说明，如「信号已结束，16:20 后这里只能查看」 */
  note?: string | null
}

/**
 * 接头房间底部的输入区（DATA §15.3）：5 条快捷短语（点一下直接发）+ 40 字符输入框（按码点计，显示剩余字符数）+「发送」。
 * 手机上贴底并留安全区与站点标识预留（DESIGN §4），由页面用 sticky 定位。
 */
export function MeetComposer({ visitorId, sending, onSend, note }: MeetComposerProps) {
  const [draft, setDraft] = useState('')
  const inputId = useId()
  const countId = useId()
  const length = messageLength(draft)
  const left = MEET_MESSAGE_MAX - length
  const blocked = sending || length === 0 || left < 0
  const inputRef = useRef<HTMLInputElement>(null)
  async function sendAttachment(attachment: ChatMessageAttachmentInput): Promise<boolean> {
    if (sending) return false
    return onSend('', attachment)
  }

  const emoji = useGsEmojiPicker({
    targetRef: inputRef,
    value: draft,
    onChange: setDraft,
    fits: (next) => messageLength(next) <= MEET_MESSAGE_MAX,
    limitText: `最多 ${MEET_MESSAGE_MAX} 字符`,
    disabled: sending,
    onPickSticker: (stickerId) => {
      void sendAttachment({ type: 'sticker', stickerId })
    },
  })

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (blocked) return
    if (await onSend(draft)) setDraft('')
  }

  // 输入法选字时按回车是确认候选词，不是发送（Safari 在 compositionend 之后还会补一个 keyCode 229 的 keydown）
  function guardComposition(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault()
  }

  return (
    <div className="flex flex-col gap-3">
      {note ? <p className="text-xs text-text-secondary text-pretty tnum">{note}</p> : null}
      {/* 手机一行横向滚动（不折行，省高度）；≥768 换行 */}
      <ul
        aria-label="快捷短语"
        className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1.5 [-ms-overflow-style:none] [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {MEET_PHRASES.map((phrase) => (
          <li key={phrase}>
            <InlineButton
              busy={sending}
              data-testid="meet-phrase"
              className="font-normal"
              onClick={() => {
                if (!sending) void onSend(phrase)
              }}
            >
              {phrase}
            </InlineButton>
          </li>
        ))}
      </ul>
      {emoji.panel}
      <form onSubmit={(event) => void submit(event)} className="flex items-center gap-2">
        <div className="flex shrink-0 items-center">
          {emoji.button}
          {visitorId ? (
            <ChatMediaActions
              visitorId={visitorId}
              disabled={sending}
              onSendAttachment={sendAttachment}
              onError={(msg) => toast.error(msg, { id: 'meet-send' })}
            />
          ) : null}
        </div>
        <div className="relative min-w-0 flex-1">
          <input
            ref={inputRef}
            id={inputId}
            name="meet-message"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={guardComposition}
            aria-label="消息"
            aria-describedby={countId}
            aria-invalid={left < 0 || undefined}
            placeholder={`说点什么，${MEET_MESSAGE_MAX} 字符以内`}
            enterKeyHint="send"
            autoComplete="off"
            data-testid="meet-input"
            className={cx(
              'focus-ring h-11 w-full rounded-card bg-subtle pl-3 text-base outline-none placeholder:text-text-secondary',
              'transition-[box-shadow] duration-micro',
              length > 0 ? 'pr-12' : 'pr-3',
              left < 0 && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
            )}
          />
          {/* 剩余字符数（按码点计，含表情短码）：写了才显示；剩 10 字符以内转主文字色，超出为负数、转危险色 */}
          <span
            id={countId}
            className={cx(
              'pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs tnum',
              length === 0 && 'sr-only',
              left < 0 ? 'text-danger' : left <= 10 ? 'text-text' : 'text-text-secondary',
            )}
          >
            {/* 看得见的只是一个数（输入框里放不下整句），读屏念整句 */}
            <span aria-hidden>{length === 0 ? '' : left}</span>
            <span className="sr-only">
              {length === 0
                ? `最多 ${MEET_MESSAGE_MAX} 字符（含表情短码）`
                : left < 0
                  ? `超出 ${-left} 字符`
                  : `还能输入 ${left} 字符`}
            </span>
          </span>
        </div>
        <Button
          type="submit"
          // 还不能发（空着、超字数）时是中性次级按钮，写了字才亮成强调色；发送中保持强调色、置灰
          variant={blocked && !sending ? 'secondary' : 'primary'}
          aria-disabled={blocked || undefined}
          aria-busy={sending || undefined}
          data-testid="meet-send"
          // 点按钮不抢走输入框的焦点：手机上键盘不收起，可以接着打字
          onMouseDown={(event) => event.preventDefault()}
          className={cx(
            'px-5 aria-disabled:cursor-default aria-disabled:active:scale-100',
            sending ? 'opacity-40' : blocked && 'text-text-secondary',
          )}
        >
          发送
        </Button>
      </form>
    </div>
  )
}
