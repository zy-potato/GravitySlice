import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { Check, ChevronLeft, ChevronRight, Images, MapPin, Minus, Plus } from 'lucide-react'
import { useReduceMotion } from '@/components/motionPreference'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import { TTL_MINUTES, type PlaceHit, type PostSignalSuggestion, type SliceKey, type TtlMinutes } from '@/data'
import { containsSensitive } from '@/lib/sensitive'
import { Button } from '@/components/Button'
import { EMIT_PHRASES, EMIT_PLACE_EXAMPLES, EMIT_PLACE_PHRASES } from '@/components/emit-phrases'
import { hitToEmitPlace, placeToEmitPlace, type EmitPlace } from '@/components/emit-place'
import { PlacePickerBody } from '@/components/PlacePickerDrawer'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES, sliceMeta } from '@/components/slices'
import { useReturnFocus } from '@/components/useReturnFocus'

export interface EmitDraft {
  slice: SliceKey
  note: string
  placeLabel: string
  need: number
  ttlMinutes: TtlMinutes
  place: EmitPlace
  /** 「转成信号」时引用的帖子（DATA §27.5）；普通发起为 null */
  sourcePostId: string | null
}

/**
 * 「转成信号」的预填（DATA §27.5，由外壳按帖子算好）：有切片且没被上限挡住时直接到第 ③ 步，否则停在第 ① 步、选了切片跳到第 ③ 步。
 * note 为 '' 时用所选切片的第一条快捷短语；抽屉头部写「来自帖子「…」」。
 */
export interface EmitPrefill {
  /** 帖子 id：发出时作为 sourcePostId；也用来认「是不是同一篇的草稿」 */
  key: string
  /** 帖子的短名（标题或首行）；空串时写「来自一篇帖子」 */
  sourceLabel: string
  slice: SliceKey | null
  note: string
  placeLabel: string
  place: EmitPlace
}

/** 出错时回到哪一步、聚焦哪个字段；place = 发出位置；form = 无法归到具体字段，显示在第 ③ 步底部 */
export type EmitField = 'slice' | 'note' | 'placeLabel' | 'place' | 'need' | 'ttl' | 'form'
export interface EmitFailure {
  field: EmitField
  reason: string
}

export interface EmitDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 第 ① 步缺省选中的切片（附近页当前切片） */
  defaultSlice: SliceKey
  /** 缺省发出位置（附近页当前原点） */
  defaultPlace: EmitPlace
  /** 「转成信号」的预填；普通发起不传 */
  prefill?: EmitPrefill | null
  /** 我已有进行中信号的切片 */
  activeSlices: readonly SliceKey[]
  maxActive: number
  recentPlaceIds: readonly string[]
  /** 「用我现在的位置」：成功返回已吸附的位置，失败返回可展示的原因 */
  onLocate: () => Promise<EmitPlace | { error: string }>
  /** 发出：成功返回 null（由调用方关抽屉、提示），失败返回要回到的字段与原因 */
  onSubmit: (draft: EmitDraft) => Promise<EmitFailure | null>
  /** 第 ① 步「结束「xx」那条」：结束该切片上我进行中的信号，返回是否成功（成功后直接进第 ② 步） */
  onEndSlice?: (slice: SliceKey) => Promise<boolean>
  /** 达到上限时「去「我的」看看」 */
  onManageSignals?: () => void
  /** 关闭时把焦点交给谁；返回 null 则还给打开前的元素（发出成功后调用方把焦点交给置顶卡片） */
  closeFocusTarget?: () => HTMLElement | null
  /** 本机演示中（站点连不上已退回本机）：第 ③ 步说明发出的信号别人看不到 */
  localOnly?: boolean
  /** 「从哪里发出」里的搜索更多地点（仅 api 模式传入） */
  searchMore?: (query: string) => Promise<PlaceHit[]>
  /** V1.3-2：大模型辅助帖子转信号（仅 api 模式且从帖子转信号时传入） */
  onSuggestAi?: () => Promise<PostSignalSuggestion>
}

const NOTE_MAX = 40 // DATA §5
const PLACE_LABEL_MAX = 30
const NEED_MIN = 1
const NEED_MAX = 9
const STEP_TITLES = ['想约什么', '说一句，约在哪', '多久，还缺几个人'] as const
const TTL_LABEL: Record<TtlMinutes, string> = { 15: '15 分钟', 30: '30 分钟', 60: '1 小时', 120: '2 小时' }

