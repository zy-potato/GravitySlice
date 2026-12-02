/**
 * 演示帖与素材清单（DATA §20.3、§20.4，M3.5-1）。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SLICES, store as singleton, type PostView, type SliceKey } from '@/data'
import { DEMO_POST_MEDIA, DEMO_POST_VIDEOS, clearDemoPosts, ensureDemoPosts } from '@/demo'
import { CITIES, PLACES } from '@/lib/places'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const T0 = Date.UTC(2026, 10, 14, 4, 0, 0)
const HOUR = 3_600_000

function setup(now = T0) {
  const store = createRegisteredMemoryStore({ now: () => now })
  store.seed({ visitors: [{ id: 'viewer', ageConfirmedAt: new Date(now).toISOString() }] })
  const list = (viewer = 'viewer', q: Parameters<typeof store.listPosts>[1] = {}) => store.listPosts(viewer, q).items
  return { store, list }
}

describe('ensureDemoPosts（DATA §20.3）', () => {
  it('20 条，全部 isDemo，作者全是演示访客，isMine 假', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const posts = list()
    expect(posts).toHaveLength(20)
    expect(posts.every((p) => p.isDemo && !p.isMine && p.author.isDemo)).toBe(true)
    expect(new Set(posts.map((p) => p.id)).size).toBe(20)
  })

  it('城市分布：16 条在指定城市，4 条在别的城市；cityId 为 null 或不认识时用上海', () => {
    for (const [input, expected] of [['bj', 'bj'], ['sh', 'sh'], ['cd', 'cd'], [null, 'sh'], ['zz', 'sh']] as const) {
      const { store, list } = setup()
      ensureDemoPosts({ cityId: input, now: T0 }, store)
      const posts = list()
      expect(posts.filter((p) => p.cityId === expected), String(input)).toHaveLength(16)
      const others = posts.filter((p) => p.cityId !== expected)
      expect(others, String(input)).toHaveLength(4)
      expect(others.every((p) => p.cityId !== null && CITIES.some((c) => c.id === p.cityId))).toBe(true)
    }
  })

  it('本城 16 条里约一半附内置地点（6–10 条，实际 8），地点属于该城市，placeLabel 与之相符；其余只附城市', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'bj', now: T0 }, store)
    const here = list().filter((p) => p.cityId === 'bj')
    const withPlace = here.filter((p) => p.placeId !== null)
    expect(withPlace.length).toBeGreaterThanOrEqual(6)
    expect(withPlace.length).toBeLessThanOrEqual(10)
    for (const p of withPlace) {
      const place = PLACES.find((x) => x.id === p.placeId)!
      expect(place.cityId).toBe('bj')
      expect(p.placeLabel).toBe(`北京 · ${place.name}`)
    }
    for (const p of here.filter((x) => x.placeId === null)) expect(p.placeLabel).toBe('北京')
    // 外地帖不附地点，只有城市
    for (const p of list().filter((x) => x.cityId !== 'bj')) expect(p.placeId).toBeNull()
  })

  it('原六个切片各至少 2 条，另有 5 条不关联切片（4 条外加 vibe coding 视频帖）', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const posts = list()
    // V1.3-3 新增的第 7 切片「其他」不预置演示帖（演示帖集合不变）
    for (const { key } of SLICES.filter((s) => s.key !== 'other')) {
      expect(posts.filter((p) => p.slice === key).length, key).toBeGreaterThanOrEqual(2)
    }
    expect(posts.filter((p) => p.slice === null)).toHaveLength(5)
    expect(posts.filter((p) => p.slice !== null).every((p) => SLICES.some((s) => s.key === (p.slice as SliceKey)))).toBe(true)
  })

  it('createdAt 都在过去 72 小时内且不晚于 now；likeCount 在 3–480', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    for (const p of list()) {
      const age = T0 - Date.parse(p.createdAt)
      expect(age, p.id).toBeGreaterThan(0)
      expect(age, p.id).toBeLessThanOrEqual(72 * HOUR)
      expect(p.likeCount, p.id).toBeGreaterThanOrEqual(3)
      expect(p.likeCount, p.id).toBeLessThanOrEqual(480)
      expect(Number.isInteger(p.likeCount)).toBe(true)
    }
  })

  it('likeCount 与时间不同序：最新与最热的排序明显不同，点赞数按时间排也既不递增也不递减', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const latest = list('viewer', { sort: 'latest' })
    const hot = list('viewer', { sort: 'hot' })
    expect(hot.map((p) => p.id)).not.toEqual(latest.map((p) => p.id))
    expect(hot.slice(0, 5).map((p) => p.id)).not.toEqual(latest.slice(0, 5).map((p) => p.id))
    const likes = latest.map((p) => p.likeCount)
    expect(likes).not.toEqual([...likes].sort((a, b) => b - a))
    expect(likes).not.toEqual([...likes].sort((a, b) => a - b))
    // 排序正确性：hot 按 likeCount 降序，latest 按 createdAt 降序
    for (let i = 1; i < hot.length; i++) expect(hot[i - 1]!.likeCount).toBeGreaterThanOrEqual(hot[i]!.likeCount)
    for (let i = 1; i < latest.length; i++) expect(latest[i - 1]!.createdAt >= latest[i]!.createdAt).toBe(true)
    // 排序不区分演示与真实：最热前三不全是同一时间段的前三
    expect(new Set(hot.slice(0, 3).map((p) => p.id)).size).toBe(3)
  })

  it('图片数量：至少 3 条纯文字或单图，至少 4 条多图（2–4 张），没有超过 4 张的', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const posts = list()
    const small = posts.filter((p) => p.images.length <= 1)
    const multi = posts.filter((p) => p.images.length >= 2)
    expect(small.length).toBeGreaterThanOrEqual(3)
    expect(multi.length).toBeGreaterThanOrEqual(4)
    expect(multi.every((p) => p.images.length <= 4)).toBe(true)
    expect(posts.every((p) => p.images.length <= 4)).toBe(true)
    expect(posts.filter((p) => p.images.length === 0 && p.text.length > 0).length, '至少 1 条纯文字帖').toBeGreaterThanOrEqual(1)
    // 纯文字帖必须有文字；每条都至少有文字或图
    expect(posts.every((p) => p.text.length > 0 || p.images.length > 0)).toBe(true)
  })

  it('标题（DATA §22.2）：带标题 12 条，每条 ≤20 字且不等于正文第一句；纯文字帖至少 2 条（一条标题加正文、一条只有正文）', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const posts = list()
    expect(posts.every((p) => p.title === null || typeof p.title === 'string')).toBe(true)
    const titled = posts.filter((p) => p.title !== null)
    expect(titled).toHaveLength(12)
    for (const p of titled) {
      expect([...p.title!].length, p.title!).toBeLessThanOrEqual(20)
      expect(p.title, p.title!).toBe(p.title!.trim())
      const first = p.text.split(/[。！？!?\n]/)[0]!.trim()
      expect(p.title, `${p.id} 标题不应等于正文第一句`).not.toBe(first)
      expect(p.title, `${p.id} 标题不应等于正文`).not.toBe(p.text)
    }
    const textOnly = posts.filter((p) => p.images.length === 0 && p.video === null)
    expect(textOnly).toHaveLength(3)
    expect(textOnly.some((p) => p.title !== null && p.text.length > 0), '有标题加正文').toBe(true)
    expect(textOnly.some((p) => p.title === null && p.text.length > 0), '只有正文').toBe(true)
  })

  it('素材：每张图最多用一次，且都在 DEMO_POST_MEDIA 清单里（ref、宽、高完全一致）', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const used = list().flatMap((p) => p.images)
    const refs = used.map((i) => i.ref)
    expect(new Set(refs).size).toBe(refs.length)
    const manifest = Object.values(DEMO_POST_MEDIA)
    for (const image of used) {
      expect(manifest.find((m) => m.ref === image.ref), image.ref).toEqual(image)
      expect(image.ref.startsWith('/demo/plaza/')).toBe(true)
    }
    // 清单自身没有重复 ref
    expect(new Set(manifest.map((m) => m.ref)).size).toBe(manifest.length)
  })

  it('aspect（DATA §21.2）：每条都带合法 aspect；同一条帖子的图宽高比都等于它；带图帖三种比例各至少 3 条', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const posts = list()
    const RATIO = { '3:4': 3 / 4, '1:1': 1, '4:3': 4 / 3 } as const
    for (const p of posts) {
      expect(['3:4', '1:1', '4:3'], p.id).toContain(p.aspect)
      for (const image of p.images) {
        const m = Object.values(DEMO_POST_MEDIA).find((x) => x.ref === image.ref)!
        expect(m.width / m.height, `${p.id} ${image.ref}`).toBeCloseTo(RATIO[p.aspect], 6)
        expect(image.width / image.height, `${p.id} ${image.ref}`).toBeCloseTo(RATIO[p.aspect], 6)
      }
      if (p.images.length === 0 && p.video === null) expect(p.aspect, `${p.id} 纯文字`).toBe('3:4')
    }
    const withImages = posts.filter((p) => p.images.length > 0)
    for (const a of ['3:4', '1:1', '4:3'] as const) {
      expect(withImages.filter((p) => p.aspect === a).length, `带图 ${a}`).toBeGreaterThanOrEqual(3)
    }
    // 实际分布（代码为准）：带图帖竖 5、方 5、横 3，共 13
    expect(['3:4', '1:1', '4:3'].map((a) => withImages.filter((p) => p.aspect === a).length)).toEqual([5, 5, 3])
  })

  it('素材尺寸只有三种：960×1280、1080×1080、1280×960', () => {
    const sizes = new Set(Object.values(DEMO_POST_MEDIA).map((m) => `${m.width}x${m.height}`))
    expect([...sizes].sort()).toEqual(['1080x1080', '1280x960', '960x1280'])
  })

  it('文案：非空、不含手机号或网址式联系方式、不超 1000 字', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    for (const p of list().filter((x) => x.text !== '')) {
      expect([...p.text].length).toBeLessThanOrEqual(1000)
      expect(p.text).not.toMatch(/1[3-9]\d{9}/)
      expect(p.text).not.toMatch(/https?:\/\/|www\.|@\w+|微信|vx|v信|加我/i)
    }
  })

  it('视图里没有坐标字段', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const text = JSON.stringify(list())
    expect(text).not.toMatch(/"(lat|lng|latitude|longitude)"/)
  })

  it('幂等：同城重复调用，帖子 id、内容、数量都不变；返回的登记一致', () => {
    const { store, list } = setup()
    const a = ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const before = JSON.stringify(list())
    const b = ensureDemoPosts({ cityId: 'sh', now: T0 + 5 * HOUR }, store)
    expect(b).toEqual(a)
    expect(JSON.stringify(list())).toBe(before)
    expect(list()).toHaveLength(20)
  })

  it('换城市：先清旧的再建，旧城的演示帖与演示作者都没了，总数仍是 20', () => {
    const { store, list } = setup()
    const sh = ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const bj = ensureDemoPosts({ cityId: 'bj', now: T0 }, store)
    expect(bj.cityId).toBe('bj')
    const posts = list()
    expect(posts).toHaveLength(20)
    expect(posts.filter((p) => p.cityId === 'bj')).toHaveLength(16)
    for (const id of sh.postIds) expect(store.getPost('viewer', id)).toBeNull()
    for (const id of sh.visitorIds) expect(store.getVisitor(id)).toBeNull()
    expect(sh.postIds.some((id) => bj.postIds.includes(id))).toBe(false)
  })

  it('换城市不动真实帖子与真实访客；演示帖作者不能被用来删帖', () => {
    const { store, list } = setup()
    const mine = store.createPost('viewer', { text: '我自己的帖子' })
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    ensureDemoPosts({ cityId: 'gz', now: T0 }, store)
    expect(store.getPost('viewer', mine.id)?.text).toBe('我自己的帖子')
    expect(list().filter((p) => !p.isDemo)).toHaveLength(1)
    const demoPost = list().find((p) => p.isDemo)!
    expect(() => store.deletePost('viewer', demoPost.id)).toThrow(/不存在/)
    // 演示作者本人也删不掉自己的演示帖
    expect(() => store.deletePost(demoPost.author.id, demoPost.id)).toThrow(/不存在/)
    expect(store.getPost('viewer', demoPost.id)).not.toBeNull()
  })

  it('同一城市在不同 store 里生成的内容一致（确定性）', () => {
    const a = setup()
    const b = setup()
    ensureDemoPosts({ cityId: 'hz', now: T0 }, a.store)
    ensureDemoPosts({ cityId: 'hz', now: T0 }, b.store)
    const strip = (posts: PostView[]) => posts.map((p) => ({ ...p, author: { ...p.author } }))
    expect(strip(a.list())).toEqual(strip(b.list()))
  })

  it('不传 now 时取数据层时钟，时间仍在 72 小时内', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh' }, store)
    for (const p of list()) expect(T0 - Date.parse(p.createdAt)).toBeLessThanOrEqual(72 * HOUR)
  })

  it('每个城市都能生成 20 条', () => {
    for (const city of CITIES) {
      const { store, list } = setup()
      ensureDemoPosts({ cityId: city.id, now: T0 }, store)
      expect(list(), city.id).toHaveLength(20)
      expect(list().filter((p) => p.cityId === city.id), city.id).toHaveLength(16)
    }
  })

  it('拉黑某个演示作者后，他的演示帖对我不可见', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const author = list()[0]!.author.id
    const total = list().length
    const byAuthor = list().filter((p) => p.author.id === author).length
    store.block('viewer', author)
    expect(list()).toHaveLength(total - byAuthor)
  })
})

describe('ensureDemoPosts 不传 store：用默认 store', () => {
  it('写进 @/data 的默认单例，clearDemoPosts() 同样默认清它', () => {
    const viewer = 'dp-default-viewer'
    singleton.ensureVisitor({ id: viewer, ageConfirmedAt: new Date().toISOString() })
    try {
      const res = ensureDemoPosts({ cityId: 'sh' })
      const posts = singleton.listPosts(viewer).items.filter((p) => p.isDemo)
      expect(posts).toHaveLength(20)
      expect(res.postIds.every((id) => singleton.getPost(viewer, id) !== null)).toBe(true)
      clearDemoPosts()
      expect(singleton.listPosts(viewer).items.filter((p) => p.isDemo)).toEqual([])
    } finally {
      clearDemoPosts()
      singleton.prune({ visitorIds: [viewer] })
    }
  })
})

describe('clearDemoPosts', () => {
  it('清掉演示帖与演示作者，真实帖子保留；没有演示帖时调用不报错；清后可重新生成', () => {
    const { store, list } = setup()
    expect(() => clearDemoPosts(store)).not.toThrow()
    const mine = store.createPost('viewer', { text: '保留' })
    const res = ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    clearDemoPosts(store)
    expect(list().map((p) => p.id)).toEqual([mine.id])
    for (const id of res.visitorIds) expect(store.getVisitor(id)).toBeNull()
    clearDemoPosts(store)
    expect(list()).toHaveLength(1)
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    expect(list()).toHaveLength(21)
  })
})

describe('演示视频帖（DATA §24.1）', () => {
  const EXPECTED = [
    { key: 'walkDusk', name: 'walk-dusk', width: 720, height: 1280, seconds: 6, aspect: '3:4', slice: 'fresh-air', focalX: 0.5 },
    { key: 'coffeePour', name: 'coffee-pour', width: 720, height: 960, seconds: 6, aspect: '3:4', slice: 'coffee', focalX: 0.5 },
    { key: 'basketballShot', name: 'basketball-shot', width: 1280, height: 720, seconds: 5, aspect: '4:3', slice: 'basketball', focalX: 0.78 },
    { key: 'vibecodingTyping', name: 'vibecoding-typing', width: 720, height: 720, seconds: 8, aspect: '1:1', slice: null, focalX: 0.5 },
  ] as const
  const SAFE = /^\/demo\/plaza\/[a-z0-9-]+\.(mp4|webp)$/

  it('清单字段与 §24.1 表一致', () => {
    expect(Object.keys(DEMO_POST_VIDEOS).sort()).toEqual(EXPECTED.map((e) => e.key).sort())
    for (const e of EXPECTED) {
      expect(DEMO_POST_VIDEOS[e.key], e.key).toEqual({
        ref: `/demo/plaza/${e.name}.mp4`,
        posterRef: `/demo/plaza/${e.name}-poster.webp`,
        width: e.width,
        height: e.height,
        durationMs: e.seconds * 1000,
        focalX: e.focalX,
        focalY: 0.5,
      })
    }
  })

  it('4 条视频帖：video 非空、images 为空、isDemo、aspect 与切片对得上，ref 与 posterRef 过白名单；其余 16 条 video 为 null', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const posts = list()
    const videos = posts.filter((p) => p.video !== null)
    expect(videos).toHaveLength(4)
    expect(posts.filter((p) => p.video === null)).toHaveLength(16)
    for (const e of EXPECTED) {
      const post = videos.find((p) => p.video!.ref === `/demo/plaza/${e.name}.mp4`)
      expect(post, e.name).toBeDefined()
      expect(post!.video).toEqual(DEMO_POST_VIDEOS[e.key])
      expect(post!.images, e.name).toEqual([])
      expect(post!.isDemo && post!.author.isDemo && !post!.isMine, e.name).toBe(true)
      expect(post!.aspect, e.name).toBe(e.aspect)
      expect(post!.slice, e.name).toBe(e.slice)
      expect(post!.title, e.name).not.toBeNull()
      expect(post!.text.length, e.name).toBeGreaterThan(0)
      expect(post!.video!.ref, e.name).toMatch(SAFE)
      expect(post!.video!.posterRef, e.name).toMatch(SAFE)
    }
    // 每段视频只用一次
    expect(new Set(videos.map((p) => p.video!.ref)).size).toBe(4)
    expect(JSON.stringify(videos)).not.toMatch(/"(lat|lng|latitude|longitude)"/)
  })

  it('「最新」「最热」两种排序里视频帖都不相邻', () => {
    const { store, list } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    for (const sort of ['latest', 'hot'] as const) {
      const flags = list('viewer', { sort }).map((p) => p.video !== null)
      expect(flags.filter(Boolean), sort).toHaveLength(4)
      for (let i = 1; i < flags.length; i++) expect(flags[i - 1] && flags[i], `${sort} 第 ${i} 与 ${i + 1} 条相邻`).toBe(false)
    }
  })

  it('post-media.ts 不再含 5 个闲置素材', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'demo', 'post-media.ts'), 'utf8')
    for (const gone of ['coffee-3.webp', 'badminton-2.webp', 'city-2.webp', 'ai-study-2.svg', 'vibecoding-1.svg']) {
      expect(src, gone).not.toContain(gone)
    }
    const refs = Object.values(DEMO_POST_MEDIA).map((m) => m.ref)
    for (const gone of ['coffee-3', 'badminton-2', 'city-2', 'ai-study-2', 'vibecoding-1']) {
      expect(refs.some((r) => r.includes(`/${gone}.`)), gone).toBe(false)
    }
  })
})

// ---- 素材文件（DATA §20.4）：frontend 产出 public/demo/plaza/；缺文件即红，如实报告 ----
const PLAZA_DIR = join(process.cwd(), 'public', 'demo', 'plaza')
const fileOf = (ref: string) => join(process.cwd(), 'public', ref)

/** 读 WebP 文件头的像素宽高：VP8（有损）、VP8L（无损）、VP8X（扩展） */
function webpSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null
  const kind = buf.toString('ascii', 12, 16)
  if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
  if (kind === 'VP8L') {
    const b = buf.readUInt32LE(21)
    return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
  }
  if (kind === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 }
  return null
}

