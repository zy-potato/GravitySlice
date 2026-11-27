import { useEffect, useState } from 'react'
import { IMAGES, openPlazaDb, runTx } from '@/app/plaza/plazaDb'

/**
 * 广场图片引用的解析（DATA §20.5，集中在这一处）：
 * - 'idb:<key>'：本机图片。先找本次会话的内存缓存，再找 IndexedDB；转成对象地址，按引用计数共享，
 *   没人用了等一会儿再释放（列表和详情来回切换时不必重新解码）。取不到返回 null，界面显示占位，不报错。
 * - 其余（演示图的静态路径、站点图片）原样当作地址。站点图片的地址由数据层换好（`{baseUrl}/post-images/<uuid>`），这里不再换算。
 * 内存缓存保证 IndexedDB 不可用时本次会话照常能看，只是刷新后没了。
 * 这里只读 IndexedDB；图片的写入、删除、孤儿清理都和帖子记录绑在一个事务里，见 localPosts.ts。
 *
 * 视频（DATA §23.2）同一套引用与存法，只有两点不同：从 IndexedDB 读出来的不进内存缓存（一段可能几十 MB），
 * 没人用了立刻释放对象地址（离开详情就放），不等 30 秒。发帖时放进缓存的是选中的原文件，不占内存。
 */
export const IDB_REF_PREFIX = 'idb:'
const RELEASE_DELAY_MS = 30_000

export type MediaKind = 'image' | 'video'

const memory = new Map<string, Blob>()

interface UrlEntry {
  kind: MediaKind
  count: number
  url: string | null
  /** 正在取 Blob；取完写回 url */
  pending: Promise<string | null> | null
  releaseTimer: ReturnType<typeof setTimeout> | null
}
const urls = new Map<string, UrlEntry>()

export function idbRef(key: string): string {
  return `${IDB_REF_PREFIX}${key}`
}

/** 'idb:<key>' → key；不是本机图返回 null */
export function idbKeyOf(ref: string): string | null {
  return ref.startsWith(IDB_REF_PREFIX) ? ref.slice(IDB_REF_PREFIX.length) : null
}

/** IndexedDB 能不能用（发帖抽屉据此说明刷新后是否保留） */
export async function canPersistLocally(): Promise<boolean> {
  return (await openPlazaDb()) !== null
}

/**
 * 把刚发布的图片放进本次会话的内存缓存（写不写得进 IndexedDB 都先放）：卡片马上能显示，不必等落盘。
 * 落盘由 localPosts.commitLocalPost 和帖子记录在同一个事务里完成。
 */
export function rememberImages(items: readonly { key: string; blob: Blob }[]): void {
  for (const { key, blob } of items) memory.set(key, blob)
}

/** 帖子删掉后把它的图片从内存缓存里拿掉（已经生成的对象地址按引用计数自己释放） */
export function forgetImages(keys: readonly string[]): void {
  for (const key of keys) memory.delete(key)
}

/**
 * 图片在 IndexedDB 里的形式：ArrayBuffer + MIME 类型，不直接存 Blob。
 * WebKit 的无痕窗口等环境往 IndexedDB 写 Blob 会失败，ArrayBuffer 到处都能存。
 */
interface StoredImage {
  bytes: ArrayBuffer
  type: string
}

export async function toStoredImage(blob: Blob): Promise<StoredImage> {
  return { bytes: await blob.arrayBuffer(), type: blob.type }
}

/** 读出来的值 → Blob。旧版本直接存的 Blob 照认；别的形状当作没有（显示占位，不报错） */
function fromStoredImage(value: unknown): Blob | null {
  if (value instanceof Blob) return value
  const stored = value as Partial<StoredImage> | null
  if (stored && stored.bytes instanceof ArrayBuffer && typeof stored.type === 'string') {
    return new Blob([stored.bytes], { type: stored.type })
  }
  return null
}

async function loadBlob(key: string, kind: MediaKind): Promise<Blob | null> {
  const cached = memory.get(key)
  if (cached) return cached
  const db = await openPlazaDb()
  if (!db) return null
  try {
    const blob = fromStoredImage(await runTx<unknown>(db, IMAGES, 'readonly', (tx) => tx.objectStore(IMAGES).get(key)))
    if (blob && kind === 'image') memory.set(key, blob)
    return blob
  } catch {
    return null
  }
}

function acquire(key: string, kind: MediaKind): Promise<string | null> {
  let entry = urls.get(key)
  if (!entry) {
    entry = { kind, count: 0, url: null, pending: null, releaseTimer: null }
    urls.set(key, entry)
  }
  entry.count += 1
  if (entry.releaseTimer) {
    clearTimeout(entry.releaseTimer)
    entry.releaseTimer = null
  }
  if (entry.url) return Promise.resolve(entry.url)
  if (entry.pending) return entry.pending
  const current = entry
  const pending = loadBlob(key, kind).then((blob) => {
    current.pending = null
    // 取回来之前已经没人用、且被清掉了：不再生成地址
    if (urls.get(key) !== current) return null
    current.url = blob ? URL.createObjectURL(blob) : null
    return current.url
  })
  current.pending = pending
  return pending
}

function release(key: string) {
  const entry = urls.get(key)
  if (!entry) return
  entry.count = Math.max(0, entry.count - 1)
  if (entry.count > 0 || entry.releaseTimer) return
  const drop = () => {
    if (entry.count > 0) return
    if (entry.url) URL.revokeObjectURL(entry.url)
    urls.delete(key)
  }
  if (entry.kind === 'video') drop()
  else entry.releaseTimer = setTimeout(drop, RELEASE_DELAY_MS)
}

/** 已有对象地址时同步拿到，免得列表重挂时先闪一下占位 */
function cachedUrl(key: string): string | null {
  return urls.get(key)?.url ?? null
}

/** 供 VisitorAvatar 按需动态加载解析 idb: 头像（api 模式首包零加载 localMedia/plazaDb） */
export function cachedLocalImage(ref: string): string | null {
  const key = idbKeyOf(ref)
  return key === null ? ref : cachedUrl(key)
}

export function acquireLocalImage(ref: string): Promise<string | null> {
  const key = idbKeyOf(ref)
  return key === null ? Promise.resolve(ref) : acquire(key, 'image')
}

export function releaseLocalImage(ref: string): void {
  const key = idbKeyOf(ref)
  if (key !== null) release(key)
}

export interface ResolvedImage {
  src: string | null
  /** 本机图取不到（被清掉、换了设备）：显示占位 */
  missing: boolean
}

/** 把帖子图片的 ref 解析成可用的地址；组件卸载或 ref 变化时释放 */
export function usePostImageSrc(ref: string): ResolvedImage {
  return usePostMediaSrc(ref, 'image')
}

/** 图片或视频的 ref → 地址（视频见文件头：不进内存缓存、用完立刻释放） */
export function usePostMediaSrc(ref: string, kind: MediaKind): ResolvedImage {
  const key = idbKeyOf(ref)
  const [resolved, setResolved] = useState<{ key: string; src: string | null } | null>(null)

  useEffect(() => {
    if (key === null) return
    let alive = true
    void acquire(key, kind).then((src) => {
      if (alive) setResolved({ key, src })
    })
    return () => {
      alive = false
      release(key)
    }
  }, [key, kind])

  if (key === null) return { src: ref, missing: false }
  if (resolved?.key === key) return { src: resolved.src, missing: resolved.src === null }
  return { src: cachedUrl(key), missing: false }
}
