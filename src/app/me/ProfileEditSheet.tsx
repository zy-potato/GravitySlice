import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Camera, ChevronLeft, Lock, RefreshCw } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { BIO_MAX, DataError, data, type AccountView } from '@/data'
import { newAvatarSeed } from '@/lib/id'
import { useDataMode } from '@/app/dataMode'
import {
  IMAGE_ACCEPT,
  ImagePickError,
  deleteAvatarMedia,
  prepareImage,
  saveCroppedAvatar,
  type PreparedImage,
} from '@/app/me/avatarMedia'
import type { Me } from '@/app/shell/identity'
import { CROP_DEFAULT, isDefaultCrop, type Crop } from '@/app/plaza/crop'
import { CropEditor } from '@/app/plaza/CropEditor'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'
import { VisitorAvatar } from '@/components/VisitorAvatar'

const NAME_MAX = 20

export interface ProfileEditSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  visitorId: string
  me: Me
  account: AccountView | null
  onSaved: (account: AccountView) => void
}

type SheetView = 'form' | 'crop'

interface CropSession {
  prepared: PreparedImage
  objectUrl: string
}

function nextDifferentSeed(current: string): string {
  for (let i = 0; i < 8; i += 1) {
    const candidate = newAvatarSeed()
    if (candidate !== current) return candidate
  }
  return newAvatarSeed()
}

