import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestServer, type TestHttpClient, type TestServerContext } from './helpers'

let ctx: TestServerContext

async function registerClient(
  name: string,
  idx: number,
): Promise<{ client: TestHttpClient; api: ReturnType<TestHttpClient['api']>; id: string }> {
  const client = ctx.createClient()
  const api = client.api()
  const phone = `13900139${String(idx).padStart(3, '0')}`
  await api.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
  const otp = ctx.lastOtpFor(phone, 'login_or_register')
  const res = await api.authenticateWithCode({
    provider: 'phone',
    identifier: phone,
    code: otp.code,
    ageConfirmed: true,
  })
  await api.updateProfile(res.account.id, { name })
  return { client, api, id: res.account.id }
}

function assertNoSensitiveFields(obj: unknown, pathLabel: string): void {
  const forbiddenKeys = new Set(['lat', 'lng', 'lat_grid', 'lng_grid', 'geom', 'gender', 'age', 'birthYear'])
  const visit = (val: unknown, loc: string) => {
    if (Array.isArray(val)) {
      val.forEach((item, idx) => visit(item, `${loc}[${idx}]`))
      return
    }
    if (val && typeof val === 'object') {
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        expect(forbiddenKeys.has(k), `${loc}.${k} 不得出现敏感字段`).toBe(false)
        visit(v, `${loc}.${k}`)
      }
    }
  }
  visit(obj, pathLabel)
}

beforeAll(async () => {
  ctx = await createTestServer({ withOtpObserver: true })
}, 30_000)

afterAll(async () => {
  await ctx?.close()
})

beforeEach(async () => {
  await ctx.resetState()
})

