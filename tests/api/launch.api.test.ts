import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestServer, TEST_ADMIN_TOKEN, type TestServerContext } from './helpers'

describe('V1.3-1 Launch API (email-only, invites, M-3 ban precheck, announcements, receipts, profile-reset)', () => {
  let server: TestServerContext

  beforeAll(async () => {
    server = await createTestServer({
      withOtpObserver: true,
      configOverrides: {
        authEmailOnly: true,
        inviteRequired: true,
      },
    })
  })

  beforeEach(async () => {
    await server.resetState()
  })

  afterAll(async () => {
    await server.close()
  })

  const adminClient = () =>
    server.createClient({
      sendCookies: false,
      extraHeaders: {
        'x-gs-admin-token': TEST_ADMIN_TOKEN,
        'x-gs-requested-with': 'fetch',
      },
    })

  async function sendEmailOtp(email: string, purpose = 'login_or_register', client = server.createClient()): Promise<string> {
    const res = await client.fetch('/api/auth/codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body: JSON.stringify({ provider: 'email', identifier: email, purpose }),
    })
    expect(res.status).toBe(200)
    return server.lastOtpFor(email.toLowerCase(), purpose).code
  }

  it('exposes public runtime config reflecting email-only and invite-required flags', async () => {
    const client = server.createClient()
    const res = await client.fetch('/api/config/public')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      authProviders: ['email'],
      inviteRequired: true,
    })
  })

  it('blocks phone auth when authEmailOnly=true while allowing email', async () => {
    const client = server.createClient()
    const phoneRes = await client.fetch('/api/auth/codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body: JSON.stringify({ provider: 'phone', identifier: '13800138000', purpose: 'login_or_register' }),
    })
    expect(phoneRes.status).toBe(403)
    const phoneErr = (await phoneRes.json()) as { error: { field?: string } }
    expect(phoneErr.error.field).toBe('phone')

    const code = await sendEmailOtp('seed1@gravityslice.cn')
    expect(code).toMatch(/^\d{6}$/)
  })

  it('enforces invite codes on new registration, prevents concurrent overselling, and exempts returning users', async () => {
    const admin = adminClient()
    const clientNoInv = server.createClient()

    // 1. 无邀请码注册被拦截
    const codeNoInv = await sendEmailOtp('noinv@gravityslice.cn', 'login_or_register', clientNoInv)
    const missingRes = await clientNoInv.fetch('/api/auth/login-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body: JSON.stringify({
        provider: 'email',
        identifier: 'noinv@gravityslice.cn',
        code: codeNoInv,
        ageConfirmed: true,
      }),
    })
    expect(missingRes.status).toBe(403)
    const missingErr = (await missingRes.json()) as { error: { field?: string } }
    expect(missingErr.error.field).toBe('inviteCode')

    // 2. 管理员创建 maxUses=1 单次邀请码
    const createInvRes = await admin.fetch('/api/admin/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'SEED-ONCE-1', maxUses: 1, label: '单次测试码' }),
    })
    expect(createInvRes.status).toBe(201)

    // 3. 并发双新用户抢同一枚 maxUses=1 邀请码：PG 行锁保证恰 1 成功 1 失败
    const clientA = server.createClient()
    const clientB = server.createClient()
    const [otpA, otpB] = await Promise.all([
      sendEmailOtp('racea@gravityslice.cn', 'login_or_register', clientA),
      sendEmailOtp('raceb@gravityslice.cn', 'login_or_register', clientB),
    ])
    const [resA, resB] = await Promise.all([
      clientA.fetch('/api/auth/login-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
        body: JSON.stringify({
          provider: 'email',
          identifier: 'racea@gravityslice.cn',
          code: otpA,
          ageConfirmed: true,
          inviteCode: 'seed-once-1',
        }),
      }),
      clientB.fetch('/api/auth/login-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
        body: JSON.stringify({
          provider: 'email',
          identifier: 'raceb@gravityslice.cn',
          code: otpB,
          ageConfirmed: true,
          inviteCode: 'SEED-ONCE-1',
        }),
      }),
    ])
    expect([resA.status, resB.status].sort()).toEqual([200, 403])

    // 4. 老用户再次登录无需邀请码
    const winnerEmail = resA.status === 200 ? 'racea@gravityslice.cn' : 'raceb@gravityslice.cn'
    server.advance(65_000)
    const reloginClient = server.createClient()
    const reloginOtp = await sendEmailOtp(winnerEmail, 'login_or_register', reloginClient)
    const reloginRes = await reloginClient.fetch('/api/auth/login-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body: JSON.stringify({
        provider: 'email',
        identifier: winnerEmail,
        code: reloginOtp,
        ageConfirmed: true,
      }),
    })
    expect(reloginRes.status).toBe(200)
    const reloginData = (await reloginRes.json()) as { isNewAccount: boolean }
    expect(reloginData.isNewAccount).toBe(false)

    // 5. 停用多人码后不可再用
    const multiRes = await admin.fetch('/api/admin/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'SEED-GROUP-5', maxUses: 5, label: '群码' }),
    })
    expect(multiRes.status).toBe(201)
    const disRes = await admin.fetch('/api/admin/invites/SEED-GROUP-5/disable', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(disRes.status).toBe(200)

    const clientC = server.createClient()
    const otpC = await sendEmailOtp('afterdisable@gravityslice.cn', 'login_or_register', clientC)
    const regAfterDisable = await clientC.fetch('/api/auth/login-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body: JSON.stringify({
        provider: 'email',
        identifier: 'afterdisable@gravityslice.cn',
        code: otpC,
        ageConfirmed: true,
        inviteCode: 'SEED-GROUP-5',
      }),
    })
    expect(regAfterDisable.status).toBe(403)
  })

  it('M-3 regression: rejects banned login before merging guest or revoking guest session', async () => {
    const admin = adminClient()
    await admin.fetch('/api/admin/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'SEED-BAN-TEST', maxUses: 5 }),
    })

    // 注册正式账号 A
    const clientA = server.createClient()
    const otpA = await sendEmailOtp('banned-user@gravityslice.cn', 'login_or_register', clientA)
    const regRes = await clientA.fetch('/api/auth/login-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body: JSON.stringify({
        provider: 'email',
        identifier: 'banned-user@gravityslice.cn',
        code: otpA,
        ageConfirmed: true,
        inviteCode: 'SEED-BAN-TEST',
      }),
    })
    expect(regRes.status).toBe(200)
    const bannedUserId = ((await regRes.json()) as { account: { id: string } }).account.id

    // 封禁账号 A
    const banRes = await admin.fetch('/api/admin/penalties', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: bannedUserId, kind: 'ban', level: 3, reason: '测试 M-3 封禁登录前置阻断' }),
    })
    expect(banRes.status).toBe(200)

    // 创建游客 G
    const guestClient = server.createClient()
    const guestEnsure = await guestClient.fetch('/api/visitors/ensure', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body: JSON.stringify({ ageConfirmedAt: server.isoNow() }),
    })
    expect(guestEnsure.status).toBe(200)
    const guestId = ((await guestEnsure.json()) as { id: string }).id
    const guestCsrf = guestEnsure.headers.get('x-gs-csrf-token') ?? ''

    // 游客携带 guestVisitorId 登录被封禁账号 A → 应直接 403，不合并游客且不吊销游客会话
    server.advance(65_000)
    const loginOtp = await sendEmailOtp('banned-user@gravityslice.cn', 'login_or_register', guestClient)
    const attemptRes = await guestClient.fetch('/api/auth/login-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch', 'x-gs-csrf-token': guestCsrf },
      body: JSON.stringify({
        provider: 'email',
        identifier: 'banned-user@gravityslice.cn',
        code: loginOtp,
        guestVisitorId: guestId,
        mergeGuestData: true,
      }),
    })
    expect(attemptRes.status).toBe(403)

    const stillGuest = await guestClient.fetch(`/api/account/me?visitorId=${guestId}`)
    expect(stillGuest.status).toBe(200)
    const guestAcc = (await stillGuest.json()) as { id: string; isRegistered: boolean }
    expect(guestAcc.id).toBe(guestId)
    expect(guestAcc.isRegistered).toBe(false)
  })

  it('supports announcements CRUD, report resolution system receipts, and profile reset', async () => {
    const admin = adminClient()
    const anon = server.createClient()

    // 1. 公告横幅发布与下线
    const emptyAnn = await anon.fetch('/api/announcements/active')
    expect(emptyAnn.status).toBe(200)
    expect((await emptyAnn.json()).announcement).toBeNull()

    const createdAnnRes = await admin.fetch('/api/admin/announcements', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '香港内测开启', body: '欢迎反馈任何建议。' }),
    })
    expect(createdAnnRes.status).toBe(201)
    const annId = ((await createdAnnRes.json()) as { id: string }).id

    const activeAnn = await anon.fetch('/api/announcements/active')
    expect(activeAnn.status).toBe(200)
    expect((await activeAnn.json()).announcement.id).toBe(annId)

    const offAnn = await admin.fetch(`/api/admin/announcements/${annId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: false }),
    })
    expect(offAnn.status).toBe(200)
    const afterOff = await anon.fetch('/api/announcements/active')
    expect((await afterOff.json()).announcement).toBeNull()

    // 2. 准备两位正式用户：作者与举报人
    await admin.fetch('/api/admin/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'SEED-ADMIN-OPS', maxUses: 10 }),
    })

    const registerUser = async (email: string) => {
      const client = server.createClient()
      const code = await sendEmailOtp(email, 'login_or_register', client)
      const res = await client.fetch('/api/auth/login-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
        body: JSON.stringify({ provider: 'email', identifier: email, code, ageConfirmed: true, inviteCode: 'SEED-ADMIN-OPS' }),
      })
      expect(res.status).toBe(200)
      const data = (await res.json()) as { account: { id: string; sliceId: string } }
      return {
        client,
        id: data.account.id,
        sliceId: data.account.sliceId,
        csrf: res.headers.get('x-gs-csrf-token') ?? '',
      }
    }

    const author = await registerUser('author@gravityslice.cn')
    const reporter = await registerUser('reporter@gravityslice.cn')

    // 作者改资料并发帖
    const profRes = await author.client.fetch('/api/account/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch', 'x-gs-csrf-token': author.csrf },
      body: JSON.stringify({ visitorId: author.id, name: '违规广告昵称', bio: '违规简介文本' }),
    })
    expect(profRes.status).toBe(200)

    const postRes = await author.client.fetch('/api/posts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch', 'x-gs-csrf-token': author.csrf },
      body: JSON.stringify({ visitorId: author.id, title: '测试帖', text: '这是一条待举报测试帖子', slice: 'coffee', images: [] }),
    })
    expect(postRes.status).toBe(201)
    const postId = ((await postRes.json()) as { id: string }).id

    // 举报人举报该帖
    const repRes = await reporter.client.fetch('/api/reports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch', 'x-gs-csrf-token': reporter.csrf },
      body: JSON.stringify({ visitorId: reporter.id, targetType: 'post', targetId: postId, reason: 'spam' }),
    })
    expect(repRes.ok).toBe(true)

    // 管理员处置举报 → 举报人收到 system 通知回执（零 actors，不泄露处罚细节）
    const resolveRes = await admin.fetch(`/api/admin/reports/post/${postId}/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'remove' }),
    })
    expect(resolveRes.status).toBe(200)

    const repNotifsRes = await reporter.client.fetch(`/api/notifications?visitorId=${reporter.id}&filter=system`)
    expect(repNotifsRes.status).toBe(200)
    const repNotifs = (await repNotifsRes.json()) as {
      items: Array<{ kind: string; actors: unknown[]; system?: { title: string; body: string } }>
    }
    const receipt = repNotifs.items.find((n) => n.kind === 'system')
    expect(receipt).toBeDefined()
    expect(receipt?.actors).toEqual([])
    expect(receipt?.system?.title).toBe('举报处理回执')
    expect(receipt?.system?.body).toContain('核实并处理')

    // 3. 管理员重置作者违规资料 → 昵称回默认、简介清空、sliceId 不变，且作者收到系统通知
    const resetRes = await admin.fetch(`/api/admin/users/${author.sliceId}/profile-reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ resetNickname: true, resetBio: true, reason: '昵称与简介含违规引流' }),
    })
    expect(resetRes.status).toBe(200)
    const resetBody = (await resetRes.json()) as { name: string; bio: string; resetFields: string[] }
    expect(resetBody.name).toBe(`引力用户${author.sliceId.slice(-4)}`)
    expect(resetBody.bio).toBe('')
    expect(resetBody.resetFields).toEqual(['nickname', 'bio'])

    const authorNotifsRes = await author.client.fetch(`/api/notifications?visitorId=${author.id}&filter=system`)
    expect(authorNotifsRes.status).toBe(200)
    const authorNotifs = (await authorNotifsRes.json()) as {
      items: Array<{ kind: string; system?: { title: string; body: string } }>
    }
    const resetNotif = authorNotifs.items.find((n) => n.kind === 'system')
    expect(resetNotif).toBeDefined()
    expect(resetNotif?.system?.title).toBe('资料已重置')
  })
})