export function ProfileEditSheet({
  open,
  onOpenChange,
  visitorId,
  me,
  account,
  onSaved,
}: ProfileEditSheetProps) {
  const returnFocus = useReturnFocus(open)
  const nameInputId = useId()
  const nameErrorId = useId()
  const bioInputId = useId()
  const bioErrorId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cropTitleRef = useRef<HTMLHeadingElement>(null)
  const formTitleRef = useRef<HTMLHeadingElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const bioInputRef = useRef<HTMLTextAreaElement>(null)

  const mode = useDataMode()
  const siteMode = false
  const currentName = account?.name ?? me.name
  const currentSeed = account?.avatarSeed ?? me.avatarSeed
  const currentAvatarUrl = account?.avatarUrl ?? me.avatarUrl ?? null
  const currentBio = account?.bio ?? ''
  const isRegistered = Boolean(account?.isRegistered)

  const [view, setView] = useState<SheetView>('form')
  const [name, setName] = useState(currentName)
  const [bio, setBio] = useState(currentBio)
  const [draftSeed, setDraftSeed] = useState(currentSeed)
  /** 本次编辑会话中新裁剪生成但尚未保存到资料的头像引用 */
  const [sessionAvatarUrl, setSessionAvatarUrl] = useState<string | null>(null)
  const [resetToGeometric, setResetToGeometric] = useState(false)
  const [avatarMemoryOnly, setAvatarMemoryOnly] = useState(false)

  const [preparing, setPreparing] = useState(false)
  const [croppingBusy, setCroppingBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [cropSession, setCropSession] = useState<CropSession | null>(null)
  const [crop, setCrop] = useState<Crop>(CROP_DEFAULT)

  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const [bioError, setBioError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  // 打开抽屉时以最新资料初始化草稿
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setView('form')
      setName(currentName)
      setBio(currentBio)
      setDraftSeed(currentSeed)
      setSessionAvatarUrl(null)
      setResetToGeometric(false)
      setAvatarMemoryOnly(false)
      setPreparing(false)
      setCroppingBusy(false)
      setSaving(false)
      setCropSession(null)
      setCrop(CROP_DEFAULT)
      setAvatarError(null)
      setNameError(null)
      setBioError(null)
      setFormError(null)
    }
  }

  useEffect(() => {
    if (open) toast.dismiss()
  }, [open])

  // 组件卸载时兜底释放裁剪预览 ObjectURL
  const cropUrlRef = useRef<string | null>(null)
  useEffect(() => {
    cropUrlRef.current = cropSession?.objectUrl ?? null
  }, [cropSession])
  useEffect(
    () => () => {
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current)
    },
    [],
  )

  function releaseCropSession(current: CropSession | null) {
    if (current) URL.revokeObjectURL(current.objectUrl)
    setCropSession(null)
  }

  function handleRequestClose(nextOpen: boolean) {
    if (!nextOpen) {
      if (saving || croppingBusy) return
      if (sessionAvatarUrl) {
        void deleteAvatarMedia(sessionAvatarUrl)
        setSessionAvatarUrl(null)
      }
      releaseCropSession(cropSession)
    }
    onOpenChange(nextOpen)
  }

  const effectiveAvatarUrl = sessionAvatarUrl ?? (resetToGeometric ? null : currentAvatarUrl)

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || preparing || saving) return
    setAvatarError(null)
    setPreparing(true)
    try {
      const prepared = await prepareImage(file)
      releaseCropSession(cropSession)
      const objectUrl = URL.createObjectURL(prepared.blob)
      setCropSession({ prepared, objectUrl })
      setCrop(CROP_DEFAULT)
      setView('crop')
      requestAnimationFrame(() => cropTitleRef.current?.focus({ preventScroll: true }))
    } catch (err) {
      setAvatarError(err instanceof ImagePickError ? err.reason : '图片打不开，换一张试试')
    } finally {
      setPreparing(false)
    }
  }

  async function handleConfirmCrop() {
    if (!cropSession || croppingBusy) return
    setCroppingBusy(true)
    setAvatarError(null)
    try {
      let nextUrl: string
      let persisted = true
      if (mode === 'api') {
        const [{ renderCroppedAvatarBlob }, { uploadPostImage }] = await Promise.all([
          import('@/app/me/avatarMedia'),
          import('@/app/plaza/siteImages'),
        ])
        const croppedBlob = await renderCroppedAvatarBlob(cropSession.prepared.blob, crop)
        const uploaded = await uploadPostImage(visitorId, croppedBlob)
        nextUrl = uploaded.ref
      } else {
        const saved = await saveCroppedAvatar(cropSession.prepared.blob, crop)
        nextUrl = saved.avatarUrl
        persisted = saved.persisted
        if (sessionAvatarUrl && sessionAvatarUrl !== nextUrl) {
          void deleteAvatarMedia(sessionAvatarUrl)
        }
      }
      setSessionAvatarUrl(nextUrl)
      setResetToGeometric(false)
      setAvatarMemoryOnly(!persisted)
      releaseCropSession(cropSession)
      setView('form')
      requestAnimationFrame(() => formTitleRef.current?.focus({ preventScroll: true }))
    } catch (err) {
      setAvatarError(
        err instanceof DataError || err instanceof ImagePickError ? err.reason : '头像裁剪未成功，请换一张重试',
      )
    } finally {
      setCroppingBusy(false)
    }
  }

  function handleRandomDefaultAvatar() {
    if (saving || preparing) return
    if (sessionAvatarUrl) {
      void deleteAvatarMedia(sessionAvatarUrl)
      setSessionAvatarUrl(null)
    }
    setResetToGeometric(true)
    setAvatarMemoryOnly(false)
    setAvatarError(null)
    setDraftSeed((prev) => nextDifferentSeed(prev))
  }

  function handleResetAvatar() {
    if (saving || preparing) return
    if (sessionAvatarUrl) {
      void deleteAvatarMedia(sessionAvatarUrl)
      setSessionAvatarUrl(null)
    }
    setResetToGeometric(true)
    setAvatarMemoryOnly(false)
    setAvatarError(null)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving || preparing) return
    setAvatarError(null)
    setNameError(null)
    setBioError(null)
    setFormError(null)

    const trimmedName = name.trim()

    if (siteMode) {
      if (trimmedName === currentName && trimmedName.length > 0) {
        onOpenChange(false)
        return
      }
      setSaving(true)
      try {
        const updated = await data.updateProfile(visitorId, { name: trimmedName })
        onSaved(updated)
        toast.success('资料已保存', { id: 'profile-saved' })
        onOpenChange(false)
      } catch (err) {
        if (err instanceof DataError) {
          if (err.field === 'name') {
            setNameError(err.reason)
            nameInputRef.current?.focus()
          } else {
            setFormError(err.reason)
          }
        } else {
          setFormError('保存失败，请稍后重试')
        }
      } finally {
        setSaving(false)
      }
      return
    }

    const normalizedBioCheck = bio.replace(/\s+/g, ' ').trim()
    const patch: {
      name?: string
      bio?: string
      avatarSeed?: string
      avatarUrl?: string | null
    } = {}

    if (trimmedName !== currentName || trimmedName.length === 0) {
      patch.name = trimmedName
    }
    if (normalizedBioCheck !== currentBio || bio !== currentBio) {
      patch.bio = bio
    }
    if (draftSeed !== currentSeed) {
      patch.avatarSeed = draftSeed
    }
    if (effectiveAvatarUrl !== currentAvatarUrl) {
      patch.avatarUrl = effectiveAvatarUrl
    }

    if (Object.keys(patch).length === 0) {
      onOpenChange(false)
      return
    }

    setSaving(true)
    try {
      const updated = await data.updateProfile(visitorId, patch)
      // 成功保存后清理被替换或重置的旧自定义头像，释放本机 IndexedDB 空间
      if (currentAvatarUrl && currentAvatarUrl !== updated.avatarUrl) {
        void deleteAvatarMedia(currentAvatarUrl)
      }
      setSessionAvatarUrl(null)
      onSaved(updated)
      toast.success('资料已保存', { id: 'profile-saved' })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof DataError) {
        if (err.field === 'name') {
          setNameError(err.reason)
          nameInputRef.current?.focus()
        } else if (err.field === 'bio') {
          setBioError(err.reason)
          bioInputRef.current?.focus()
        } else if (err.field === 'avatar') {
          setAvatarError(err.reason)
        } else {
          setFormError(err.reason)
        }
      } else {
        setFormError('保存失败，请稍后重试')
      }
    } finally {
      setSaving(false)
    }
  }

  const nameLen = [...name.trim()].length
  const bioLen = [...bio.replace(/\s+/g, ' ').trim()].length
  const quota = account?.nicknameQuota

  return (
    <SheetRoot open={open} onOpenChange={handleRequestClose} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          data-testid="profile-edit-sheet"
          data-view={view}
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />

          {view === 'crop' && cropSession ? (
            <>
              <header className="flex shrink-0 items-start gap-2 px-4 pt-3 pb-3">
                <button
                  type="button"
                  aria-label="返回资料编辑"
                  disabled={croppingBusy}
                  onClick={() => {
                    releaseCropSession(cropSession)
                    setView('form')
                    requestAnimationFrame(() => formTitleRef.current?.focus({ preventScroll: true }))
                  }}
                  className="focus-ring -ml-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card transition-transform duration-press ease-soft active:scale-[0.97] disabled:opacity-40"
                >
                  <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
                </button>
                <div className="min-w-0 flex-1 pt-1">
                  <Drawer.Title asChild>
                    <h2 ref={cropTitleRef} tabIndex={-1} className="text-base font-semibold outline-none">
                      裁剪头像
                    </h2>
                  </Drawer.Title>
                  <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
                    拖动调整位置，双指或滚轮缩放。输出自动剥离拍摄位置等 EXIF 信息。
                  </Drawer.Description>
                </div>
              </header>

              <div
                data-scroll-root=""
                className="min-h-0 flex-1 overflow-y-auto px-4 py-2"
              >
                <CropEditor
                  src={cropSession.objectUrl}
                  imageWidth={cropSession.prepared.width}
                  imageHeight={cropSession.prepared.height}
                  aspect="1:1"
                  crop={crop}
                  onChange={setCrop}
                  label="正方形头像裁剪区域"
                />
                <div className="mt-3 flex justify-end">
                  <Button
                    type="button"
                    variant="text"
                    data-testid="profile-crop-reset"
                    aria-disabled={
                      isDefaultCrop(crop, cropSession.prepared.width, cropSession.prepared.height, '1:1') || undefined
                    }
                    onClick={() => {
                      if (!isDefaultCrop(crop, cropSession.prepared.width, cropSession.prepared.height, '1:1')) {
                        setCrop(CROP_DEFAULT)
                      }
                    }}
                  >
                    复位
                  </Button>
                </div>
                {avatarError ? (
                  <p role="alert" className="mt-2 px-1 text-xs text-danger text-pretty">
                    {avatarError}
                  </p>
                ) : null}
              </div>

              <div className="mt-2 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
                <Button
                  type="button"
                  variant="text"
                  disabled={croppingBusy}
                  onClick={() => {
                    releaseCropSession(cropSession)
                    setView('form')
                    requestAnimationFrame(() => formTitleRef.current?.focus({ preventScroll: true }))
                  }}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  data-testid="profile-crop-confirm"
                  disabled={croppingBusy}
                  onClick={() => void handleConfirmCrop()}
                  className="px-6"
                >
                  {croppingBusy ? '正在处理…' : '确认裁剪'}
                </Button>
              </div>
            </>
          ) : (
            <>
              <header className="shrink-0 px-4 pt-3 pb-3">
                <Drawer.Title asChild>
                  <h2 ref={formTitleRef} tabIndex={-1} className="text-base font-semibold outline-none">
                    编辑资料
                  </h2>
                </Drawer.Title>
                <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
                  {siteMode
                    ? '在这台设备上修改你的代号，不用真名。'
                    : isRegistered
                      ? '头像、昵称与简介会显示在你的信号、广场帖子与搭子列表中。'
                      : '先在这台设备上定制头像、昵称与简介，升级正式账号后自动保留。'}
                </Drawer.Description>
              </header>

              <form
                onSubmit={(event) => void handleSubmit(event)}
                className="flex min-h-0 flex-1 flex-col"
                noValidate
              >
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-1">
                  {/* 头像区（site 演示模式仅支持改代号，隐藏上传与切换入口） */}
                  {!siteMode ? (
                    <div className="rounded-card bg-surface p-4">
                      <div className="flex items-center gap-4">
                        <VisitorAvatar seed={draftSeed} avatarUrl={effectiveAvatarUrl} size={72} />
                        <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept={IMAGE_ACCEPT}
                            data-testid="profile-avatar-file"
                            onChange={(event) => void handleFileChange(event)}
                            className="sr-only"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            data-testid="profile-upload-avatar"
                            aria-busy={preparing || undefined}
                            disabled={saving || preparing}
                            onClick={() => fileInputRef.current?.click()}
                            className="gap-1.5 px-3"
                          >
                            <Camera size={18} strokeWidth={1.5} aria-hidden />
                            {preparing ? '正在读取…' : '上传头像'}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            data-testid="profile-random-avatar"
                            disabled={saving || preparing}
                            onClick={handleRandomDefaultAvatar}
                            className="gap-1.5 px-3"
                          >
                            <RefreshCw size={18} strokeWidth={1.5} aria-hidden />
                            换一个默认头像
                          </Button>
                        </div>
                      </div>
                      {effectiveAvatarUrl ? (
                        <div className="mt-2 flex items-center justify-between">
                          <span className="text-xs text-text-secondary">已使用自定义裁剪头像</span>
                          <Button
                            type="button"
                            variant="text"
                            data-testid="profile-reset-avatar"
                            disabled={saving || preparing}
                            onClick={handleResetAvatar}
                            className="-mr-3 px-3! text-xs"
                          >
                            恢复默认几何头像
                          </Button>
                        </div>
                      ) : null}
                      {avatarMemoryOnly ? (
                        <p role="status" className="mt-2 text-xs text-text-secondary text-pretty">
                          当前浏览器限制了本机存储，自定义头像仅在本次打开期间保留。
                        </p>
                      ) : null}
                      {avatarError ? (
                        <p role="alert" className="mt-2 text-xs text-danger text-pretty">
                          {avatarError}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* 昵称输入 */}
                  <div>
                    <div className="mb-1.5 flex items-baseline justify-between px-1">
                      <label htmlFor={nameInputId} className="text-xs text-text-secondary">
                        昵称（不用真名）
                      </label>
                      <span
                        aria-hidden
                        className={cx('text-xs tnum', nameLen > NAME_MAX ? 'text-danger' : 'text-text-secondary')}
                      >
                        {nameLen}/{NAME_MAX}
                      </span>
                    </div>
                    <input
                      ref={nameInputRef}
                      id={nameInputId}
                      data-testid="profile-name-input"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={name}
                      onChange={(event) => {
                        setName(event.target.value)
                        if (nameError) setNameError(null)
                      }}
                      aria-invalid={nameError ? true : undefined}
                      aria-describedby={nameError ? nameErrorId : undefined}
                      className={cx(
                        'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro',
                        nameError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                      )}
                    />
                    {isRegistered && quota ? (
                      <p data-testid="profile-name-quota" className="mt-1.5 px-1 text-xs text-text-secondary tnum">
                        30 天内还可修改 {quota.remaining}/{quota.limit} 次
                      </p>
                    ) : null}
                    {nameError ? (
                      <p id={nameErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
                        {nameError}
                      </p>
                    ) : null}
                  </div>

                  {/* 简介输入（site 演示模式下隐藏并展示能力说明） */}
                  {siteMode ? (
                    <p
                      data-testid="profile-site-mode-note"
                      className="rounded-card bg-surface px-4 py-3 text-xs text-text-secondary text-pretty"
                    >
                      当前站点演示模式仅支持修改代号，自定义头像与简介将在独立后端接入后开放
                    </p>
                  ) : (
                    <div>
                      <div className="mb-1.5 flex items-baseline justify-between px-1">
                        <label htmlFor={bioInputId} className="text-xs text-text-secondary">
                          个人简介（选填）
                        </label>
                        <span
                          aria-hidden
                          className={cx('text-xs tnum', bioLen > BIO_MAX ? 'text-danger' : 'text-text-secondary')}
                        >
                          {bioLen}/{BIO_MAX}
                        </span>
                      </div>
                      <textarea
                        ref={bioInputRef}
                        id={bioInputId}
                        data-testid="profile-bio-input"
                        rows={3}
                        placeholder="写一句常约的运动、常去商圈或打招呼方式"
                        value={bio}
                        onChange={(event) => {
                          setBio(event.target.value)
                          if (bioError) setBioError(null)
                        }}
                        aria-invalid={bioError ? true : undefined}
                        aria-describedby={bioError ? bioErrorId : undefined}
                        className={cx(
                          'focus-ring w-full resize-none rounded-card bg-subtle px-3 py-2.5 text-base outline-none transition-[box-shadow] duration-micro',
                          bioError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                        )}
                      />
                      {bioError ? (
                        <p id={bioErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
                          {bioError}
                        </p>
                      ) : null}
                    </div>
                  )}

                  {/* 引力号只读行（正式账号可见） */}
                  {isRegistered && account?.sliceId ? (
                    <div
                      data-testid="profile-slice-id-readonly"
                      className="flex items-center justify-between gap-3 rounded-card bg-surface px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-text-secondary">专属引力号</p>
                        <p className="mt-0.5 text-base font-semibold tnum">{account.sliceId}</p>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-text-secondary">
                        <Lock size={14} strokeWidth={1.5} aria-hidden />
                        唯一标识 · 不可修改
                      </span>
                    </div>
                  ) : null}

                  {formError ? (
                    <p role="alert" className="px-1 text-xs text-danger text-pretty">
                      {formError}
                    </p>
                  ) : null}
                </div>

                <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
                  <Button
                    type="button"
                    variant="text"
                    disabled={saving}
                    onClick={() => handleRequestClose(false)}
                  >
                    取消
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    data-testid="profile-save-button"
                    disabled={saving || preparing}
                    className="min-w-[104px] px-6"
                  >
                    {saving ? '正在保存…' : '保存'}
                  </Button>
                </div>
              </form>
            </>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
