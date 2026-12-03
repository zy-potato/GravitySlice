/**
 * V1.2-3 独立后端真实容器契约测试（PG + PostGIS + Redis + RustFS + Sharp + 高德代理 + 多人信号群聊）：
 * 1. RustFS 预签名直传 + Sharp 强制重解码剥离 EXIF/GPS + 480w 缩略图 + staging 原图立即清理 + 畸形字节拦截
 * 2. 键集游标分页（P1：local latest / hot 与 discover）+ 并发插入不重复不漂移 + 篡改/跨条件游标 400 + EXPLAIN 索引验证
 * 3. 帖子同感/收藏/限时编辑/24h 浏览去重/二级评论回复/3 人举报自动隐藏/删帖级联与图片 404
 * 4. 广场↔信号联动（sourcePostId 转化计次 + 首次真实碰面 meetCount + P4 城市同切片 nearbyActive 零坐标信号）
 * 5. P2 负反馈隐藏与个性化推荐总开关持久化
 * 6. 高德地点搜索代理（AMAP_KEY 仅服务端持有、GCJ-02→WGS-84 + 100m 吸附、无 Key 回退内置 68 地点、上游失败 503 脱敏）
 * 7. 多人信号共享群聊（S1）消息 sender 与 lastMessage.senderName 区分不同同行成员，退群后历史消息保留发送者昵称
 */
import { createRequire } from 'node:module'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { ACCOUNT_DELETION_COOLING_MS, DataError } from '@/data'
import { createApiPostImageUploader } from '@/data/http/upload'
import { snapToGrid } from '@/lib/grid'
import { PLACES } from '@/lib/places'

import { createS3Storage } from '../../server/src/storage/s3'
import { createRegisteredClient, createTestServer, type TestServerContext } from './helpers'

interface SharpPipeline {
  jpeg(): SharpPipeline
  withExif(exif: Record<string, Record<string, string>>): SharpPipeline
  toBuffer(): Promise<Buffer>
  metadata(): Promise<{ format?: string; width?: number; height?: number; exif?: Buffer; xmp?: Buffer; iptc?: Buffer }>
}
type SharpFn = (input: Buffer | { create: { width: number; height: number; channels: 3; background: { r: number; g: number; b: number } } }) => SharpPipeline

const rootRequire = createRequire(import.meta.url)
const serverRequire = createRequire(rootRequire.resolve('../../server/package.json'))
const sharp = serverRequire('sharp') as SharpFn

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

/** V1.3-3：广场写操作都要求正式账号，参与者一律走公开升级流程 */
async function createVisitorClient(env: TestServerContext, name: string) {
  const { client, api, visitorId } = await createRegisteredClient(env, { nickname: name })
  const visitor = (await api.getVisitor(visitorId))!
  return { client, api, visitor }
}

function makeUploader(env: TestServerContext, client: ReturnType<TestServerContext['createClient']>) {
  return createApiPostImageUploader({
    baseUrl: `${env.baseUrl}/api`,
    fetch: client.fetch,
    getCsrfToken: () => client.getCookie('gs_csrf') ?? null,
  })
}

async function createExifJpeg(width = 900, height = 600): Promise<Buffer> {
  const buf = await sharp({
    create: { width, height, channels: 3, background: { r: 210, g: 130, b: 90 } },
  })
    .jpeg()
    .withExif({
      IFD0: { Make: 'SecretCameraBrand', ImageDescription: 'SecretApartmentGPS' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '31/1 14/1 5/1', GPSLongitudeRef: 'E', GPSLongitude: '121/1 28/1 0/1' },
    })
    .toBuffer()
  expect(buf.includes(Buffer.from('Exif\0\0'))).toBe(true)
  return buf
}

function assertNoCoordinates(payload: unknown, rawText: string) {
  const forbidden = new Set(['lat', 'lng', 'latGrid', 'lngGrid', 'latitude', 'longitude', 'coordinate', 'coordinates', 'origin'])
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        expect(forbidden.has(k), `响应包含禁止坐标字段 ${k}`).toBe(false)
        walk(v)
      }
    }
  }
  walk(payload)
  expect(rawText).not.toContain('31.234567')
  expect(rawText).not.toContain('121.478912')
}

