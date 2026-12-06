import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Camera, Lock, RefreshCw } from 'lucide-react'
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
  renderCroppedAvatarBlob,
  saveCroppedAvatarBlob,
  type PreparedImage,
} from '@/app/me/avatarMedia'
import type { Me } from '@/app/shell/identity'
import { CROP_DEFAULT, isDefaultCrop, type Crop } from '@/app/plaza/crop'
import { CropEditor } from '@/app/plaza/CropEditor'
import { Button } from '@/components/Button'
import { FormModal } from '@/components/FormModal'
import { InlineButton } from '@/components/InlineButton'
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

/** 裁剪确认后待提交的新头像：立刻用本地 objectURL 预览，点击「保存」时才上传 / 写入本机（V1.4-1 F6） */
interface PendingAvatar {
  blob: Blob
  previewUrl: string
  /** 已成功上传/落盘的引用（如后续因昵称校验失败，重试保存时复用，不重复上传） */
  savedRef?: string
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
  const formId = useId()
  const nameInputId = useId()
  const nameErrorId = useId()
  const bioInputId = useId()
  const bioErrorId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const bioInputRef = useRef<HTMLTextAreaElement>(null)

  const mode = useDataMode()
  const currentName = account?.name ?? me.name
  const currentSeed = account?.avatarSeed ?? me.avatarSeed
  const currentAvatarUrl = account?.avatarUrl ?? me.avatarUrl ?? null
  const currentBio = account?.bio ?? ''
  const isRegistered = Boolean(account?.isRegistered)

  const [view, setView] = useState<SheetView>('form')
  const [name, setName] = useState(currentName)
  const [bio, setBio] = useState(currentBio)
  const [draftSeed, setDraftSeed] = useState(currentSeed)
  const [pendingAvatar, setPendingAvatar] = useState<PendingAvatar | null>(null)
  const [resetToGeometric, setResetToGeometric] = useState(false)
  const [avatarMemoryOnly, setAvatarMemoryOnly] = useState(false)
  const [avatarUploadFailed, setAvatarUploadFailed] = useState(false)

  const [preparing, setPreparing] = useState(false)
  const [croppingBusy, setCroppingBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [cropSession, setCropSession] = useState<CropSession | null>(null)
  const [crop, setCrop] = useState<Crop>(CROP_DEFAULT)

  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const [bioError, setBioError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  // 打开时以最新资料初始化草稿
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setView('form')
      setName(currentName)
      setBio(currentBio)
      setDraftSeed(currentSeed)
      setPendingAvatar(null)
      setResetToGeometric(false)
      setAvatarMemoryOnly(false)
      setAvatarUploadFailed(false)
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

  // 外部关闭或组件卸载时兜底释放所有 ObjectURL（裁剪原图与头像预览图）与未提交的本机头像引用
  const cropUrlRef = useRef<string | null>(null)
  const pendingRef = useRef<PendingAvatar | null>(null)
  useEffect(() => {
    cropUrlRef.current = cropSession?.objectUrl ?? null
  }, [cropSession])
  useEffect(() => {
    pendingRef.current = pendingAvatar
  }, [pendingAvatar])
  useEffect(() => {
    if (open) return
    if (cropUrlRef.current) {
      URL.revokeObjectURL(cropUrlRef.current)
      cropUrlRef.current = null
    }
    if (pendingRef.current) {
      URL.revokeObjectURL(pendingRef.current.previewUrl)
      if (pendingRef.current.savedRef) void deleteAvatarMedia(pendingRef.current.savedRef)
      pendingRef.current = null
    }
  }, [open])
  useEffect(
    () => () => {
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current)
      if (pendingRef.current) {
        URL.revokeObjectURL(pendingRef.current.previewUrl)
        if (pendingRef.current.savedRef) void deleteAvatarMedia(pendingRef.current.savedRef)
      }
    },
    [],
  )

  function releaseCropSession(current: CropSession | null) {
    if (current) URL.revokeObjectURL(current.objectUrl)
    setCropSession(null)
  }

  function releasePendingAvatar(current: PendingAvatar | null, deleteSaved = true) {
    if (!current) return
    URL.revokeObjectURL(current.previewUrl)
    if (deleteSaved && current.savedRef) {
      void deleteAvatarMedia(current.savedRef)
    }
    setPendingAvatar(null)
    setAvatarUploadFailed(false)
  }

  function handleClose() {
    if (saving || croppingBusy || preparing) return
    releasePendingAvatar(pendingAvatar, true)
    releaseCropSession(cropSession)
    onOpenChange(false)
  }

  const displayAvatarUrl = pendingAvatar
    ? pendingAvatar.previewUrl
    : resetToGeometric
      ? null
      : currentAvatarUrl

  const trimmedName = name.trim()
  const nameLen = [...trimmedName].length
  const normalizedBio = bio.replace(/\s+/g, ' ').trim()
  const bioLen = [...normalizedBio].length
  const quota = account?.nicknameQuota

  const avatarChanged = Boolean(pendingAvatar) || (resetToGeometric && Boolean(currentAvatarUrl))
  const hasChanges =
    trimmedName !== currentName ||
    normalizedBio !== currentBio ||
    bio !== currentBio ||
    draftSeed !== currentSeed ||
    avatarChanged

  const inlineNameError =
    nameError ??
    (nameLen === 0 ? '昵称不能为空' : nameLen > NAME_MAX ? `昵称不能超过 ${NAME_MAX} 字` : null)
  const inlineBioError = bioError ?? (bioLen > BIO_MAX ? `个人简介最多 ${BIO_MAX} 字` : null)
  const canSave = hasChanges && !inlineNameError && !inlineBioError && !saving && !preparing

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
      // F6：裁剪确认只生成去 EXIF 的正方形 Blob 与本地 objectURL 立刻预览，保存时才上传/写入本机
      const croppedBlob = await renderCroppedAvatarBlob(cropSession.prepared.blob, crop)
      const previewUrl = URL.createObjectURL(croppedBlob)
      releasePendingAvatar(pendingAvatar, true)
      setPendingAvatar({ blob: croppedBlob, previewUrl })
      setResetToGeometric(false)
      setAvatarMemoryOnly(false)
      setAvatarUploadFailed(false)
      releaseCropSession(cropSession)
      setView('form')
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
    releasePendingAvatar(pendingAvatar, true)
    setResetToGeometric(true)
    setAvatarMemoryOnly(false)
    setAvatarError(null)
    setDraftSeed((prev) => nextDifferentSeed(prev))
  }