function svgSize(text: string): { width: number; height: number } | null {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0]
  if (!root) return null
  const viewBox = /viewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(root)
  if (viewBox) return { width: Number(viewBox[3]), height: Number(viewBox[4]) }
  const w = /\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(root)
  const h = /\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(root)
  return w && h ? { width: Number(w[1]), height: Number(h[1]) } : null
}

describe('演示素材文件（public/demo/plaza，DATA §20.4、§24.1）', () => {
  const entries = Object.entries(DEMO_POST_MEDIA)
  const manifestFiles = () => [
    ...entries.map(([, m]) => m.ref.replace('/demo/plaza/', '')),
    ...Object.values(DEMO_POST_VIDEOS).flatMap((v) => [v.ref, v.posterRef].map((r) => r.replace('/demo/plaza/', ''))),
  ]

  it('清单里的每个文件都存在', () => {
    const missing = entries.filter(([, m]) => !existsSync(fileOf(m.ref))).map(([k, m]) => `${k}: ${m.ref}`)
    expect(missing, `缺 ${missing.length} 个文件`).toEqual([])
  })

  it('单张 ≤220KB，合计 ≤4MB', () => {
    const sizes = entries.map(([k, m]) => ({ k, bytes: existsSync(fileOf(m.ref)) ? statSync(fileOf(m.ref)).size : -1 }))
    const missing = sizes.filter((s) => s.bytes < 0).map((s) => s.k)
    expect(missing, '文件缺失，无法量体积').toEqual([])
    const big = sizes.filter((s) => s.bytes > 220 * 1024).map((s) => `${s.k} ${(s.bytes / 1024).toFixed(0)}KB`)
    expect(big, '超过 220KB').toEqual([])
    expect(sizes.reduce((sum, s) => sum + s.bytes, 0)).toBeLessThanOrEqual(4 * 1024 * 1024)
  })

  it('WebP 的像素尺寸与清单一致（读文件头），SVG 的 viewBox 或宽高与清单一致', () => {
    const wrong: string[] = []
    for (const [key, m] of entries) {
      const file = fileOf(m.ref)
      if (!existsSync(file)) {
        wrong.push(`${key}: 文件缺失`)
        continue
      }
      if (m.ref.endsWith('.webp')) {
        const size = webpSize(readFileSync(file))
        if (!size) wrong.push(`${key}: 不是有效的 WebP`)
        else if (size.width !== m.width || size.height !== m.height) wrong.push(`${key}: 实际 ${size.width}×${size.height}，清单 ${m.width}×${m.height}`)
      } else if (m.ref.endsWith('.svg')) {
        const size = svgSize(readFileSync(file, 'utf8'))
        if (!size) wrong.push(`${key}: SVG 没有 viewBox 或宽高`)
        else if (size.width !== m.width || size.height !== m.height) wrong.push(`${key}: SVG ${size.width}×${size.height}，清单 ${m.width}×${m.height}`)
      } else wrong.push(`${key}: 扩展名不是 webp 或 svg`)
    }
    expect(wrong).toEqual([])
  })

  it('目录里没有清单之外的多余文件（避免体积悄悄变大）', () => {
    if (!existsSync(PLAZA_DIR)) return expect(existsSync(PLAZA_DIR), 'public/demo/plaza 目录不存在').toBe(true)
    const listed = new Set(manifestFiles())
    const extra = readdirSync(PLAZA_DIR).filter((f) => !listed.has(f) && !f.startsWith('.'))
    expect(extra).toEqual([])
  })

  it('清单里每个文件（图片、视频、封面帧）都在目录里，目录文件与清单一一对应', () => {
    const missing = manifestFiles().filter((f) => !existsSync(join(PLAZA_DIR, f)))
    expect(missing, `缺 ${missing.length} 个文件`).toEqual([])
    const onDisk = readdirSync(PLAZA_DIR).filter((f) => !f.startsWith('.')).sort()
    expect(onDisk).toEqual([...manifestFiles()].sort())
  })

  it('演示媒体合计 ≤15MB，4 个视频合计 ≤6MB 且单个 ≤1.5MB', () => {
    const size = (f: string) => (existsSync(join(PLAZA_DIR, f)) ? statSync(join(PLAZA_DIR, f)).size : 0)
    const total = manifestFiles().reduce((sum, f) => sum + size(f), 0)
    expect(total).toBeLessThanOrEqual(15 * 1024 * 1024)
    const videoSizes = Object.values(DEMO_POST_VIDEOS).map((v) => size(v.ref.replace('/demo/plaza/', '')))
    for (const b of videoSizes) expect(b).toBeLessThanOrEqual(1.5 * 1024 * 1024)
    expect(videoSizes.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(6 * 1024 * 1024)
  })

  it('视频封面帧是 WebP，像素与视频一致', () => {
    const wrong: string[] = []
    for (const [key, v] of Object.entries(DEMO_POST_VIDEOS)) {
      const file = fileOf(v.posterRef)
      if (!existsSync(file)) {
        wrong.push(`${key}: 封面缺失`)
        continue
      }
      const size = webpSize(readFileSync(file))
      if (!size) wrong.push(`${key}: 不是有效的 WebP`)
      else if (size.width !== v.width || size.height !== v.height) wrong.push(`${key}: 封面 ${size.width}×${size.height}，视频 ${v.width}×${v.height}`)
    }
    expect(wrong).toEqual([])
  })
})

describe('演示帖时间对齐到整点（DATA §26.3）', () => {
  afterEach(() => vi.useRealTimers())

  it('同一小时内两次重建，各帖 createdAt 完全相同；跨小时则不同', () => {
    vi.useFakeTimers()
    const snap = (iso: string): string => {
      vi.setSystemTime(new Date(iso))
      const store = createRegisteredMemoryStore()
      store.seed({ visitors: [{ id: 'v', ageConfirmedAt: iso }] })
      ensureDemoPosts({ cityId: 'sh' }, store)
      return store.listPosts('v').items.map((p) => p.createdAt).join()
    }
    expect(snap('2026-11-17T10:05:00Z')).toBe(snap('2026-11-17T10:55:00Z'))
    expect(snap('2026-11-17T10:05:00Z')).not.toBe(snap('2026-11-17T11:05:00Z'))
  })
})