type Step = 0 | 1 | 2
type Errors = Partial<Record<EmitField, string>>
type FocusTarget = 'title' | 'slice-hint' | 'note' | 'placeLabel' | 'place' | 'need' | 'ttl' | 'form'

const STEP_OF: Record<EmitField, Step> = { slice: 0, note: 1, placeLabel: 1, place: 1, need: 2, ttl: 2, form: 2 }

/** 按码位计数，与数据层 [...text].length 口径一致（一个汉字或 emoji 都计 1 字） */
function textLength(text: string) {
  return [...text].length
}

/** 与数据层同一套规则和文案（DATA §5），点「下一步」就能看到，不必等到发出 */
function checkField(label: string, value: string, max: number): string | null {
  if (textLength(value) > max) return `${label}不能超过 ${max} 字`
  const hit = containsSensitive(value)
  return hit ? `${label}包含敏感词「${hit}」，请修改后重试` : null
}

const inputBase =
  'focus-ring w-full rounded-card bg-subtle px-3 text-base placeholder:text-text-secondary outline-none transition-[box-shadow] duration-micro'
// 出错时焦点环也换成危险色，免得橙环 + 红框两道线（design A-1）
const inputInvalid = 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!'

/**
 * 手机键盘弹起后，vaul 只把抽屉整体收高，不管内部滚动区；聚焦的输入框可能落在底栏下面。
 * 等可视视口变化（键盘弹起）后把它滚进可见区；没有 visualViewport 的浏览器直接滚一次。
 */
function revealAboveKeyboard(event: FocusEvent<HTMLElement>) {
  const el = event.currentTarget
  const reveal = () => el.scrollIntoView({ block: 'center' })
  const vv = window.visualViewport
  if (!vv) {
    reveal()
    return
  }
  vv.addEventListener('resize', reveal, { once: true })
  setTimeout(() => vv.removeEventListener('resize', reveal), 800)
}

/**
 * 发起抽屉（DATA §11.3、PRODUCT §5「发起」）：三步，发起到上墙不超过 3 步。
 * ① 选切片（缺省附近页当前切片，点一下即进入下一步；已有进行中信号的切片标「进行中」）
 * ② 一句话（0–40 字，可点常用短语）+ 模糊地标（1–30 字）+ 发出位置（缺省附近页原点，可换成当前定位或任一内置地点）
 * ③ 有效期 15/30/60/120 + 还缺几人 1–9 → 发出
 * 只管表单与提示；数据调用、关抽屉后的跳转由调用方（onSubmit）负责。数据层拒绝时回到对应步骤，内联提示并聚焦字段。
 */
