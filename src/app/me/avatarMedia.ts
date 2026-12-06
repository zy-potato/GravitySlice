import { newId } from '@/lib/id'
import {
  IMAGE_ACCEPT,
  ImagePickError,
  prepareImage,
  renderCrop,
  type ImageBudget,
  type PreparedImage,
} from '@/app/plaza/compress'
import type { Crop } from '@/app/plaza/crop'
import { forgetImages, idbKeyOf, idbRef, rememberImages, toStoredImage } from '@/app/plaza/localMedia'
import { IMAGES, openPlazaDb, runTx } from '@/app/plaza/plazaDb'

export { IMAGE_ACCEPT, ImagePickError, prepareImage, type PreparedImage }

/**
 * 自定义头像输出预算（DATA §32.5）：正方形 1:1，长边 512px（72px 预览区的 7× 视网膜精度）、单张 ≤ 200KB；
 * compress.ts 内部对 JPEG 执行无损 stripJpegMetadata 剥离 EXIF/APP1/APP13，WebP 由画布重编码不含原始元数据。
 */
const AVATAR_BUDGET: ImageBudget = {
  longMax: 512,
  maxBytes: 200 * 1024,
}

const AVATAR_KEY_PREFIX = 'avatar-'

export interface SavedAvatarMedia {
  avatarUrl: string
  /** true = 已写入 IndexedDB 持久保留；false = IndexedDB 不可用，仅本次会话内存可见 */
  persisted: boolean
}

export async function renderCroppedAvatarBlob(preparedBlob: Blob, crop: Crop): Promise<Blob> {
  const rendered = await renderCrop(preparedBlob, crop, '1:1', AVATAR_BUDGET)
  return rendered.blob
}

/**
 * 将已裁剪好的正方形头像 Blob 以 ArrayBuffer + mimeType（严禁直接存 Blob）
 * 写入 IndexedDB gs-plaza 的 IMAGES 表，键名格式 `avatar-${uuid}`，返回 `idb:avatar-${uuid}`。
 * V1.4-1（F6）：裁剪确认只做本地 objectURL 预览，点击「保存」时才调用本函数落盘。
 */
export async function saveCroppedAvatarBlob(blob: Blob): Promise<SavedAvatarMedia> {
  const key = `${AVATAR_KEY_PREFIX}${newId()}`
  const avatarUrl = idbRef(key)
  rememberImages([{ key, blob }])

  const db = await openPlazaDb()
  if (!db) return { avatarUrl, persisted: false }

  try {
    const stored = await toStoredImage(blob)
    await runTx(db, IMAGES, 'readwrite', (tx) => {
      tx.objectStore(IMAGES).put(stored, key)
    })
    return { avatarUrl, persisted: true }
  } catch {
    return { avatarUrl, persisted: false }
  }
}

/**
 * 按 1:1 裁剪框渲染正方形头像（去 EXIF）并立即写入 IndexedDB（兼容旧调用方）。
 */
export async function saveCroppedAvatar(preparedBlob: Blob, crop: Crop): Promise<SavedAvatarMedia> {
  const blob = await renderCroppedAvatarBlob(preparedBlob, crop)
  return saveCroppedAvatarBlob(blob)
}

/**
 * 更换新头像、恢复默认几何头像或账号彻底注销时清理旧本机头像键值（仅清理 avatar- 前缀键，绝不误删帖子图片）。
 */
export async function deleteAvatarMedia(avatarUrl: string | null | undefined): Promise<void> {
  if (!avatarUrl) return
  const key = idbKeyOf(avatarUrl)
  if (!key || !key.startsWith(AVATAR_KEY_PREFIX)) return
  forgetImages([key])
  const db = await openPlazaDb()
  if (!db) return
  try {
    await runTx(db, IMAGES, 'readwrite', (tx) => {
      tx.objectStore(IMAGES).delete(key)
    })
  } catch {
    // 清理失败不影响主流程，后续由 pruneOrphanImages 兜底
  }
}
