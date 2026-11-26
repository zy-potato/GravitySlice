/**
 * 广场本机库（DATA §20.2、§38.4）：浏览器专属适配文件，以后做 App 时整个替换。
 * IndexedDB 库 gs-plaza，四张表：
 * - images：压缩后的图片 { bytes: ArrayBuffer, type }（不存 Blob，见 localMedia.ts），键 = ref 里 'idb:' 之后那段
 * - posts：自己发的帖子记录 { id, visitorId, post: StoredPost }，按 visitorId 建索引（同一台设备换过身份时互不相干）
 * - drafts（v2）：草稿记录（不含文件本身），按 visitorId 建索引，见 drafts.ts
 * - draftMedia（v2）：草稿里的图片、缩略图、视频与封面帧 { bytes, type }。与 images 分开放：
 *   草稿续写后发布时帖子图片沿用同一个 key，分表才不会被「删草稿」或帖子孤儿清理误伤
 * 打不开（无痕窗口、被禁用、超时）时一律返回 null，调用方照常可用，只是刷新后不保留。
 */
const DB_NAME = 'gs-plaza'
const DB_VERSION = 2
const OPEN_TIMEOUT_MS = 3000

export const IMAGES = 'images'
export const POSTS = 'posts'
export const BY_VISITOR = 'visitorId'
export const DRAFTS = 'drafts'
export const DRAFT_MEDIA = 'draftMedia'

export interface PlazaDbStatus {
  db: IDBDatabase | null
  /** true = 环境本身没有 IndexedDB（本来就不可能存过）；false = 支持但本次打开超时或出错（M3.5-1 N-1） */
  unavailable: boolean
}

let opening: Promise<PlazaDbStatus> | null = null

export function openPlazaDbStatus(): Promise<PlazaDbStatus> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve({ db: null, unavailable: true })
  }
  if (!opening) {
    let failedSync = false
    const attempt: Promise<PlazaDbStatus> = new Promise((resolve) => {
      // 打不开或超时：这次当作打开失败（unavailable: false），且不记住失败，下次调用重新打开
      const forget = () => {
        if (opening === attempt) opening = null
      }
      let request: IDBOpenDBRequest
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION)
      } catch {
        failedSync = true
        resolve({ db: null, unavailable: false })
        return
      }
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        forget()
        resolve({ db: null, unavailable: false })
      }, OPEN_TIMEOUT_MS)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(IMAGES)) db.createObjectStore(IMAGES)
        if (!db.objectStoreNames.contains(POSTS)) {
          db.createObjectStore(POSTS, { keyPath: 'id' }).createIndex(BY_VISITOR, BY_VISITOR)
        }
        if (!db.objectStoreNames.contains(DRAFTS)) {
          db.createObjectStore(DRAFTS, { keyPath: 'id' }).createIndex(BY_VISITOR, BY_VISITOR)
        }
        if (!db.objectStoreNames.contains(DRAFT_MEDIA)) db.createObjectStore(DRAFT_MEDIA)
      }
      request.onsuccess = () => {
        clearTimeout(timer)
        const db = request.result
        // 超时之后才打开的连接没人用，关掉
        if (timedOut) {
          db.close()
          return
        }
        // 连接关了（别的标签页升级库时让路、浏览器自己收回）就忘掉它，下次调用重新打开
        db.onversionchange = () => {
          db.close()
          forget()
        }
        db.onclose = forget
        resolve({ db, unavailable: false })
      }
      request.onerror = () => {
        clearTimeout(timer)
        forget()
        resolve({ db: null, unavailable: false })
      }
    })
    if (!failedSync) opening = attempt
    return attempt
  }
  return opening
}

export function openPlazaDb(): Promise<IDBDatabase | null> {
  return openPlazaDbStatus().then((status) => status.db)
}

/**
 * 一次事务：body 里发出请求，事务完成后 resolve 最后一个请求的结果；任何失败都 reject（调用方决定是否当作不可用）。
 */
export function runTx<T>(
  db: IDBDatabase,
  stores: string | string[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction
    try {
      tx = db.transaction(stores, mode)
    } catch (error) {
      reject(error)
      return
    }
    let request: IDBRequest<T> | void
    try {
      request = body(tx)
    } catch (error) {
      tx.abort()
      reject(error)
      return
    }
    tx.oncomplete = () => resolve(request ? request.result : undefined)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}
