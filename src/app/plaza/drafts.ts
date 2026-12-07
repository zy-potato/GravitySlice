import { useEffect, useState } from 'react'
import { DRAFTS_MAX, type PostAspect, type PostCategory, type SliceKey } from '@/data'
import { newId } from '@/lib/id'
import type { Crop } from '@/app/plaza/crop'
import {
  draftMediaKey,
  draftMediaKeys,
  parseDraftRecord,
  sortDrafts,
  summarizeDraft,
  type DraftImageRecord,
  type DraftRecord,
  type DraftSummary,
  type DraftVideoRecord,
} from '@/app/plaza/draftRecord'
import { BY_VISITOR, DRAFTS, DRAFT_MEDIA, openPlazaDb, openPlazaDbStatus, runTx } from '@/app/plaza/plazaDb'

/**
 * 草稿箱的本机存取（DATA §38.4）：浏览器专属适配文件，IndexedDB gs-plaza 库的 drafts / draftMedia 两张表。
 * - 文件一律存 ArrayBuffer + 类型（WebKit 无痕窗口写 Blob 会失败）；存的是发帖同一条管线处理过的文件
 *   （图片是去元数据压缩后的工作副本，视频是选中并校验过的文件），不另做处理。
 * - 记录与它的文件在同一个读写事务里写入或删除：要么整篇都在，要么都不在；写不下（配额满）整篇回滚。
 * - 按 visitorId 隔离，切换账号互相看不到；每个账号最多 DRAFTS_MAX 篇，不自动过期。
 * - 库打不开（无痕窗口等）时一律当作「没有草稿箱」：入口隐藏，发帖抽屉里说一句。
 */

/** 存草稿的输入：文件还是 Blob，存的时候再转 */
export interface DraftInput {
  /** 续写的那篇草稿 id；null = 新存一篇 */
  id: string | null
  title: string
  text: string
  slice: SliceKey | null
  category: PostCategory | null
  cityId: string | null
  placeId: string | null
  aspect: PostAspect | null
  crops: Record<string, Partial<Record<PostAspect, Crop>>>
  images: { key: string; width: number; height: number; blob: Blob; thumb: Blob }[]
  video: {
    key: string
    width: number
    height: number
    durationMs: number
    posterMs: number
    focalX: number
    focalY: number
    blob: Blob
    thumb: Blob
  } | null
  /** V1.4-6 D2：已选的 `@` 提及用户 ID */
  mentionIds?: string[]
}

export type DraftSaveResult =
  | { status: 'saved'; id: string }
  /** 已有 DRAFTS_MAX 篇，新的一篇存不进去 */
  | { status: 'full' }
  /** 写不下（配额满等），整篇没存，库里还是原来的样子 */
  | { status: 'quota' }
  /** 本机库用不了 */
  | { status: 'unavailable' }

/** 续写时读回来的整篇草稿：文件已转回 Blob；读不到的文件那一项直接丢掉 */
export interface LoadedDraft {
  record: DraftRecord
  images: (DraftImageRecord & { blob: Blob; thumb: Blob })[]
  video: (DraftVideoRecord & { blob: Blob; thumb: Blob }) | null
}

interface StoredBytes {
  bytes: ArrayBuffer
  type: string
}

async function toBytes(blob: Blob): Promise<StoredBytes> {
  return { bytes: await blob.arrayBuffer(), type: blob.type }
}

function fromBytes(value: unknown): Blob | null {
  const stored = value as Partial<StoredBytes> | null
  if (stored && stored.bytes instanceof ArrayBuffer && typeof stored.type === 'string') {
    return new Blob([stored.bytes], { type: stored.type })
  }
  return null
}

/** 仅开发环境：?simulate=draft-quota 让存草稿的事务写完后自己中止，走一遍「写不下」的回滚路径（E2E 与自查用） */
function simulateDraftQuota(): boolean {
  if (!import.meta.env.DEV) return false
  return new URLSearchParams(window.location.search).get('simulate') === 'draft-quota'
}

// —— 变更通知：抽屉顶部「草稿 N」、我的页入口与草稿列表据此重读 ——
const listeners = new Set<() => void>()
function emitChanged() {
  for (const listener of listeners) listener()
}
export function onDraftsChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 本机库能不能存草稿 */
export async function draftsAvailable(): Promise<boolean> {
  return (await openPlazaDb()) !== null
}

