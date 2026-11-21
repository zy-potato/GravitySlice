import { DataError, type PostAspect, type PostImage } from '@/data'
import { uploadSitePostImage } from '@/app/dataMode'
import { ImagePickError } from '@/app/plaza/compress'
import type { Crop } from '@/app/plaza/crop'

/**
 * site 模式发帖图片的界面逻辑（DATA §29.5）：进度、失败分类（能不能重试、是不是空间满了）、已传成功的记账。
 * 上传请求本身由数据层的 createSitePostImageUploader 发（dataMode.ts 装配），这里不发 fetch。
 * 站点图片的显示地址也由数据层换好，界面直接作 <img src>。
 */

/**
 * 发布时逐张上传的进度。failed 停在出错的那张：网络类与「传图太频繁」可以重试；
 * 图片空间满了（unavailable）重试没用，给「去掉图片，只发文字」；其余（太大、格式、带位置信息）只能去掉这张。
 */
export type Upload =
  | { phase: 'idle' }
  | { phase: 'uploading'; index: number; total: number }
  | { phase: 'failed'; key: string; index: number; reason: string; retryable: boolean; spaceFull: boolean }

/** 已传成功的图按「哪张 + 在哪个比例下怎么裁」记下：重试时不重传；发布前又调过裁剪的，按新样子重传 */
export function uploadSignature(key: string, aspect: PostAspect, crop: Crop): string {
  return `${key}|${aspect}|${JSON.stringify(crop)}`
}

/**
 * 已传成功的图记多久（code 审查 C-2）：服务端 1 小时后清掉没挂到帖子上的图，留 10 分钟余量。
 * 过期的按没传过处理，发布时重传。
 */
export const UPLOAD_CACHE_TTL_MS = 50 * 60 * 1000

/** 上传缓存里的一项：数据层返回的图（ref 原样放进 createPost，不再拼前缀）+ 传成功的时刻 */
export interface UploadedEntry {
  image: PostImage
  at: number
}

/** 刚传成功的一张，记下此刻 */
export function uploadedNow(image: PostImage): UploadedEntry {
  return { image, at: Date.now() }
}

/** 缓存里这张还能直接用吗（没过期） */
export function freshUpload(entry: UploadedEntry | undefined): PostImage | null {
  return entry && Date.now() - entry.at < UPLOAD_CACHE_TTL_MS ? entry.image : null
}

/** 建帖时服务端认领图片失败（过期、被清掉、已被用过）：带 field 'images'（code 审查 C-2） */
export function isImagesExpired(failure: unknown): failure is DataError {
  return failure instanceof DataError && (failure.field as string | undefined) === 'images'
}

/** 传一张压好的图（WebP 或 JPEG）。不在 site 构建里调用是程序错误，按「暂时用不了」说 */
export async function uploadPostImage(visitorId: string, blob: Blob): Promise<PostImage> {
  if (!uploadSitePostImage) throw new DataError('图片暂时传不上去，先发纯文字吧', 'unavailable')
  const type = blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'
  return uploadSitePostImage(visitorId, blob, type)
}

/**
 * 上传失败 → 提示里的原因与可做的操作。原因以数据层为准（站点给的文案，如「图片里带有位置等信息，换一张再试」
 * 「传图太频繁了，稍后再试」「图片空间已满，先发纯文字吧」）；压缩失败用 ImagePickError 的原因。
 */
export function uploadFailureOf(failure: unknown): { reason: string; retryable: boolean; spaceFull: boolean } {
  if (failure instanceof DataError) {
    const code = failure.code
    return {
      reason: failure.reason,
      retryable: code === 'network' || code === 'rate_limited' || code === 'internal',
      spaceFull: code === 'unavailable',
    }
  }
  if (failure instanceof ImagePickError) return { reason: failure.reason, retryable: false, spaceFull: false }
  return { reason: '这张没处理好，去掉换一张', retryable: false, spaceFull: false }
}