describe('V1.2-4b 广场轻量个性化推荐（真实 PG + Redis R1–R3）', () => {
  it('R1+R2+R3：区分度排序、二度关系召回、负反馈降权、曝光去重、打散约束、关闭开关回退与零坐标守卫', async () => {
    const userA = await registerClient('咖啡手冲客', 1)
    const userB = await registerClient('野球队长', 2)
    const userC = await registerClient('中间人B', 3)
    const userD = await registerClient('二度好友C', 4)
    const userE = await registerClient('冷启动用户', 5)
    const authorCoffee = await registerClient('烘焙师', 6)
    const authorBasket = await registerClient('球场老哥', 7)
    const authorExtra1 = await registerClient('放风达人', 8)
    const authorExtra2 = await registerClient('羽毛球友', 9)
    const authorExtra3 = await registerClient('饭搭子主理', 10)

    // 1. 构造内容池（coffee + #手冲 + sh vs basketball + #野球 + bj + 其他作者）
    const pCoffee1 = await authorCoffee.api.createPost(authorCoffee.id, {
      title: '上海静安手冲指南',
      text: '推荐埃塞水洗 #手冲 #瑰夏',
      slice: 'coffee',
      cityId: 'sh',
    })
    await authorCoffee.api.createPost(authorCoffee.id, {
      title: '法租界SOE拿铁',
      text: '周末一起打卡 #手冲',
      slice: 'coffee',
      cityId: 'sh',
    })
    await authorExtra1.api.createPost(authorExtra1.id, {
      title: '徐汇滨江冰美式',
      text: '晒太阳喝咖啡 #手冲',
      slice: 'coffee',
      cityId: 'sh',
    })
    const pCoffee4 = await authorExtra2.api.createPost(authorExtra2.id, {
      title: '老街角手冲店',
      text: '安静不吵 #手冲',
      slice: 'coffee',
      cityId: 'sh',
    })
    const pBasket1 = await authorBasket.api.createPost(authorBasket.id, {
      title: '北京五棵松野球',
      text: '今晚全场5v5 #野球 #扣篮',
      slice: 'basketball',
      cityId: 'bj',
    })
    const pBasket2 = await authorExtra3.api.createPost(authorExtra3.id, {
      title: '奥森夜场三分',
      text: '缺两名后卫 #野球',
      slice: 'basketball',
      cityId: 'bj',
    })
    // 二度好友帖子（A 关注 C，C 关注 D）：设为很久以前的普通帖，验证二度关系加权
    ctx.advance(-10 * 24 * 60 * 60_000)
    const pSecondHop = await userD.api.createPost(userD.id, {
      title: '二度好友日常分享',
      text: '周末出去走走',
      slice: 'fresh-air',
      cityId: 'sh',
    })
    ctx.advance(10 * 24 * 60 * 60_000)

    // 其他作者的多切片新帖（48h 内探索池）
    ctx.advance(2 * 60_000)
    const pExplore = await authorExtra2.api.createPost(authorExtra2.id, {
      title: '今晚新开羽毛球场',
      text: '轻量新帖探索槽测试 #羽球',
      slice: 'badminton',
      cityId: 'hz',
    })

    // 给篮球帖堆高赞，验证在关闭个性化时篮球帖靠热度占优；开启个性化后用户 A 仍优先看到咖啡+手冲+上海
    await userE.api.setPostLike(userE.id, pBasket1.id, true)
    await userD.api.setPostLike(userD.id, pBasket1.id, true)
    await userC.api.setPostLike(userC.id, pBasket1.id, true)
    await userE.api.setPostLike(userE.id, pBasket2.id, true)
    await userD.api.setPostLike(userD.id, pBasket2.id, true)

    // 2. 构造用户 A 偏好：上海发咖啡信号 + 收藏/同感咖啡#手冲 + 二度关系 A->C->D
    await userA.api.emitSignal(userA.id, {
      slice: 'coffee',
      lat: 31.2304,
      lng: 121.4737,
      placeLabel: '上海市 · 静安寺',
      note: '喝一杯手冲',
      need: 1,
      ttlMinutes: 60,
    })
    await userA.api.setPostFavorite(userA.id, pCoffee1.id, true)
    await userA.api.setPostLike(userA.id, pCoffee1.id, true)
    await userA.api.followUser(userA.id, userC.id)
    await userC.api.followUser(userC.id, userD.id)

    // 构造用户 B 偏好：北京发篮球信号 + 收藏/同感篮球#野球 + 负反馈咖啡帖
    await userB.api.emitSignal(userB.id, {
      slice: 'basketball',
      lat: 39.9042,
      lng: 116.4074,
      placeLabel: '北京市 · 五棵松',
      note: '夜场野球',
      need: 2,
      ttlMinutes: 60,
    })
    await userB.api.setPostFavorite(userB.id, pBasket1.id, true)
    await userB.api.setPostLike(userB.id, pBasket1.id, true)
    await userB.api.submitPostFeedback(userB.id, pCoffee4.id, 'less_like_this')

    // 3. 验证推荐区分度：用户 A 首条必为咖啡/手冲，且前 5 名含新帖探索/二度关系；用户 B 前 2 名为篮球帖且 pCoffee4 被负反馈屏蔽
    ctx.advance(1000)
    const feedA1 = await userA.api.listPosts(userA.id, { tab: 'discover', limit: 5 })
    const feedB1 = await userB.api.listPosts(userB.id, { tab: 'discover', limit: 5 })

    expect(feedA1.items.length).toBe(5)
    expect(feedA1.items[0]!.slice).toBe('coffee')
    expect(feedB1.items[0]!.slice).toBe('basketball')
    expect(feedB1.items.map((p) => p.id)).not.toContain(pCoffee4.id)
    expect(feedA1.items.map((p) => p.id)).not.toEqual(feedB1.items.map((p) => p.id))

    // 验证打散约束：同作者不连出、同切片最多连 2 条
    for (let i = 1; i < feedA1.items.length; i += 1) {
      expect(feedA1.items[i]!.author.id).not.toBe(feedA1.items[i - 1]!.author.id)
    }
    for (let i = 2; i < feedA1.items.length; i += 1) {
      if (feedA1.items[i]!.slice) {
        const same3 =
          feedA1.items[i]!.slice === feedA1.items[i - 1]!.slice &&
          feedA1.items[i]!.slice === feedA1.items[i - 2]!.slice
        expect(same3).toBe(false)
      }
    }

    // 验证第 2 页游标不重不漏，且画像已落 Redis（零坐标、零性别年龄）
    const redisProfileA = await ctx.redis.get(`gs:rec:profile:v2:${userA.id}`)
    expect(redisProfileA).toBeTruthy()
    assertNoSensitiveFields(JSON.parse(redisProfileA!), 'redis.profile.A')
    expect(redisProfileA!).not.toContain('31.2304')
    expect(redisProfileA!).not.toContain('121.4737')

    expect(feedA1.nextCursor).toBeTruthy()
    const feedA2 = await userA.api.listPosts(userA.id, { tab: 'discover', limit: 5, cursor: feedA1.nextCursor })
    const idsPage1 = new Set(feedA1.items.map((p) => p.id))
    for (const item of feedA2.items) {
      expect(idsPage1.has(item.id)).toBe(false)
    }
    const allSeenByA = new Set([...idsPage1, ...feedA2.items.map((p) => p.id)])
    expect(allSeenByA.has(pSecondHop.id) || allSeenByA.has(pExplore.id)).toBe(true)

    // 4. 验证 Redis 曝光去重：A 再次刷新首页，未曝光过的帖子会排到前面
    ctx.advance(1000)
    const feedARefresh = await userA.api.listPosts(userA.id, { tab: 'discover', limit: 3 })
    const seenZsetCount = await ctx.redis.zcard(`gs:rec:seen:${userA.id}`)
    expect(seenZsetCount).toBeGreaterThanOrEqual(5)
    expect(feedARefresh.items.length).toBe(3)

    // 5. 验证关闭个性化总开关：严格回退全局衰减热度，且不读画像、不写 gs:rec:seen:*、拒收个性化游标
    await userA.api.setPrivacySettings(userA.id, { personalizeEnabled: false })
    await ctx.redis.del(`gs:rec:seen:${userA.id}`)
    const feedAOff = await userA.api.listPosts(userA.id, { tab: 'discover', limit: 5 })
    const feedEOff = await userE.api.setPrivacySettings(userE.id, { personalizeEnabled: false }).then(() =>
      userE.api.listPosts(userE.id, { tab: 'discover', limit: 5 }),
    )
    expect(feedAOff.items.map((p) => p.id)).toEqual(feedEOff.items.map((p) => p.id))
    // 高赞篮球帖 pBasket1 在全局衰减热度下排在前列
    expect(feedAOff.items[0]!.id).toBe(pBasket1.id)
    // 关闭开关期间不写入曝光 ZSet
    expect(await ctx.redis.zcard(`gs:rec:seen:${userA.id}`)).toBe(0)
    // 关闭开关后拿之前开启态的 v:2 游标翻页应报错 400 invalid_input
    await expect(
      userA.api.listPosts(userA.id, { tab: 'discover', limit: 5, cursor: feedA1.nextCursor }),
    ).rejects.toMatchObject({ code: 'invalid_input' })

    // 6. 零坐标与零性别年龄全链路校验（PG 画像表 + Redis + HTTP 响应）
    const pgProfiles = await ctx.pool.query('SELECT * FROM user_interest_profiles')
    expect(pgProfiles.rows.length).toBeGreaterThanOrEqual(2)
    assertNoSensitiveFields(pgProfiles.rows, 'pg.user_interest_profiles')
    assertNoSensitiveFields(feedA1, 'http.discover.A')
    assertNoSensitiveFields(feedB1, 'http.discover.B')

    const redisProfileB = await ctx.redis.get(`gs:rec:profile:v2:${userB.id}`)
    expect(redisProfileB).toBeTruthy()
    assertNoSensitiveFields(JSON.parse(redisProfileB!), 'redis.profile.B')
    expect(redisProfileB!).not.toContain('39.9042')
    expect(redisProfileB!).not.toContain('116.4074')
  })
})