async function readRows(db: IDBDatabase, visitorId: string): Promise<unknown[]> {
  return (await runTx<unknown[]>(db, DRAFTS, 'readonly', (tx) => tx.objectStore(DRAFTS).index(BY_VISITOR).getAll(visitorId))) ?? []
}

/**
 * 这位访客的草稿（最近改的在前）。available: false = 本机库用不了，界面不提供草稿箱。
 * 看不懂的记录（被改坏、格式升级）不列出来。
 */
export async function listDrafts(visitorId: string): Promise<{ available: boolean; items: DraftSummary[] }> {
  const db = await openPlazaDb()
  if (!db) return { available: false, items: [] }
  try {
    const rows = await readRows(db, visitorId)
    const records = rows.map((row) => parseDraftRecord(row, visitorId)).filter((r): r is DraftRecord => r !== null)
    return { available: true, items: sortDrafts(records).map(summarizeDraft) }
  } catch {
    return { available: true, items: [] }
  }
}

/** 只要篇数：抽屉顶部「草稿 N」用 */
export async function countDrafts(visitorId: string): Promise<number | null> {
  const db = await openPlazaDb()
  if (!db) return null
  try {
    return (await runTx<number>(db, DRAFTS, 'readonly', (tx) => tx.objectStore(DRAFTS).index(BY_VISITOR).count(visitorId))) ?? 0
  } catch {
    return 0
  }
}

/**
 * 存一篇草稿（新存或覆盖续写的那篇）。先读一次旧记录：没变的大文件（视频、图片工作副本）不再重写，
 * 只写新加的文件与缩略图；旧记录里已经去掉的文件在同一个事务里删掉。
 */
export async function saveDraft(visitorId: string, input: DraftInput): Promise<DraftSaveResult> {
  const db = await openPlazaDb()
  if (!db) return { status: 'unavailable' }
  const now = new Date().toISOString()
  let previous: DraftRecord | null = null
  try {
    if (input.id) {
      const raw = await runTx<unknown>(db, DRAFTS, 'readonly', (tx) => tx.objectStore(DRAFTS).get(input.id!))
      previous = parseDraftRecord(raw, visitorId)
    }
    if (!previous) {
      const count =
        (await runTx<number>(db, DRAFTS, 'readonly', (tx) => tx.objectStore(DRAFTS).index(BY_VISITOR).count(visitorId))) ?? 0
      if (count >= DRAFTS_MAX) return { status: 'full' }
    }
  } catch {
    return { status: 'quota' }
  }
  const id = previous?.id ?? newId()
  const kept = new Set<string>()
  if (previous) {
    for (const image of previous.images) kept.add(image.key)
    if (previous.video) kept.add(previous.video.key)
  }
  const record: DraftRecord = {
    id,
    visitorId,
    title: input.title,
    text: input.text,
    slice: input.slice,
    category: input.category,
    cityId: input.cityId,
    placeId: input.cityId ? input.placeId : null,
    aspect: input.aspect,
    crops: Object.fromEntries(Object.entries(input.crops).filter(([key]) => input.images.some((image) => image.key === key))),
    images: input.images.map(({ key, width, height, blob, thumb }) => ({
      key,
      width,
      height,
      type: blob.type || 'image/jpeg',
      thumbType: thumb.type || 'image/jpeg',
    })),
    video: input.video
      ? {
          key: input.video.key,
          width: input.video.width,
          height: input.video.height,
          durationMs: input.video.durationMs,
          posterMs: Math.min(input.video.posterMs, input.video.durationMs),
          focalX: input.video.focalX,
          focalY: input.video.focalY,
          type: input.video.blob.type || 'video/mp4',
          thumbType: input.video.thumb.type || 'image/jpeg',
        }
      : null,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    ...(input.mentionIds && input.mentionIds.length > 0 ? { mentionIds: input.mentionIds } : {}),
  }
  const abort = simulateDraftQuota()
  try {
    // 事务里不能等别的异步操作：先把要写的文件都转好
    const writes: { key: string; value: StoredBytes }[] = []
    for (const image of input.images) {
      if (!kept.has(image.key)) writes.push({ key: draftMediaKey(id, image.key, 'file'), value: await toBytes(image.blob) })
      writes.push({ key: draftMediaKey(id, image.key, 'thumb'), value: await toBytes(image.thumb) })
    }
    if (input.video) {
      if (!kept.has(input.video.key)) {
        writes.push({ key: draftMediaKey(id, input.video.key, 'file'), value: await toBytes(input.video.blob) })
      }
      writes.push({ key: draftMediaKey(id, input.video.key, 'thumb'), value: await toBytes(input.video.thumb) })
    }
    const nextKeys = new Set(draftMediaKeys(record))
    const stale = previous ? draftMediaKeys(previous).filter((key) => !nextKeys.has(key)) : []
    await runTx(db, [DRAFTS, DRAFT_MEDIA], 'readwrite', (tx) => {
      const media = tx.objectStore(DRAFT_MEDIA)
      for (const key of stale) media.delete(key)
      for (const { key, value } of writes) media.put(value, key)
      tx.objectStore(DRAFTS).put(record)
      if (abort) tx.abort()
    })
  } catch {
    return { status: 'quota' }
  }
  emitChanged()
  return { status: 'saved', id }
}

