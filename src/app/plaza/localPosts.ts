import { data, restoreLocalPosts, type PostView, type StoredPost } from '@/data'
import { forgetImages, idbKeyOf, rememberImages, toStoredImage } from '@/app/plaza/localMedia'
import { BY_VISITOR, IMAGES, POSTS, openPlazaDb, runTx } from '@/app/plaza/plazaDb'

/**
 * 自己发的帖子刷新后保留（DATA §20.2）：浏览器专属适配文件。
 * createPost 成功后把图片和记录一起落盘；访客就绪后读出并交给 restoreLocalPosts 放回本机 store；deletePost 成功后一起删掉。
 * IndexedDB 不可用时这些都静默跳过：照常发帖，只是刷新后不保留（发帖抽屉里有一句说明）。
 *
 * 多个标签页同时开着也不能丢图，靠两条规矩（都别拆开）：
 * 1. 图片和引用它的记录永远在同一个读写事务里写入或删除，库里不会出现「有图没记录」的中间状态；
 * 2. 孤儿清理的读记录、读图片键、删除也在同一个读写事务里。IndexedDB 让范围重叠的读写事务排队执行，
 *    别的标签页的发帖只会整个落在清理之前或之后，插不进中间。
 */
interface PostRecord {
  id: string
  visitorId: string
  post: StoredPost
}

function toStoredPost(post: PostView): StoredPost {
  const { id, title, text, images, slice, cityId, placeId, createdAt, aspect } = post
  return { id, title, text, images, slice, cityId, placeId, createdAt, aspect }
}

function imageKeysOf(post: Pick<PostView, 'images'>): string[] {
  return post.images.map((image) => idbKeyOf(image.ref)).filter((key): key is string => key !== null)
}

/**
 * 发帖落盘（数据层 createPost 成功之后调用）：图片和记录一个事务写入，要么都在要么都不在。
 * 任何一步失败（转换、写图、写记录）就整体不保留，不会留下有记录没图的帖子。
 * 图片先放进内存缓存，落盘失败这次打开期间也照常能看。写进去了返回 true。
 */
export async function commitLocalPost(
  visitorId: string,
  post: PostView,
  images: readonly { key: string; blob: Blob }[],
): Promise<boolean> {
  rememberImages(images)
  const db = await openPlazaDb()
  if (!db) return false
  const record: PostRecord = { id: post.id, visitorId, post: toStoredPost(post) }
  try {
    // 事务里不能等别的异步操作，先把图片都转成可存的形式
    const stored = await Promise.all(images.map(async ({ key, blob }) => ({ key, value: await toStoredImage(blob) })))
    await runTx(db, [IMAGES, POSTS], 'readwrite', (tx) => {
      const table = tx.objectStore(IMAGES)
      for (const { key, value } of stored) table.put(value, key)
      tx.objectStore(POSTS).put(record)
    })
    return true
  } catch {
    return false
  }
}

/**
 * 删掉一条本机记录和它的图片（数据层删除成功之后调用），同一个事务：记录没删掉时图片也留着，不会留下破图帖。
 * 库不可用（本来就没存）或删干净了返回 true；返回 false = 本机副本还在，刷新后这篇会回来。
 */
export async function removeLocalPost(post: PostView): Promise<boolean> {
  const keys = imageKeysOf(post)
  forgetImages(keys)
  const db = await openPlazaDb()
  if (!db) return true
  try {
    await runTx(db, [IMAGES, POSTS], 'readwrite', (tx) => {
      tx.objectStore(POSTS).delete(post.id)
      const table = tx.objectStore(IMAGES)
      for (const key of keys) table.delete(key)
    })
    return true
  } catch {
    return false
  }
}

async function readRecords(visitorId: string): Promise<StoredPost[]> {
  const db = await openPlazaDb()
  if (!db) return []
  try {
    const rows = await runTx<unknown[]>(db, POSTS, 'readonly', (tx) =>
      tx.objectStore(POSTS).index(BY_VISITOR).getAll(visitorId),
    )
    const posts: StoredPost[] = []
    for (const row of rows ?? []) {
      const record = row as Partial<PostRecord> | null
      if (record && record.visitorId === visitorId && typeof record.post === 'object' && record.post !== null) {
        posts.push(record.post)
      }
    }
    return posts
  } catch {
    return []
  }
}

/**
 * 本机所有帖子记录（不分访客）引用的图片 key：同一台设备换过身份，旧身份的图片也还被它的记录引用着。
 * 只要有一条记录看不懂（格式升级、被改坏）就返回 null：这时说不清哪些图还在用，整轮不清。
 */
function referencedImageKeys(rows: readonly unknown[]): Set<string> | null {
  const keys = new Set<string>()
  for (const row of rows) {
    const images = (row as Partial<PostRecord> | null)?.post?.images as unknown
    if (!Array.isArray(images)) return null
    for (const image of images as unknown[]) {
      const ref = (image as { ref?: unknown } | null)?.ref
      if (typeof ref !== 'string') return null
      const key = idbKeyOf(ref)
      if (key) keys.add(key)
    }
  }
  return keys
}

/**
 * 清掉没有任何帖子记录引用的图片（旧版本发帖中途失败留下的孤儿）。
 * 读记录、读图片键、删除都在同一个读写事务里（见文件头第 2 条）；读不出、看不懂就不清，宁可多占空间。
 */
async function pruneOrphanImages(): Promise<void> {
  const db = await openPlazaDb()
  if (!db) return
  try {
    await runTx(db, [IMAGES, POSTS], 'readwrite', (tx) => {
      const table = tx.objectStore(IMAGES)
      const rows = tx.objectStore(POSTS).getAll()
      rows.onsuccess = () => {
        const referenced = referencedImageKeys(rows.result as unknown[])
        if (!referenced) return
        const stored = table.getAllKeys()
        stored.onsuccess = () => {
          for (const key of stored.result) {
            if (typeof key === 'string' && !referenced.has(key)) table.delete(key)
          }
        }
      }
    })
  } catch {
    // 清不掉只是多占一点空间
  }
}

/**
 * site 模式下，本机 store 里要先有这位访客，restoreLocalPosts 才认（DATA §20.2），否则它静默返回空数组。
 * 目前没有专门的入口，借的是帖子接口的副作用：site 适配器的帖子接口会先把访客补进本机 store，所以随便查一篇即可。
 * 这层隐式依赖只留在这一个函数里。M3.5-4 帖子接口换成站点实现后 getPost 不再补访客，
 * 届时由 backend 提供明确入口（例如 restoreLocalPosts 自己补），这里改成调它。
 */
async function ensureLocalAuthor(visitorId: string, anyPostId: string): Promise<void> {
  await data.getPost(visitorId, anyPostId).catch(() => null)
}

async function restore(visitorId: string): Promise<void> {
  const records = await readRecords(visitorId)
  if (records.length > 0) {
    await ensureLocalAuthor(visitorId, records[0]!.id)
    restoreLocalPosts(visitorId, records)
  }
  await pruneOrphanImages()
}

const restoring = new Map<string, Promise<void>>()

/**
 * 每个访客每次页面加载只恢复一次（外壳进入后就开始，广场页取列表前再等它一下）。
 * 恢复失败不影响使用：最多是刷新前发的帖子这次看不到。
 */
export function restoreLocalPostsOnce(visitorId: string): Promise<void> {
  let pending = restoring.get(visitorId)
  if (!pending) {
    pending = restore(visitorId).catch(() => undefined)
    restoring.set(visitorId, pending)
  }
  return pending
}