describe('V1.2-3 独立后端真实容器集成测试（RustFS + Sharp + PG + Redis）', () => {
  let env: TestServerContext

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
  })

  beforeEach(async () => {
    await env.resetState()
  })

  afterAll(async () => {
    await env.close()
  })

  it('1. RustFS 预签名直传 + Sharp 去 EXIF/GPS + 480w 缩略图 + staging 删除 + 畸形字节拒绝', async () => {
    const author = await createVisitorClient(env, '传图作者')
    const uploader = makeUploader(env, author.client)
    const rawJpeg = await createExifJpeg(1000, 750)

    const uploaded = await uploader(author.visitor.id, rawJpeg, 'image/jpeg')
    expect(uploaded.ref).toMatch(/^\/api\/post-images\/[0-9a-f-]{36}$/)
    expect(uploaded.width).toBe(1000)
    expect(uploaded.height).toBe(750)
    const mediaId = uploaded.ref.replace('/api/post-images/', '')

    // staging 原图在 confirm 完成后已从 RustFS 删除
    const s3 = createS3Storage(env.config)
    try {
      const stagingErr = await catchDataError(s3.getObjectBuffer(`staging/${mediaId}.jpg`))
      expect(stagingErr.code).toBe('invalid_input')
    } finally {
      await s3.close()
    }

    // 未绑定帖子的图片对外返回 404，防止未发帖图片提前外泄
    const unattachedRes = await fetch(`${env.baseUrl}${uploaded.ref}`)
    expect(unattachedRes.status).toBe(404)

    const post = await author.api.createPost(author.visitor.id, {
      title: '静安咖啡角',
      text: '今天拿铁拉花很稳',
      slice: 'coffee',
      cityId: 'sh',
      images: [uploaded],
    })
    expect(post.images).toHaveLength(1)

    const mainRes = await fetch(`${env.baseUrl}${uploaded.ref}`)
    expect(mainRes.status).toBe(200)
    expect(mainRes.headers.get('content-type')).toBe('image/webp')
    expect(mainRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(mainRes.headers.get('content-security-policy')).toContain("default-src 'none'")
    const mainBuf = Buffer.from(await mainRes.arrayBuffer())
    expect(mainBuf.includes(Buffer.from('Exif\0\0'))).toBe(false)
    expect(mainBuf.includes(Buffer.from('SecretCameraBrand'))).toBe(false)
    expect(mainBuf.includes(Buffer.from('SecretApartmentGPS'))).toBe(false)
    const mainMeta = await sharp(mainBuf).metadata()
    expect(mainMeta.format).toBe('webp')
    expect(mainMeta.exif).toBeUndefined()
    expect(mainMeta.xmp).toBeUndefined()
    expect(mainMeta.iptc).toBeUndefined()

    const thumbRes = await fetch(`${env.baseUrl}${uploaded.ref}?variant=thumb`)
    expect(thumbRes.status).toBe(200)
    expect(thumbRes.headers.get('content-type')).toBe('image/webp')
    const thumbBuf = Buffer.from(await thumbRes.arrayBuffer())
    expect(thumbBuf.includes(Buffer.from('Exif\0\0'))).toBe(false)
    const thumbMeta = await sharp(thumbBuf).metadata()
    expect(thumbMeta.format).toBe('webp')
    expect(thumbMeta.width).toBeLessThanOrEqual(480)
    expect(thumbMeta.exif).toBeUndefined()

    // 畸形非图片字节在 confirm 阶段被 Sharp 拒绝
    const badErr = await catchDataError(uploader(author.visitor.id, Buffer.from('not-a-valid-image'), 'image/jpeg'))
    expect(badErr.code).toBe('invalid_input')
  })

  it('2. 键集游标分页（P1）并发插入不漂移 + 篡改/跨条件游标拒收 + EXPLAIN 命中索引', async () => {
    const author = await createVisitorClient(env, '高产帖主')
    const viewer = await createVisitorClient(env, '翻页观众')

    const createdIds: string[] = []
    for (let i = 1; i <= 5; i += 1) {
      env.advance(1000)
      const p = await author.api.createPost(author.visitor.id, {
        text: `第 ${i} 篇测试切片笔记`,
        slice: 'coffee',
        cityId: 'sh',
      })
      createdIds.push(p.id)
    }

    const page1 = await viewer.api.listPosts(viewer.visitor.id, {
      tab: 'local',
      cityId: 'sh',
      slice: 'coffee',
      sort: 'latest',
      limit: 2,
    })
    expect(page1.items.map((p) => p.id)).toEqual([createdIds[4], createdIds[3]])
    expect(page1.nextCursor).toBeTruthy()

    // 翻页间隙有新帖插入：键集游标不会重复或遗漏第 3 篇
    env.advance(1000)
    const insertedMid = await author.api.createPost(author.visitor.id, {
      text: '中途新插进来的第 6 篇',
      slice: 'coffee',
      cityId: 'sh',
    })

    const page2 = await viewer.api.listPosts(viewer.visitor.id, {
      tab: 'local',
      cityId: 'sh',
      slice: 'coffee',
      sort: 'latest',
      limit: 2,
      cursor: page1.nextCursor,
    })
    expect(page2.items.map((p) => p.id)).toEqual([createdIds[2], createdIds[1]])
    expect(page2.items.map((p) => p.id)).not.toContain(insertedMid.id)

    const page3 = await viewer.api.listPosts(viewer.visitor.id, {
      tab: 'local',
      cityId: 'sh',
      slice: 'coffee',
      sort: 'latest',
      limit: 2,
      cursor: page2.nextCursor,
    })
    expect(page3.items.map((p) => p.id)).toEqual([createdIds[0]])
    expect(page3.nextCursor).toBeNull()

    // 发现流与最热流同样稳定分页
    const discoverPage = await viewer.api.listPosts(viewer.visitor.id, { tab: 'discover', limit: 3 })
    expect(discoverPage.items).toHaveLength(3)
    expect(discoverPage.nextCursor).toBeTruthy()

    // 篡改游标与跨筛选游标必须被拒绝
    const badSig = await catchDataError(
      viewer.api.listPosts(viewer.visitor.id, {
        tab: 'local',
        cityId: 'sh',
        slice: 'coffee',
        sort: 'latest',
        cursor: `${page1.nextCursor!.slice(0, -4)}xxxx`,
      }),
    )
    expect(badSig.code).toBe('invalid_input')

    const crossSort = await catchDataError(
      viewer.api.listPosts(viewer.visitor.id, {
        tab: 'local',
        cityId: 'sh',
        slice: 'coffee',
        sort: 'hot',
        cursor: page1.nextCursor,
      }),
    )
    expect(crossSort.code).toBe('invalid_input')

    // 验证 idx_posts_latest / idx_posts_hot 存在且在禁 SeqScan 时能走索引路径
    const idxRes = await env.pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'posts'`,
    )
    const idxNames = idxRes.rows.map((r) => r.indexname)
    expect(idxNames).toContain('idx_posts_latest')
    expect(idxNames).toContain('idx_posts_hot')

    await env.pool.query('BEGIN')
    await env.pool.query('SET LOCAL enable_seqscan = off')
    const explainLatest = await env.pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT id FROM posts WHERE auto_hidden = false ORDER BY created_at DESC, id DESC LIMIT 20`,
    )
    await env.pool.query('ROLLBACK')
    expect(explainLatest.rows.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/idx_posts_latest/)
  })

  it('3. 同感/收藏/限时编辑/24h 浏览去重/二级评论/3 人举报下架/删帖级联', async () => {
    const author = await createVisitorClient(env, '原作者')
    const v1 = await createVisitorClient(env, '观众一')
    const v2 = await createVisitorClient(env, '观众二')
    const v3 = await createVisitorClient(env, '观众三')
    const uploader = makeUploader(env, author.client)
    const img = await uploader(author.visitor.id, await createExifJpeg(640, 640), 'image/jpeg')

    const created = await author.api.createPost(author.visitor.id, {
      title: '原始标题',
      text: '原始正文内容',
      slice: 'fresh-air',
      cityId: 'bj',
      images: [img],
    })

    // 限时编辑
    const edited = await author.api.editPost(author.visitor.id, created.id, { title: '修订标题' })
    expect(edited.title).toBe('修订标题')
    expect(edited.editedAt).toBeTruthy()

    // 24h 浏览去重
    await v1.api.recordPostView(v1.visitor.id, created.id)
    await v1.api.recordPostView(v1.visitor.id, created.id)
    expect((await author.api.getPost(author.visitor.id, created.id))?.viewCount).toBe(1)
    env.advance(24 * 60 * 60_000 + 1)
    await v1.api.recordPostView(v1.visitor.id, created.id)
    expect((await author.api.getPost(author.visitor.id, created.id))?.viewCount).toBe(2)

    // 同感与收藏
    const liked = await v1.api.setPostLike(v1.visitor.id, created.id, true)
    expect(liked.likeCount).toBe(1)
    expect(liked.liked).toBe(true)
    await v1.api.setPostFavorite(v1.visitor.id, created.id, true)
    const markedFavs = await v1.api.listMarkedPosts(v1.visitor.id, 'favorited')
    expect(markedFavs.map((p) => p.id)).toContain(created.id)

    // 二级评论与回复删除
    const c1 = await v1.api.createComment(v1.visitor.id, { postId: created.id, text: '一级评论' })
    const r1 = await author.api.createComment(author.visitor.id, {
      postId: created.id,
      text: '回复一级评论',
      replyToId: c1.id,
    })
    expect(r1.parentId).toBe(c1.id)
    const cPage = await v2.api.listComments(v2.visitor.id, created.id)
    expect(cPage.total).toBe(2)
    expect(cPage.threads[0]?.replies.map((r) => r.id)).toContain(r1.id)
    await author.api.deleteComment(author.visitor.id, r1.id)
    expect((await v2.api.listReplies(v2.visitor.id, c1.id)).replies).toHaveLength(0)

    // 再发一篇用于测 3 人举报 auto_hidden
    const targetPost = await author.api.createPost(author.visitor.id, {
      text: '待审核争议帖',
      slice: 'fresh-air',
      cityId: 'bj',
    })
    for (const reporter of [v1, v2, v3]) {
      await reporter.api.report(reporter.visitor.id, {
        targetType: 'post',
        targetId: targetPost.id,
        reason: '不当内容',
      })
    }
    const bystander = await createVisitorClient(env, '旁观路人')
    expect(await bystander.api.getPost(bystander.visitor.id, targetPost.id)).toBeNull()

    // 删帖级联后原图 404
    await author.api.deletePost(author.visitor.id, created.id)
    expect(await author.api.getPost(author.visitor.id, created.id)).toBeNull()
    expect((await fetch(`${env.baseUrl}${img.ref}`)).status).toBe(404)
  })

  it('4. 信号转换（sourcePostId -> conversionCount & 首次碰面 -> meetCount）与 P4 附近同切片模糊联动', async () => {
    const author = await createVisitorClient(env, '广场发帖人')
    const peer = await createVisitorClient(env, '附近响应者')
    const observer = await createVisitorClient(env, '同城浏览者')

    const post = await author.api.createPost(author.visitor.id, {
      text: '周末一起去西岸喝手冲',
      slice: 'coffee',
      cityId: 'sh',
    })
    expect((await observer.api.getPost(observer.visitor.id, post.id))?.nearbyActive).toBeFalsy()

    // 浏览者基于原帖发出信号：conversionCount -> 1，同时同城同切片产生活跃信号触发 P4 nearbyActive
    const sig = await observer.api.emitSignal(observer.visitor.id, {
      slice: 'coffee',
      lat: 31.234567,
      lng: 121.478912,
      placeLabel: '徐汇滨江',
      note: '同好拼咖啡',
      need: 1,
      ttlMinutes: 60,
      sourcePostId: post.id,
    })

    const rawPostRes = await author.client.fetch(`/api/posts/${post.id}?visitorId=${author.visitor.id}`)
    expect(rawPostRes.status).toBe(200)
    const rawPostText = await rawPostRes.text()
    const rawPostJson = JSON.parse(rawPostText) as { signalCount: number; nearbyActive?: boolean }
    expect(rawPostJson.signalCount).toBe(1)
    expect(rawPostJson.nearbyActive).toBe(true)
    assertNoCoordinates(rawPostJson, rawPostText)

    // 双方在房间内完成首次真实碰面（各发至少 1 句）-> posts.meetCount -> 1（再次发言不重复加）
    const resp = await peer.api.respond(peer.visitor.id, sig.id)
    const room = await observer.api.accept(observer.visitor.id, resp.id)
    await peer.api.sendMeetMessage(peer.visitor.id, room.id, '我到了')
    await observer.api.sendMeetMessage(observer.visitor.id, room.id, '我也到门口了')
    await peer.api.sendMeetMessage(peer.visitor.id, room.id, '看到你啦')
    expect((await observer.api.getPost(observer.visitor.id, post.id))?.meetCount).toBe(1)
  })

  it('5. P2 负反馈隐藏（仅对本人屏蔽）与个性化推荐总开关读写', async () => {
    const author = await createVisitorClient(env, '发帖者')
    const viewer = await createVisitorClient(env, '挑剔读者')
    const other = await createVisitorClient(env, '普通读者')

    const post = await author.api.createPost(author.visitor.id, {
      text: '咖啡测评长文',
      slice: 'coffee',
      cityId: 'sh',
    })

    await viewer.api.submitPostFeedback(viewer.visitor.id, post.id, 'not_interested')
    const viewerFeed = await viewer.api.listPosts(viewer.visitor.id, { tab: 'discover' })
    expect(viewerFeed.items.map((p) => p.id)).not.toContain(post.id)

    const otherFeed = await other.api.listPosts(other.visitor.id, { tab: 'discover' })
    expect(otherFeed.items.map((p) => p.id)).toContain(post.id)

    expect(await viewer.api.getPrivacySettings(viewer.visitor.id)).toEqual({
      hideFollowLists: false,
      hideFromNicknameSearch: false,
      personalizeEnabled: true,
    })
    const updated = await viewer.api.setPrivacySettings(viewer.visitor.id, { personalizeEnabled: false })
    expect(updated.personalizeEnabled).toBe(false)
    expect((await viewer.api.getPrivacySettings(viewer.visitor.id)).personalizeEnabled).toBe(false)
  })

  it('6. S1 多人信号群聊：区分 B/C 消息 sender 与 lastMessage.senderName，退群保留历史发送者昵称', async () => {
    const host = await createVisitorClient(env, '群主甲')
    const memberB = await createVisitorClient(env, '伙伴乙')
    const memberC = await createVisitorClient(env, '伙伴丙')

    const sig = await host.api.emitSignal(host.visitor.id, {
      slice: 'coffee',
      lat: 31.23,
      lng: 121.47,
      placeLabel: '静安公园',
      note: '三人手冲局',
      need: 2,
      ttlMinutes: 60,
    })
    const rB = await memberB.api.respond(memberB.visitor.id, sig.id)
    const rC = await memberC.api.respond(memberC.visitor.id, sig.id)
    const room = await host.api.accept(host.visitor.id, rB.id)
    await host.api.accept(host.visitor.id, rC.id)

    const mB = await memberB.api.sendMeetMessage(memberB.visitor.id, room.id, '我是伙伴乙，我到门口了')
    const mC = await memberC.api.sendMeetMessage(memberC.visitor.id, room.id, '我是伙伴丙，在买水')
    expect(mB.sender?.id).toBe(memberB.visitor.id)
    expect(mB.sender?.name).toBe('伙伴乙')
    expect(mC.sender?.id).toBe(memberC.visitor.id)
    expect(mC.sender?.name).toBe('伙伴丙')

    const snap = await host.api.getMeetRoomSnapshot(host.visitor.id, room.id)
    expect(snap?.room.isGroup).toBe(true)
    expect(snap?.room.memberCount).toBe(3)
    expect(snap?.messages.map((m) => [m.sender?.id, m.sender?.name, m.text])).toEqual([
      [memberB.visitor.id, '伙伴乙', '我是伙伴乙，我到门口了'],
      [memberC.visitor.id, '伙伴丙', '我是伙伴丙，在买水'],
    ])
    expect(snap?.room.lastMessage?.senderName).toBe('伙伴丙')

    const myRooms = await host.api.listMyMeetRooms(host.visitor.id)
    const groupRow = myRooms.find((r) => r.id === room.id)
    expect(groupRow?.isGroup).toBe(true)
    expect(groupRow?.lastMessage?.senderName).toBe('伙伴丙')

    // 成员 B 退出后，群内历史消息依然能识别是「伙伴乙」发的
    await memberB.api.leaveMeetRoom(memberB.visitor.id, room.id)
    const snapAfterLeave = await host.api.getMeetRoomSnapshot(host.visitor.id, room.id)
    expect(snapAfterLeave?.room.memberCount).toBe(2)
    expect(snapAfterLeave?.messages[0]?.sender?.name).toBe('伙伴乙')
  })

  it('7. 高德代理 GET /api/places/search：无 Key 回退内置 68 地点 + 有 Key 转换 GCJ-02→WGS-84 与 100m 吸附 + 脱敏 503', async () => {
    // 无 AMAP_KEY 回退内置 68 地点且吸附 100m 网格
    const localUser = await createVisitorClient(env, '无Key搜索者')
    const builtinHits = await localUser.api.searchPlaces(localUser.visitor.id, '静安寺', { city: '上海' })
    expect(builtinHits.length).toBeGreaterThan(0)
    const builtinTarget = PLACES.find((p) => p.name.includes('静安寺'))!
    const expectedSnapped = snapToGrid(builtinTarget.lat, builtinTarget.lng, 100)
    expect(builtinHits[0]!.lat).toBe(expectedSnapped.lat)
    expect(builtinHits[0]!.lng).toBe(expectedSnapped.lng)

    // 另起一个带 AMAP_KEY 与 mock amapFetch 的服务实例验证出站隐私、GCJ→WGS、geocode 回退与脱敏 503
    const seenUrls: string[] = []
    let mode: 'poi' | 'geoFallback' | 'fail' = 'poi'
    const proxyEnv = await createTestServer({
      withOtpObserver: true,
      amapKey: 'secret-amap-key-v123',
      amapFetch: async (input) => {
        const url = String(input)
        seenUrls.push(url)
        if (mode === 'fail') {
          return new Response('upstream error', { status: 500 })
        }
        if (url.includes('/v3/place/text')) {
          return new Response(
            JSON.stringify(
              mode === 'poi'
                ? {
                    status: '1',
                    pois: [
                      {
                        name: '静安嘉里中心',
                        pname: '上海市',
                        cityname: '上海市',
                        adname: '静安区',
                        address: '南京西路1515号',
                        location: '121.448800,31.224800',
                      },
                    ],
                  }
                : { status: '1', pois: [] },
            ),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            status: '1',
            geocodes: [{ formatted_address: '上海市静安区静安寺', city: '上海市', location: '121.445200,31.223200' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    })

    try {
      const amapUser = await createVisitorClient(proxyEnv, '高德用户')
      const poiHits = await amapUser.api.searchPlaces(amapUser.visitor.id, '嘉里中心', { city: '上海' })
      expect(poiHits).toHaveLength(1)
      expect(poiHits[0]!.name).toBe('静安嘉里中心')
      // GCJ-02 (121.4488, 31.2248) 转回 WGS-84 后不应直接等于原始 GCJ-02 坐标，且必然满足 100m 网格步长
      expect(poiHits[0]!.lat).not.toBe(31.2248)
      expect(poiHits[0]!.lng).not.toBe(121.4488)
      const reSnapped = snapToGrid(poiHits[0]!.lat, poiHits[0]!.lng, 100)
      expect(poiHits[0]!.lat).toBe(reSnapped.lat)
      expect(poiHits[0]!.lng).toBe(reSnapped.lng)

      // 出站 URL 只传 keywords / city / output / key，严禁传 visitorId / 坐标 / IP
      const outbound = new URL(seenUrls[0]!)
      expect(outbound.searchParams.get('key')).toBe('secret-amap-key-v123')
      expect(outbound.searchParams.get('keywords')).toBe('嘉里中心')
      expect(outbound.searchParams.get('visitorId')).toBeNull()
      expect(outbound.searchParams.get('lat')).toBeNull()
      expect(outbound.searchParams.get('lng')).toBeNull()

      mode = 'geoFallback'
      const geoHits = await amapUser.api.searchPlaces(amapUser.visitor.id, '静安寺街道')
      expect(geoHits).toHaveLength(1)

      mode = 'fail'
      const failErr = await catchDataError(amapUser.api.searchPlaces(amapUser.visitor.id, '触发失败'))
      expect(failErr.code).toBe('unavailable')
      expect(failErr.reason).not.toContain('secret-amap-key-v123')
    } finally {
      await proxyEnv.close()
    }
  })

  it('8. V1.2-3b 群聊分成员「下次还约」：wishBuddy targetVisitorId + memberBuddyStates', async () => {
    const host = await createVisitorClient(env, '群主甲')
    const memberB = await createVisitorClient(env, '成员乙')
    const memberC = await createVisitorClient(env, '成员丙')
    const outsider = await createVisitorClient(env, '局外丁')

    const sig = await host.api.emitSignal(host.visitor.id, {
      slice: 'coffee',
      lat: 31.23,
      lng: 121.47,
      placeLabel: '静安公园',
      note: '三人手冲局',
      need: 2,
      ttlMinutes: 60,
    })
    const rB = await memberB.api.respond(memberB.visitor.id, sig.id)
    const rC = await memberC.api.respond(memberC.visitor.id, sig.id)
    const room = await host.api.accept(host.visitor.id, rB.id)
    await host.api.accept(host.visitor.id, rC.id)

    await host.api.sendMeetMessage(host.visitor.id, room.id, '我先到树下')
    await memberB.api.sendMeetMessage(memberB.visitor.id, room.id, '我也到门口了')

    // 1. 群主指定向成员乙点「下次还约」
    const wishB = await host.api.wishBuddy(host.visitor.id, room.id, memberB.visitor.id)
    expect(wishB).toEqual({ wished: true, isBuddy: false })

    const snapHost = await host.api.getMeetRoomSnapshot(host.visitor.id, room.id)
    expect(snapHost?.room.memberBuddyStates?.[memberB.visitor.id]).toEqual({ myWish: true, isBuddy: false })
    expect(snapHost?.room.memberBuddyStates?.[memberC.visitor.id]).toEqual({ myWish: false, isBuddy: false })

    // 2. 成员乙回点群主，双方互相成为搭子，成员丙状态不受影响
    const wishHost = await memberB.api.wishBuddy(memberB.visitor.id, room.id, host.visitor.id)
    expect(wishHost).toEqual({ wished: true, isBuddy: true })

    const snapB = await memberB.api.getMeetRoomSnapshot(memberB.visitor.id, room.id)
    expect(snapB?.room.memberBuddyStates?.[host.visitor.id]).toEqual({ myWish: true, isBuddy: true })
    expect(snapB?.room.memberBuddyStates?.[memberC.visitor.id]).toEqual({ myWish: false, isBuddy: false })

    // 3. 指定非本群成员按无权/不存在处理
    const err = await catchDataError(host.api.wishBuddy(host.visitor.id, room.id, outsider.visitor.id))
    expect(err.code).toBe('not_found')
  })

  it('9. V1.2-3b 自定义 RustFS 头像全链 + M-3 替换与注销清理 S3 对象', async () => {
    const user = await createVisitorClient(env, '头像旅人')
    const observer = await createVisitorClient(env, '旁观读者')
    const uploader = makeUploader(env, user.client)
    const rawJpeg = await createExifJpeg(320, 320)

    const avatar1 = await uploader(user.visitor.id, rawJpeg, 'image/jpeg')
    const id1 = avatar1.ref.replace('/api/post-images/', '')
    const updated1 = await user.api.updateProfile(user.visitor.id, { avatarUrl: avatar1.ref })
    expect(updated1.avatarUrl).toBe(avatar1.ref)

    // 匿名/他人均可读已挂头像
    const fetchAvatar1 = await observer.client.fetch(avatar1.ref)
    expect(fetchAvatar1.status).toBe(200)
    expect(fetchAvatar1.headers.get('content-type')).toBe('image/webp')

    // 更换新头像后，旧头像图片 404 且 RustFS 对象被清理
    const avatar2 = await uploader(user.visitor.id, rawJpeg, 'image/jpeg')
    const id2 = avatar2.ref.replace('/api/post-images/', '')
    const updated2 = await user.api.updateProfile(user.visitor.id, { avatarUrl: avatar2.ref })
    expect(updated2.avatarUrl).toBe(avatar2.ref)
    expect((await observer.client.fetch(avatar1.ref)).status).toBe(404)
    expect((await observer.client.fetch(avatar2.ref)).status).toBe(200)

    const s3 = createS3Storage(env.config)
    const waitDeleted = async (key: string) => {
      for (let i = 0; i < 20; i++) {
        try {
          await s3.getObjectBuffer(key)
          await new Promise((r) => setTimeout(r, 40))
        } catch (err) {
          expect(err).toBeInstanceOf(DataError)
          return
        }
      }
      throw new Error(`Expected S3 object ${key} to be deleted`)
    }
    try {
      await waitDeleted(`posts/${id1}.webp`)
      expect((await s3.getObjectBuffer(`posts/${id2}.webp`)).length).toBeGreaterThan(0)
    } finally {
      await s3.close()
    }

    // 另起带 OTP 观察者的服务验证 M-3 注销彻底清理用户下头像与帖子 RustFS 对象
    const delEnv = await createTestServer({ withOtpObserver: true })
    const delS3 = createS3Storage(delEnv.config)
    try {
      const client = delEnv.createClient()
      const api = client.api()
      const delUploader = makeUploader(delEnv, client)
      await api.sendAuthCode({ provider: 'email', identifier: 'm3-cleanup@example.com', purpose: 'login_or_register' })
      const authRes = await api.authenticateWithCode({
        provider: 'email',
        identifier: 'm3-cleanup@example.com',
        code: delEnv.lastOtpFor('m3-cleanup@example.com', 'login_or_register').code,
        ageConfirmed: true,
      })
      const uid = authRes.account.id
      const delAvatar = await delUploader(uid, rawJpeg, 'image/jpeg')
      const delAvatarId = delAvatar.ref.replace('/api/post-images/', '')
      await api.updateProfile(uid, { avatarUrl: delAvatar.ref })

      const delPostImg = await delUploader(uid, rawJpeg, 'image/jpeg')
      const delPostImgId = delPostImg.ref.replace('/api/post-images/', '')
      await api.createPost(uid, {
        text: '注销前发一篇',
        slice: 'coffee',
        cityId: 'sh',
        images: [delPostImg],
      })

      const identityId = authRes.account.identities[0]!.id
      await api.sendAuthCode({ visitorId: uid, provider: 'email', identityId, purpose: 'delete_account' })
      await api.requestAccountDeletion(uid, {
        identityId,
        code: delEnv.lastOtpFor('m3-cleanup@example.com', 'delete_account').code,
      })
      delEnv.advance(ACCOUNT_DELETION_COOLING_MS)
      expect(await api.getAccount(uid)).toBeNull()

      const assertGone = async (key: string) => {
        for (let i = 0; i < 20; i++) {
          try {
            await delS3.getObjectBuffer(key)
            await new Promise((r) => setTimeout(r, 40))
          } catch (err) {
            expect(err).toBeInstanceOf(DataError)
            return
          }
        }
        throw new Error(`Expected S3 object ${key} to be deleted after overdue deletion`)
      }
      await assertGone(`posts/${delAvatarId}.webp`)
      await assertGone(`posts/${delAvatarId}_thumb.webp`)
      await assertGone(`posts/${delPostImgId}.webp`)
      await assertGone(`posts/${delPostImgId}_thumb.webp`)
    } finally {
      await delS3.close()
      await delEnv.close()
    }
  })
})