/** 读回整篇草稿（续写）；记录不在、看不懂返回 null；个别文件读不到就丢掉那一项 */
export async function loadDraft(visitorId: string, id: string): Promise<LoadedDraft | null> {
  const db = await openPlazaDb()
  if (!db) return null
  try {
    const record = parseDraftRecord(
      await runTx<unknown>(db, DRAFTS, 'readonly', (tx) => tx.objectStore(DRAFTS).get(id)),
      visitorId,
    )
    if (!record) return null
    const keys = draftMediaKeys(record)
    const values = new Map<string, Blob | null>()
    await runTx(db, DRAFT_MEDIA, 'readonly', (tx) => {
      const media = tx.objectStore(DRAFT_MEDIA)
      for (const key of keys) {
        const request = media.get(key)
        request.onsuccess = () => values.set(key, fromBytes(request.result))
      }
    })
    const images: LoadedDraft['images'] = []
    for (const image of record.images) {
      const blob = values.get(draftMediaKey(id, image.key, 'file'))
      const thumb = values.get(draftMediaKey(id, image.key, 'thumb'))
      if (blob && thumb) images.push({ ...image, blob, thumb })
    }
    let video: LoadedDraft['video'] = null
    if (record.video) {
      const blob = values.get(draftMediaKey(id, record.video.key, 'file'))
      const thumb = values.get(draftMediaKey(id, record.video.key, 'thumb'))
      if (blob && thumb) video = { ...record.video, blob, thumb }
    }
    return { record, images, video }
  } catch {
    return null
  }
}

/** 删一篇草稿及其文件（同一个事务）；本机库用不了或删不掉返回 false */
export async function deleteDraft(visitorId: string, id: string): Promise<boolean> {
  const db = await openPlazaDb()
  if (!db) return false
  try {
    await runTx(db, [DRAFTS, DRAFT_MEDIA], 'readwrite', (tx) => {
      const drafts = tx.objectStore(DRAFTS)
      const request = drafts.get(id)
      request.onsuccess = () => {
        const record = parseDraftRecord(request.result, visitorId)
        // 不是这位访客的不删（切换账号后手里还拿着别人的 id）
        if (!record) return
        drafts.delete(id)
        const media = tx.objectStore(DRAFT_MEDIA)
        for (const key of draftMediaKeys(record)) media.delete(key)
      }
    })
    emitChanged()
    return true
  } catch {
    return false
  }
}