  function handleResetAvatar() {
    if (saving || preparing) return
    releasePendingAvatar(pendingAvatar, true)
    setResetToGeometric(true)
    setAvatarMemoryOnly(false)
    setAvatarError(null)
  }

  async function submitProfile() {
    if (saving || preparing || !canSave) return
    setAvatarError(null)
    setAvatarUploadFailed(false)
    setNameError(null)
    setBioError(null)
    setFormError(null)

    setSaving(true)
    try {
      let resolvedAvatarUrl: string | null | undefined = undefined
      let nextPending = pendingAvatar

      if (pendingAvatar) {
        if (pendingAvatar.savedRef) {
          resolvedAvatarUrl = pendingAvatar.savedRef
        } else {
          try {
            if (mode === 'api') {
              const { uploadPostImage } = await import('@/app/plaza/siteImages')
              const uploaded = await uploadPostImage(visitorId, pendingAvatar.blob)
              resolvedAvatarUrl = uploaded.ref
            } else {
              const saved = await saveCroppedAvatarBlob(pendingAvatar.blob)
              resolvedAvatarUrl = saved.avatarUrl
              setAvatarMemoryOnly(!saved.persisted)
            }
            nextPending = { ...pendingAvatar, savedRef: resolvedAvatarUrl }
            setPendingAvatar(nextPending)
          } catch (err) {
            // F6：上传失败保留本地预览并给重试入口，不丢弃裁剪结果
            setAvatarUploadFailed(true)
            setAvatarError(
              err instanceof DataError || err instanceof ImagePickError
                ? err.reason
                : '头像上传失败，保留当前预览，可点重试',
            )
            return
          }
        }
      } else if (resetToGeometric && currentAvatarUrl) {
        resolvedAvatarUrl = null
      }

      const patch: {
        name?: string
        bio?: string
        avatarSeed?: string
        avatarUrl?: string | null
      } = {}

      if (trimmedName !== currentName || trimmedName.length === 0) {
        patch.name = trimmedName
      }
      if (normalizedBio !== currentBio || bio !== currentBio) {
        patch.bio = bio
      }
      if (draftSeed !== currentSeed) {
        patch.avatarSeed = draftSeed
      }
      if (resolvedAvatarUrl !== undefined) {
        patch.avatarUrl = resolvedAvatarUrl
      }

      if (Object.keys(patch).length === 0) {
        releasePendingAvatar(nextPending, false)
        onOpenChange(false)
        return
      }

      const updated = await data.updateProfile(visitorId, patch)
      // 成功保存后清理被替换或重置的旧自定义头像，释放本机 IndexedDB 空间
      if (currentAvatarUrl && currentAvatarUrl !== updated.avatarUrl) {
        void deleteAvatarMedia(currentAvatarUrl)
      }
      if (nextPending) {
        URL.revokeObjectURL(nextPending.previewUrl)
        pendingRef.current = null
        setPendingAvatar(null)
      }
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

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void submitProfile()
  }

  const isCropView = view === 'crop' && Boolean(cropSession)

  return (
    <FormModal
      open={open}
      onClose={handleClose}
      title={isCropView ? '裁剪头像' : '编辑资料'}
      description={
        isCropView
          ? '拖动调整位置，双指或滚轮缩放。输出自动剥离拍摄位置等 EXIF 信息。'
          : isRegistered
            ? '头像、昵称与简介会显示在你的信号、广场帖子与搭子列表中。'
            : '先在这台设备上定制头像、昵称与简介，升级正式账号后自动保留。'
      }
      cancelLabel={isCropView ? '返回资料编辑' : '取消'}
      cancelAsBack={isCropView}
      onBackStep={() => {
        if (!isCropView) return false
        releaseCropSession(cropSession)
        setView('form')
        return true
      }}
      primaryAction={
        isCropView
          ? {
              label: croppingBusy ? '正在处理…' : '确认裁剪',
              onClick: () => void handleConfirmCrop(),
              disabled: croppingBusy,
              busy: croppingBusy,
              testId: 'profile-crop-confirm',
            }
          : {
              label: saving ? '正在保存…' : '保存',
              formId,
              disabled: !canSave,
              busy: saving,
              testId: 'profile-save-button',
            }
      }
      dirty={!isCropView && hasChanges}
      busy={saving || croppingBusy || preparing}
      initialFocusRef={isCropView ? undefined : nameInputRef}
      focusKey={view}
      testId="profile-edit-sheet"
      panelProps={{ 'data-view': view }}
    >
      {isCropView && cropSession ? (
        <div className="space-y-3">
          <CropEditor
            src={cropSession.objectUrl}
            imageWidth={cropSession.prepared.width}
            imageHeight={cropSession.prepared.height}
            aspect="1:1"
            crop={crop}
            onChange={setCrop}
            label="正方形头像裁剪区域"
          />
          <div className="flex justify-end">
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
            <p role="alert" className="px-1 text-xs text-danger text-pretty">
              {avatarError}
            </p>
          ) : null}
        </div>
      ) : (
        <form id={formId} onSubmit={handleSubmit} className="space-y-4" noValidate>
          {/* 头像区：裁剪完立刻本地预览，保存才上传/落盘 */}
          <div className="rounded-card bg-surface p-4">
            <div className="flex items-center gap-4">
              <div data-testid="profile-avatar-preview" data-pending={pendingAvatar ? 'true' : undefined}>
                <VisitorAvatar seed={draftSeed} avatarUrl={displayAvatarUrl} size={72} />
              </div>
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
            {displayAvatarUrl ? (
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-xs text-text-secondary" data-testid="profile-avatar-status">
                  {pendingAvatar ? '已预览新头像，保存后生效' : '已使用自定义裁剪头像'}
                </span>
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
              <div className="mt-2 flex items-center justify-between gap-2">
                <p role="alert" className="min-w-0 text-xs text-danger text-pretty">
                  {avatarError}
                </p>
                {avatarUploadFailed && pendingAvatar ? (
                  <InlineButton
                    type="button"
                    variant="secondary"
                    data-testid="profile-avatar-retry"
                    disabled={saving}
                    onClick={() => void submitProfile()}
                  >
                    重试
                  </InlineButton>
                ) : null}
              </div>
            ) : null}
          </div>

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
              autoComplete="nickname"
              enterKeyHint="next"
              spellCheck={false}
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                if (nameError) setNameError(null)
              }}
              aria-invalid={inlineNameError ? true : undefined}
              aria-describedby={inlineNameError ? nameErrorId : undefined}
              className={cx(
                'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro',
                inlineNameError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
              )}
            />
            {isRegistered && quota ? (
              <p data-testid="profile-name-quota" className="mt-1.5 px-1 text-xs text-text-secondary tnum">
                30 天内还可修改 {quota.remaining}/{quota.limit} 次
              </p>
            ) : null}
            {inlineNameError ? (
              <p id={nameErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
                {inlineNameError}
              </p>
            ) : null}
          </div>

          {/* 简介输入 */}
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
              enterKeyHint="enter"
              placeholder="写一句常约的运动、常去商圈或打招呼方式"
              value={bio}
              onChange={(event) => {
                setBio(event.target.value)
                if (bioError) setBioError(null)
              }}
              aria-invalid={inlineBioError ? true : undefined}
              aria-describedby={inlineBioError ? bioErrorId : undefined}
              className={cx(
                'focus-ring w-full resize-none rounded-card bg-subtle px-3 py-2.5 text-base outline-none transition-[box-shadow] duration-micro',
                inlineBioError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
              )}
            />
            {inlineBioError ? (
              <p id={bioErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
                {inlineBioError}
              </p>
            ) : null}
          </div>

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
        </form>
      )}
    </FormModal>
  )
}