export function EmitDrawer({
  open,
  onOpenChange,
  defaultSlice,
  defaultPlace,
  prefill = null,
  activeSlices,
  maxActive,
  recentPlaceIds,
  onLocate,
  onSubmit,
  onEndSlice,
  onManageSignals,
  closeFocusTarget,
  localOnly = false,
  searchMore,
  onSuggestAi,
}: EmitDrawerProps) {
  const returnFocus = useReturnFocus(open)
  const reduceMotion = useReduceMotion()
  const ids = {
    note: useId(),
    noteHint: useId(),
    place: useId(),
    placeHint: useId(),
    placeError: useId(),
    sliceHint: useId(),
    formError: useId(),
    stepMeta: useId(),
  }

  const [step, setStep] = useState<Step>(0)
  const [view, setView] = useState<'form' | 'place'>('form')
  const [slice, setSlice] = useState<SliceKey>(defaultSlice)
  const [note, setNote] = useState('')
  const [placeLabel, setPlaceLabel] = useState('')
  const [need, setNeed] = useState(1)
  const [ttl, setTtl] = useState<TtlMinutes>(30)
  const [place, setPlace] = useState<EmitPlace>(defaultPlace)
  const [errors, setErrors] = useState<Errors>({})
  const [submitting, setSubmitting] = useState(false)
  const [ending, setEnding] = useState(false)
  const [suggestingAi, setSuggestingAi] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [locating, setLocating] = useState(false)
  const [locateError, setLocateError] = useState<string | null>(null)
  /**
   * 这份表单来自哪篇帖子（「转成信号」）；null = 普通发起。autoNote：自动填上的快捷短语（帖子没给一句话时），
   * 换切片时它还没被改过就跟着换成新切片的短语
   */
  const [source, setSource] = useState<{ key: string; label: string; autoNote: string | null } | null>(null)

  // 打开时：上次是发出成功关的、或者还没写任何东西，就换一张新表单（切片与发出位置取调用方此刻的缺省值）；
  // 写了一半被下滑 / 点遮罩 / Esc 关掉的，原样留着，回到原来的步骤（design B-3）。渲染期调整，不用 effect
  // 「转成信号」的表单只在再从同一篇帖子打开时原样回来；换一篇、或点普通「发起」，都换成对应的新表单
  const [submitted, setSubmitted] = useState(false)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    const sameOrigin = (source?.key ?? null) === (prefill?.key ?? null)
    const dirty = source !== null || note.trim() !== '' || placeLabel.trim() !== ''
    if (open && sameOrigin && dirty && !submitted) {
      setView('form')
      setErrors({})
      setSubmitting(false)
    } else if (open) {
      setSubmitted(false)
      setView('form')
      setNeed(1)
      setTtl(30)
      setErrors({})
      setSubmitting(false)
      setLocateError(null)
      if (prefill) {
        const start = prefill.slice
        const blocked = start === null || activeSlices.includes(start) || activeSlices.length >= maxActive
        const autoNote = prefill.note === '' && start ? (EMIT_PHRASES[start][0] ?? '') : null
        setSource({ key: prefill.key, label: prefill.sourceLabel, autoNote })
        setStep(blocked ? 0 : 2)
        setSlice(start ?? defaultSlice)
        setNote(prefill.note || (autoNote ?? ''))
        setPlaceLabel(prefill.placeLabel)
        setPlace(prefill.place)
      } else {
        setSource(null)
        setStep(0)
        setSlice(defaultSlice)
        setNote('')
        setPlaceLabel('')
        setPlace(defaultPlace)
      }
    }
  }

  // 换步、出错跳回时把焦点交给对应元素（读屏会念出新标题或错误）。只在用户操作后设置，打开时由 vaul 聚焦第一项
  const titleRef = useRef<HTMLHeadingElement>(null)
  const sliceHintRef = useRef<HTMLDivElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const placeRef = useRef<HTMLInputElement>(null)
  const placeButtonRef = useRef<HTMLButtonElement>(null)
  const needRef = useRef<HTMLDivElement>(null)
  const ttlRef = useRef<HTMLDivElement>(null)
  const formErrorRef = useRef<HTMLParagraphElement>(null)
  const pendingFocus = useRef<FocusTarget | null>(null)
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    const el = {
      title: titleRef,
      'slice-hint': sliceHintRef,
      note: noteRef,
      placeLabel: placeRef,
      place: placeButtonRef,
      need: needRef,
      ttl: ttlRef,
      form: formErrorRef,
    }[target].current
    el?.focus({ preventScroll: false })
  })

  const sliceName = sliceMeta(slice).name
  const sliceActive = activeSlices.includes(slice)
  const atLimit = activeSlices.length >= maxActive
  const sliceBlock =
    errors.slice ??
    (sliceActive
      ? `你已有一条进行中的「${sliceName}」信号，结束它后再发`
      : atLimit
        ? `最多同时进行 ${maxActive} 条信号，先结束一条再发`
        : null)

  function goTo(next: Step, focus: FocusTarget = 'title') {
    setStep(next)
    setView('form')
    pendingFocus.current = focus
  }

  /**
   * 选好切片之后：普通发起去第 ② 步；「转成信号」一句话与地标都已预填，直接去第 ③ 步（DATA §27.5）。
   * 帖子没给一句话时，自动填的快捷短语还没被改过就换成这个切片的
   */
  function afterSlice(key: SliceKey) {
    if (!source) {
      goTo(1)
      return
    }
    const trimmed = note.trim()
    if (trimmed === '' || (source.autoNote !== null && trimmed === source.autoNote)) {
      const phrase = EMIT_PHRASES[key][0] ?? ''
      setNote(phrase)
      setSource({ ...source, autoNote: phrase })
    }
    goTo(2)
  }

  function chooseSlice(key: SliceKey) {
    setSlice(key)
    setErrors((prev) => ({ ...prev, slice: undefined }))
    // 点一下即进入下一步；被上限挡住时留在本步，提示就在列表下方
    const blocked = activeSlices.includes(key) || activeSlices.length >= maxActive
    if (!blocked) afterSlice(key)
  }

  function nextFromSlice() {
    if (sliceBlock) {
      pendingFocus.current = 'slice-hint'
      // 同一提示再次出现也要让读屏念一遍：焦点移过去即可
      setErrors((prev) => ({ ...prev }))
      return
    }
    afterSlice(slice)
  }

  function nextFromText() {
    const trimmedPlace = placeLabel.trim()
    const next: Errors = {
      note: checkField('一句话', note.trim(), NOTE_MAX) ?? undefined,
      placeLabel: trimmedPlace
        ? (checkField('地标', trimmedPlace, PLACE_LABEL_MAX) ?? undefined)
        : '请填写一个模糊地标',
    }
    setErrors((prev) => ({ ...prev, ...next }))
    if (next.note) pendingFocus.current = 'note'
    else if (next.placeLabel) pendingFocus.current = 'placeLabel'
    else goTo(2)
  }

  async function endActiveSlice() {
    if (!onEndSlice || ending) return
    setEnding(true)
    try {
      // 点这个按钮的意思就是「结束旧的，发新的」：成功后不再确认，直接进第 ② 步（design D-2）
      if (await onEndSlice(slice)) {
        setErrors((prev) => ({ ...prev, slice: undefined }))
        afterSlice(slice)
      }
    } finally {
      setEnding(false)
    }
  }

  async function submit() {
    if (submitting) return
    setSubmitting(true)
    setErrors((prev) => ({ ...prev, form: undefined, need: undefined, ttl: undefined }))
    const failure = await onSubmit({
      slice,
      note: note.trim(),
      placeLabel: placeLabel.trim(),
      need,
      ttlMinutes: ttl,
      place,
      sourcePostId: source?.key ?? null,
    })
    setSubmitting(false)
    if (!failure) {
      setSubmitted(true)
      return
    }
    setErrors((prev) => ({ ...prev, [failure.field]: failure.reason }))
    const target: FocusTarget = failure.field === 'slice' ? 'slice-hint' : failure.field
    const back = STEP_OF[failure.field]
    if (back !== step) goTo(back, target)
    else pendingFocus.current = target
  }

  async function locateHere() {
    if (locating) return
    setLocating(true)
    setLocateError(null)
    const result = await onLocate()
    setLocating(false)
    if ('error' in result) {
      setLocateError(result.error)
      return
    }
    setPlace(result)
    setErrors((prev) => ({ ...prev, place: undefined }))
    setView('form')
    pendingFocus.current = 'title'
  }

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onOpenAutoFocus={(event) => {
            // 第 ① 步把焦点给当前选中的切片（vaul 缺省给第一行）；留着草稿回到 ②③ 步时给标题
            const root = event.currentTarget as HTMLElement
            const target =
              step === 0 ? root.querySelector<HTMLElement>('[data-selected]') : titleRef.current
            if (target) {
              event.preventDefault()
              target.focus({ preventScroll: true })
            }
          }}
          onCloseAutoFocus={(event) => {
            const target = closeFocusTarget?.()
            if (target) {
              event.preventDefault()
              target.focus({ preventScroll: true })
            } else {
              returnFocus(event)
            }
          }}
          // 进出场动画由 vaul 提供，时长在 index.css 按 DESIGN §6 改写；实底、对齐中栏见 sheet.ts。
          // 三步与选位置视图统一固定高度（与选位置抽屉一致），内容区滚动，换步时外框不跳（design C-1）
          className={cx(SHEET_POSITION, SHEET_SURFACE, 'h-[85dvh] md:h-[min(85dvh,720px)]')}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />

          {view === 'place' ? (
            <>
              <header className="flex shrink-0 items-start gap-1 px-2 pt-2 pb-3">
                <button
                  type="button"
                  onClick={() => goTo(1)}
                  aria-label="返回，不换位置"
                  className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[transform] duration-press ease-soft active:scale-[0.97]"
                >
                  <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
                </button>
                <div className="min-w-0 pt-2.5 pr-2">
                  <Drawer.Title ref={titleRef} tabIndex={-1} className="text-base font-semibold outline-none">
                    从哪里发出
                  </Drawer.Title>
                  <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
                    这个位置附近的人会看到你的信号。位置会先模糊到约 200 米，别人只看到距离和你填的地标。
                  </Drawer.Description>
                  {locateError ? (
                    <p role="alert" className="mt-2 text-xs text-danger">
                      {locateError}
                    </p>
                  ) : null}
                </div>
              </header>
              <PlacePickerBody
                currentPlaceId={place.placeId}
                currentCityId={place.cityId}
                recentPlaceIds={recentPlaceIds}
                locating={locating}
                locateSelected={!locating && place.placeId === null && !place.searched}
                currentSearchedLabel={place.searched ? place.label : undefined}
                onPick={(picked) => {
                  setPlace(placeToEmitPlace(picked))
                  setErrors((prev) => ({ ...prev, place: undefined }))
                  goTo(1)
                }}
                searchMore={searchMore}
                onPickHit={(hit) => {
                  setPlace(hitToEmitPlace(hit))
                  setErrors((prev) => ({ ...prev, place: undefined }))
                  goTo(1)
                }}
                onLocate={() => void locateHere()}
              />
            </>
          ) : (
            <>
              <header className="shrink-0 px-4 pt-4 pb-3">
                <p id={ids.stepMeta} className="flex items-center gap-2 text-xs text-text-secondary tnum">
                  <span>第 {step + 1} / 3 步</span>
                  {step > 0 ? (
                    <>
                      <span aria-hidden>·</span>
                      <span className="inline-flex items-center gap-1">
                        <SliceIcon slice={slice} size={16} />
                        {sliceName}
                      </span>
                    </>
                  ) : null}
                </p>
                {/* 换步时焦点落在标题上，读屏连带念出「第 n / 3 步 · 切片」 */}
                <Drawer.Title
                  ref={titleRef}
                  tabIndex={-1}
                  aria-describedby={ids.stepMeta}
                  className="mt-1 text-base font-semibold outline-none"
                >
                  {/* 按帖子发起：第 ③ 步第一块是第 ② 步的摘要，标题说「确认」才对得上（design 审查 A-2） */}
                  {source && step === 2 ? '确认一下，就能发出' : STEP_TITLES[step]}
                </Drawer.Title>
                {source ? (
                  // 「转成信号」：看得出这条来自哪篇帖子（DATA §27.5）。只是说明，不可点
                  <p
                    data-testid="emit-source"
                    className="mt-1 flex min-w-0 items-center gap-1 text-xs text-text-secondary"
                  >
                    <Images size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
                    {/* 短名已截到 16 字，整句一个 span：引号与字之间不出现拆开排版的空隙 */}
                    <span className="min-w-0 truncate">
                      {source.label ? `来自帖子「${source.label}」` : '来自一篇帖子'}
                    </span>
                  </p>
                ) : null}
                <Drawer.Description className="sr-only">
                  {source ? '按帖子发起信号，共 3 步' : '发起信号，共 3 步'}
                </Drawer.Description>
              </header>

              {/* 换步淡入（CSS fade-in，不带 motion，DATA §40.4） */}
              <div
                key={step}
                className={cx('min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2', !reduceMotion && 'fade-in')}
              >
                {step === 0 ? (
                  <SliceStep
                    value={slice}
                    activeSlices={activeSlices}
                    onChoose={chooseSlice}
                    hint={
                      sliceBlock ? (
                        <div
                          ref={sliceHintRef}
                          id={ids.sliceHint}
                          tabIndex={-1}
                          role="status"
                          className="mt-3 rounded-card bg-surface px-4 py-3 outline-none"
                        >
                          <p className="text-sm text-pretty">{sliceBlock}</p>
                          <div className="mt-2 flex flex-wrap justify-end gap-2">
                            {sliceActive && onEndSlice ? (
                              <Button variant="secondary" disabled={ending} onClick={() => void endActiveSlice()}>
                                {ending ? '正在结束…' : `结束「${sliceName}」那条`}
                              </Button>
                            ) : null}
                            {!sliceActive && onManageSignals ? (
                              <Button variant="secondary" onClick={onManageSignals}>
                                去「我的」看看
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      ) : null
                    }
                  />
                ) : null}

                {step === 1 ? (
                  <div className="flex flex-col gap-6">
                    <div>
                      <div className="mb-2 flex items-baseline justify-between px-1">
                        <label htmlFor={ids.note} className="text-xs text-text-secondary">
                          说一句（选填）
                        </label>
                        <Counter value={note} max={NOTE_MAX} />
                      </div>
                      <textarea
                        ref={noteRef}
                        id={ids.note}
                        value={note}
                        onChange={(event) => {
                          setNote(event.target.value)
                          if (errors.note) setErrors((prev) => ({ ...prev, note: undefined }))
                        }}
                        onFocus={revealAboveKeyboard}
                        rows={2}
                        placeholder="想约什么，说一句就好"
                        aria-invalid={errors.note ? true : undefined}
                        aria-describedby={errors.note ? ids.noteHint : undefined}
                        className={cx(inputBase, 'resize-none py-3', errors.note && inputInvalid)}
                      />
                      <FieldError id={ids.noteHint} message={errors.note} />
                      <PhraseChips
                        label="常用短语"
                        phrases={EMIT_PHRASES[slice]}
                        value={note.trim()}
                        onPick={(phrase) => {
                          setNote(phrase)
                          setErrors((prev) => ({ ...prev, note: undefined }))
                        }}
                      />
                    </div>

                    <div>
                      <div className="mb-2 flex items-baseline justify-between px-1">
                        <label htmlFor={ids.place} className="text-xs text-text-secondary">
                          约在哪（大概的地方，不写门牌号）
                        </label>
                        <Counter value={placeLabel} max={PLACE_LABEL_MAX} />
                      </div>
                      <input
                        ref={placeRef}
                        id={ids.place}
                        value={placeLabel}
                        onChange={(event) => {
                          setPlaceLabel(event.target.value)
                          if (errors.placeLabel) setErrors((prev) => ({ ...prev, placeLabel: undefined }))
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                            event.preventDefault()
                            nextFromText()
                          }
                        }}
                        onFocus={revealAboveKeyboard}
                        enterKeyHint="next"
                        autoComplete="off"
                        placeholder={EMIT_PLACE_EXAMPLES[slice]}
                        aria-invalid={errors.placeLabel ? true : undefined}
                        aria-describedby={errors.placeLabel ? ids.placeHint : undefined}
                        className={cx(inputBase, 'h-11', errors.placeLabel && inputInvalid)}
                      />
                      <FieldError id={ids.placeHint} message={errors.placeLabel} />
                      <PhraseChips
                        label="常用地标"
                        phrases={EMIT_PLACE_PHRASES[slice]}
                        value={placeLabel.trim()}
                        onPick={(phrase) => {
                          setPlaceLabel(phrase)
                          setErrors((prev) => ({ ...prev, placeLabel: undefined }))
                        }}
                      />
                    </div>

                    <div>
                      <p className="mb-2 px-1 text-xs text-text-secondary">从哪里发出</p>
                      <button
                        ref={placeButtonRef}
                        type="button"
                        onClick={() => {
                          setLocateError(null)
                          setView('place')
                          pendingFocus.current = 'title'
                        }}
                        aria-label={`发出位置：${place.label}，点按更换`}
                        aria-describedby={errors.place ? ids.placeError : undefined}
                        className={cx(
                          'focus-ring flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-card bg-surface px-4 py-3 text-left transition-[transform] duration-press ease-soft active:scale-[0.99]',
                          errors.place && inputInvalid,
                        )}
                      >
                        <MapPin size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-sm">{place.label}</span>
                        <span className="flex shrink-0 items-center text-xs text-text-secondary">
                          换个地方
                          <ChevronRight size={18} strokeWidth={1.5} aria-hidden />
                        </span>
                      </button>
                      <FieldError id={ids.placeError} message={errors.place} />
                      <p className="mt-2 px-1 text-xs text-text-secondary text-pretty">
                        位置会先模糊到约 200 米，别人只看到距离和你填的地标。
                      </p>
                    </div>
                  </div>
                ) : null}

                {step === 2 ? (
                  <div className="flex flex-col gap-6">
                    {source ? (
                      // 「转成信号」跳过了第 ② 步：把要发出去的一句话和地标摆出来，发之前看得到、改得了
                      <div>
                        <p className="mb-2 px-1 text-xs text-text-secondary">{STEP_TITLES[1]}</p>
                        <div
                          data-testid="emit-summary"
                          className="flex items-center gap-2 rounded-card bg-surface py-3 pr-1 pl-4"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm [overflow-wrap:anywhere]" data-testid="emit-summary-note">
                              {note.trim() || placeLabel.trim()}
                            </p>
                            {note.trim() ? (
                              <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-text-secondary">
                                <MapPin size={14} strokeWidth={1.5} className="shrink-0" aria-hidden />
                                <span className="sr-only">约在</span>
                                <span className="min-w-0 truncate">{placeLabel.trim()}</span>
                              </p>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {onSuggestAi ? (
                              <Button
                                variant="text"
                                data-testid="emit-ai-suggest"
                                disabled={suggestingAi}
                                onClick={async () => {
                                  if (suggestingAi) return
                                  setSuggestingAi(true)
                                  setAiError(null)
                                  try {
                                    const s = await onSuggestAi()
                                    if (!activeSlices.includes(s.slice)) setSlice(s.slice)
                                    setNote(s.note)
                                    setNeed(s.need)
                                    setTtl(s.ttlMinutes)
                                  } catch (err) {
                                    setAiError(err instanceof Error ? err.message : '暂时没能生成建议')
                                  } finally {
                                    setSuggestingAi(false)
                                  }
                                }}
                              >
                                {suggestingAi ? '生成中…' : 'AI 帮写'}
                              </Button>
                            ) : null}
                            <Button
                              variant="text"
                              data-testid="emit-summary-edit"
                              aria-label="修改一句话和地标"
                              onClick={() => goTo(1)}
                            >
                              修改
                            </Button>
                          </div>
                        </div>
                        {aiError ? <p className="mt-1.5 px-1 text-xs text-danger">{aiError}</p> : null}
                      </div>
                    ) : null}
                    <div>
                      <p id="emit-ttl-label" className="mb-2 px-1 text-xs text-text-secondary">
                        多久后自动消失
                      </p>
                      <TtlSwitch ref={ttlRef} value={ttl} onChange={setTtl} labelledBy="emit-ttl-label" />
                    </div>
                    <div>
                      <p id="emit-need-label" className="mb-2 px-1 text-xs text-text-secondary">
                        还缺几个人
                      </p>
                      <NeedStepper ref={needRef} value={need} onChange={setNeed} labelledBy="emit-need-label" />
                    </div>
                    <p className="px-1 text-xs text-text-secondary text-pretty">
                      {/* 地名本身以「附近」结尾时不再叠一个（design 审查 A-5） */}
                      发在「{place.label}」{place.label.endsWith('附近') ? '' : '附近'}。到点自动消失，也可以随时手动结束。
                      {localOnly ? '现在是本机演示，这条信号别人看不到。' : null}
                    </p>
                  </div>
                ) : null}
              </div>

              {step === 2 && (errors.form || errors.need || errors.ttl) ? (
                <p
                  ref={formErrorRef}
                  id={ids.formError}
                  tabIndex={-1}
                  role="alert"
                  className="shrink-0 px-5 pt-2 text-xs text-danger outline-none text-pretty"
                >
                  {errors.form ?? errors.need ?? errors.ttl}
                </p>
              ) : null}

              <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
                {step > 0 ? (
                  <Button variant="text" onClick={() => goTo((step - 1) as Step)}>
                    上一步
                  </Button>
                ) : (
                  <Button variant="text" onClick={() => onOpenChange(false)}>
                    取消
                  </Button>
                )}
                {step === 0 ? (
                  <Button className="px-6" onClick={nextFromSlice}>
                    下一步
                  </Button>
                ) : step === 1 ? (
                  <Button className="px-6" onClick={nextFromText}>
                    下一步
                  </Button>
                ) : (
                  <Button className="px-6" disabled={submitting} onClick={() => void submit()}>
                    {submitting ? '正在发出…' : '发出信号'}
                  </Button>
                )}
              </footer>
            </>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

function SliceStep({
  value,
  activeSlices,
  onChoose,
  hint,
}: {
  value: SliceKey
  activeSlices: readonly SliceKey[]
  onChoose: (slice: SliceKey) => void
  hint: ReactNode
}) {
  return (
    <>
      <ul aria-label="话题" className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {SLICES.map((slice) => {
          const selected = slice.key === value
          const active = activeSlices.includes(slice.key)
          return (
            <li key={slice.key}>
              <button
                type="button"
                aria-current={selected ? 'true' : undefined}
                data-selected={selected || undefined}
                onClick={() => onChoose(slice.key)}
                className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-[transform] duration-press ease-soft active:scale-[0.99]"
              >
                <SliceIcon slice={slice.key} size={20} />
                <span className={cx('flex-1 text-sm', selected && 'font-medium')}>{slice.name}</span>
                {active ? <span className="text-xs text-text-secondary">进行中</span> : null}
                {selected ? <Check size={18} strokeWidth={1.5} className="shrink-0 text-text" aria-hidden /> : null}
              </button>
            </li>
          )
        })}
      </ul>
      {hint}
    </>
  )
}

function Counter({ value, max }: { value: string; max: number }) {
  const length = textLength(value.trim())
  return (
    <span aria-hidden className={cx('text-xs tnum', length > max ? 'text-danger' : 'text-text-secondary')}>
      {length}/{max}
    </span>
  )
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null
  return (
    <p id={id} role="alert" className="mt-2 px-1 text-xs text-danger text-pretty">
      {message}
    </p>
  )
}

/** 常用短语：点一下填进「一句话」。选中态用中性描边胶囊，不占强调色 */
function PhraseChips({
  label,
  phrases,
  value,
  onPick,
}: {
  label: string
  phrases: readonly string[]
  value: string
  onPick: (phrase: string) => void
}) {
  return (
    // 手机一行横向滚动（换行会占掉半屏），-mx-4 让滚动贴到抽屉边缘、首尾留 16px；
    // ≥768 抽屉够宽，改为换行，鼠标用户不用找藏起来的横向滚动（design A-2）
    <div
      role="group"
      aria-label={label}
      className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 py-1 [-ms-overflow-style:none] [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
    >
      {phrases.map((phrase) => {
        const selected = phrase === value
        return (
          <button
            key={phrase}
            type="button"
            aria-pressed={selected}
            onClick={() => onPick(phrase)}
            className={cx(
              'focus-ring h-11 shrink-0 cursor-pointer rounded-full border px-4 text-sm whitespace-nowrap',
              'transition-[transform,background-color,border-color] duration-press ease-soft active:scale-[0.97]',
              selected ? 'border-line-strong bg-surface font-medium text-text' : 'border-transparent bg-subtle text-text',
            )}
          >
            {phrase}
          </button>
        )
      })}
    </div>
  )
}

/** 有效期四段控件：radiogroup + 方向键，外观同半径切换（中性胶囊） */
function TtlSwitch({
  ref,
  value,
  onChange,
  labelledBy,
}: {
  ref: Ref<HTMLDivElement>
  value: TtlMinutes
  onChange: (ttl: TtlMinutes) => void
  labelledBy: string
}) {
  const refs = useRef(new Map<TtlMinutes, HTMLButtonElement>())
  const index = Math.max(0, TTL_MINUTES.indexOf(value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(index + 1, TTL_MINUTES.length - 1)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    const target = TTL_MINUTES[next]
    if (target === undefined) return
    event.preventDefault()
    onChange(target)
    refs.current.get(target)?.focus()
  }

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="radiogroup"
      aria-labelledby={labelledBy}
      onKeyDown={handleKeyDown}
      className="grid grid-cols-4 gap-1 rounded-card bg-subtle p-0.5 outline-none"
    >
      {TTL_MINUTES.map((option) => {
        const active = option === value
        return (
          <button
            key={option}
            ref={(node) => {
              if (node) refs.current.set(option, node)
              else refs.current.delete(option)
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option)}
            className={cx(
              'focus-ring h-11 cursor-pointer rounded-[10px] border text-sm whitespace-nowrap tnum',
              'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]',
              active ? 'border-line-strong bg-surface font-medium text-text' : 'border-transparent text-text-secondary',
            )}
          >
            {TTL_LABEL[option]}
          </button>
        )
      })}
    </div>
  )
}

/** 还缺几人：1–9 步进器，两侧 44px 按钮，数字等宽 */
function NeedStepper({
  ref,
  value,
  onChange,
  labelledBy,
}: {
  ref: Ref<HTMLDivElement>
  value: number
  onChange: (need: number) => void
  labelledBy: string
}) {
  // 到边界用 aria-disabled 而不是 disabled：按钮不失焦，键盘连按不会把焦点丢到 body
  const stepClass =
    'focus-ring flex size-11 cursor-pointer items-center justify-center rounded-card text-text transition-[transform,opacity] duration-press ease-soft active:scale-[0.97] aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100'
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby={labelledBy}
      className="flex items-center justify-between rounded-card bg-surface px-1 py-1 outline-none"
    >
      <button
        type="button"
        aria-label="少一人"
        aria-disabled={value <= NEED_MIN}
        onClick={() => onChange(Math.max(NEED_MIN, value - 1))}
        className={stepClass}
      >
        <Minus size={20} strokeWidth={1.5} aria-hidden />
      </button>
      <output aria-live="polite" className="text-base font-medium tnum">
        {value} 人
      </output>
      <button
        type="button"
        aria-label="多一人"
        aria-disabled={value >= NEED_MAX}
        onClick={() => onChange(Math.min(NEED_MAX, value + 1))}
        className={stepClass}
      >
        <Plus size={20} strokeWidth={1.5} aria-hidden />
      </button>
    </div>
  )
}