/** 账号注销期满清理（DATA §38.4）：这位访客的全部草稿与文件；看不懂的记录也按前缀删掉文件 */
export async function deleteAllDrafts(visitorId: string): Promise<void> {
  const { db } = await openPlazaDbStatus()
  if (!db) return
  try {
    await runTx(db, [DRAFTS, DRAFT_MEDIA], 'readwrite', (tx) => {
      const drafts = tx.objectStore(DRAFTS)
      const media = tx.objectStore(DRAFT_MEDIA)
      const request = drafts.index(BY_VISITOR).getAll(visitorId)
      request.onsuccess = () => {
        for (const row of (request.result as unknown[]) ?? []) {
          const id = (row as { id?: unknown } | null)?.id
          if (typeof id !== 'string') continue
          drafts.delete(id)
          media.delete(IDBKeyRange.bound(`${id}/`, `${id}/￿`))
        }
      }
    })
    emitChanged()
  } catch {
    // 删不掉只是多占一点空间；入口按 visitorId 隔离，别人看不到
  }
}

/**
 * 游客登录已有账号并合并（DATA §32.5）：游客的草稿改挂到账号名下，账号那边已有的不动；
 * 合并后超过 DRAFTS_MAX 的，按更新时间只留最新的，其余连同文件删掉。
 */
export async function moveDrafts(fromVisitorId: string, toVisitorId: string): Promise<void> {
  if (fromVisitorId === toVisitorId) return
  const db = await openPlazaDb()
  if (!db) return
  try {
    await runTx(db, [DRAFTS, DRAFT_MEDIA], 'readwrite', (tx) => {
      const drafts = tx.objectStore(DRAFTS)
      const media = tx.objectStore(DRAFT_MEDIA)
      const fromReq = drafts.index(BY_VISITOR).getAll(fromVisitorId)
      fromReq.onsuccess = () => {
        const toReq = drafts.index(BY_VISITOR).getAll(toVisitorId)
        toReq.onsuccess = () => {
          const mine = ((toReq.result as unknown[]) ?? [])
            .map((row) => parseDraftRecord(row, toVisitorId))
            .filter((r): r is DraftRecord => r !== null)
          const moved = ((fromReq.result as unknown[]) ?? [])
            .map((row) => parseDraftRecord(row, fromVisitorId))
            .filter((r): r is DraftRecord => r !== null)
            .map((record) => ({ ...record, visitorId: toVisitorId }))
          const keep = new Set(sortDrafts([...mine, ...moved]).slice(0, DRAFTS_MAX).map((record) => record.id))
          for (const record of moved) {
            if (keep.has(record.id)) {
              drafts.put(record)
            } else {
              drafts.delete(record.id)
              for (const key of draftMediaKeys(record)) media.delete(key)
            }
          }
          for (const record of mine) {
            if (keep.has(record.id)) continue
            drafts.delete(record.id)
            for (const key of draftMediaKeys(record)) media.delete(key)
          }
        }
      }
    })
    emitChanged()
  } catch {
    // 迁移失败：游客的草稿留在原处，随后按游客清理
  }
}

/**
 * 某位访客的草稿篇数：null = 本机库用不了（不提供草稿箱）或还没读出来；存、删之后自动重读。
 */
export function useDraftCount(visitorId: string): { available: boolean | null; count: number } {
  const [state, setState] = useState<{ owner: string; available: boolean | null; count: number }>({
    owner: visitorId,
    available: null,
    count: 0,
  })
  useEffect(() => {
    let alive = true
    const read = () => {
      void countDrafts(visitorId).then((count) => {
        if (!alive) return
        setState({ owner: visitorId, available: count !== null, count: count ?? 0 })
      })
    }
    read()
    const off = onDraftsChanged(read)
    return () => {
      alive = false
      off()
    }
  }, [visitorId])
  return state.owner === visitorId ? { available: state.available, count: state.count } : { available: null, count: 0 }
}

/** 草稿列表的缩略图：从 draftMedia 读出来转成对象地址，卸载即释放；读不到为 null（显示占位） */
export function useDraftThumbSrc(key: string | null): string | null {
  const [state, setState] = useState<{ key: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let alive = true
    let url: string | null = null
    void openPlazaDb().then(async (db) => {
      if (!db) return
      try {
        const blob = fromBytes(await runTx<unknown>(db, DRAFT_MEDIA, 'readonly', (tx) => tx.objectStore(DRAFT_MEDIA).get(key)))
        if (!alive) return
        url = blob ? URL.createObjectURL(blob) : null
        setState({ key, url })
      } catch {
        if (alive) setState({ key, url: null })
      }
    })
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [key])
  return key && state?.key === key ? state.url : null
}
