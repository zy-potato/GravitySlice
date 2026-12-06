/**
 * V1.2-7b 独立管理后台 /admin/ 端到端验收（GS_E2E_SCOPE=api，1280 Chromium，连本机 Docker 8787）：
 * 1. 解锁门（错口令 403 清口令 → 正确口令解锁且仅存 sessionStorage 不进 localStorage）；
 * 2. 举报队列：带图帖子举报受控 Blob 预览与「隐藏内容」处置 + 私信单条举报顶部「仅用于处理举报」审计提示（严禁泄露前后上下文、禁止 remove）与驳回；
 * 3. 用户管理（查号、强制下线立即失效会话、封禁处罚）→ 无会话公开申诉 POST /api/appeals (202) → 申诉处理通过并自动解封；
 * 4. 靓号指派（实时占用检测 + 二次确认 + 写入审计成功卡）与锁定退出清空口令。
 * 5. V1.3-4c：默认首页「数据总览」区间切换、举报详情加精二次确认。
 */
import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

const API_BASE = (process.env.GS_API_PROXY ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const MAILPIT_BASE = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '')
const ADMIN_TOKEN = process.env.GS_ADMIN_TOKEN ?? 'dev-local-admin-token'
const ORIGIN = 'http://localhost:5199'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
)

interface ApiUserHandle {
  id: string
  sliceId: string
  email: string
  cookieHeader: string
  csrfToken: string
  clientIp: string
}

function parseSetCookies(headers: Headers): Map<string, string> {
  const jar = new Map<string, string>()
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  for (const raw of list) {
    const pair = raw.split(';')[0]?.trim()
    if (!pair) continue
    const eq = pair.indexOf('=')
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
  }
  return jar
}

async function waitForMailpitOtp(email: string): Promise<string> {
  const target = email.toLowerCase()
  let code = ''
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT_BASE}/api/v1/search?query=${encodeURIComponent(`to:${target}`)}&limit=5`)
        if (!res.ok) return ''
        const list = (await res.json()) as { messages?: { ID: string }[] }
        const id = list.messages?.[0]?.ID
        if (!id) return ''
        const detail = (await (await fetch(`${MAILPIT_BASE}/api/v1/message/${id}`)).json()) as {
          Subject?: string
          Text?: string
        }
        code = /\b(\d{6})\b/.exec(`${detail.Subject ?? ''} ${detail.Text ?? ''}`)?.[1] ?? ''
        return code
      },
      { timeout: 15_000 },
    )
    .toMatch(/^\d{6}$/)
  return code
}

async function registerApiUser(tag: string, nickname: string, clientIp: string): Promise<ApiUserHandle> {
  const email = `admin-e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 9000 + 1000)}@e2e.gravityslice.local`
  const sendRes = await fetch(`${API_BASE}/api/auth/codes`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'x-gs-requested-with': 'fetch',
      'content-type': 'application/json',
      'x-forwarded-for': clientIp,
    },
    body: JSON.stringify({ provider: 'email', identifier: email, purpose: 'login_or_register' }),
  })
  expect(sendRes.ok, `sendAuthCode failed: ${sendRes.status}`).toBe(true)

  const code = await waitForMailpitOtp(email)
  const authRes = await fetch(`${API_BASE}/api/auth/login-code`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'x-gs-requested-with': 'fetch',
      'content-type': 'application/json',
      'x-forwarded-for': clientIp,
    },
    body: JSON.stringify({ provider: 'email', identifier: email, code, ageConfirmed: true }),
  })
  expect(authRes.ok, `login-code failed: ${authRes.status}`).toBe(true)

  const cookies = parseSetCookies(authRes.headers)
  const sessionToken = cookies.get('gs_session') ?? ''
  const csrfToken = cookies.get('gs_csrf') ?? authRes.headers.get('x-gs-csrf-token') ?? ''
  const cookieHeader = `gs_session=${sessionToken}; gs_csrf=${csrfToken}`
  const body = (await authRes.json()) as { account: { id: string; sliceId: string } }

  const patchRes = await fetch(`${API_BASE}/api/account/profile`, {
    method: 'PATCH',
    headers: {
      origin: ORIGIN,
      'x-gs-requested-with': 'fetch',
      'x-gs-csrf-token': csrfToken,
      cookie: cookieHeader,
      'content-type': 'application/json',
      'x-forwarded-for': clientIp,
    },
    body: JSON.stringify({ visitorId: body.account.id, name: nickname }),
  })
  expect(patchRes.ok).toBe(true)

  return {
    id: body.account.id,
    sliceId: body.account.sliceId,
    email,
    cookieHeader,
    csrfToken,
    clientIp,
  }
}

async function userApi(user: ApiUserHandle, method: 'GET' | 'POST', apiPath: string, body?: unknown): Promise<Response> {
  return fetch(`${API_BASE}${apiPath}`, {
    method,
    headers: {
      origin: ORIGIN,
      'x-gs-requested-with': 'fetch',
      'x-gs-csrf-token': user.csrfToken,
      cookie: user.cookieHeader,
      'x-forwarded-for': user.clientIp,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function uploadPostImage(user: ApiUserHandle): Promise<{ ref: string; width: number; height: number; aspect: '1:1' }> {
  const preRes = await userApi(user, 'POST', '/api/media/presign', {
    visitorId: user.id,
    contentType: 'image/png',
    byteSize: TINY_PNG.byteLength,
  })
  expect(preRes.ok, `presign failed: ${preRes.status}`).toBe(true)
  const pre = (await preRes.json()) as { mediaId: string; uploadUrl: string; requiredHeaders?: Record<string, string> }

  const putRes = await fetch(pre.uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': 'image/png', ...(pre.requiredHeaders ?? {}) },
    body: TINY_PNG,
  })
  expect(putRes.ok, `S3 PUT failed: ${putRes.status}`).toBe(true)

  const compRes = await userApi(user, 'POST', `/api/media/${pre.mediaId}/confirm`, {
    visitorId: user.id,
  })
  const compText = await compRes.text()
  expect(compRes.ok, `media confirm failed: ${compRes.status} ${compText}`).toBe(true)
  const comp = JSON.parse(compText) as { ref: string; width: number; height: number }
  return { ref: comp.ref, width: comp.width, height: comp.height, aspect: '1:1' }
}

function cleanupUsersFromDevDb(userIds: string[]): void {
  if (userIds.length === 0) return
  try {
    const csv = userIds.join(',')
    execFileSync(
      'docker',
      [
        'compose',
        'exec',
        '-T',
        '-e',
        `PGPASSWORD=${process.env.GS_PG_PASSWORD ?? 'gravityslice'}`,
        'postgres',
        'psql',
        '-U',
        process.env.GS_PG_USER ?? 'gravityslice',
        '-d',
        process.env.GS_PG_DB ?? 'gravityslice',
        '-q',
        '-c',
        `DELETE FROM users WHERE id = ANY(string_to_array('${csv}', ',')::uuid[]);`,
      ],
      { stdio: 'ignore' },
    )
    for (const uid of userIds) {
      execFileSync('docker', ['compose', 'exec', '-T', 'redis', 'redis-cli', 'DEL', `gs:ban:${uid}`, `gs:user_sess:${uid}`], {
        stdio: 'ignore',
      })
    }
  } catch {
    // 清理失败不影响用例判定
  }
}

test.describe('V1.2-7b 独立管理后台 /admin/ 全流程 E2E（Docker 8787）', () => {
  const createdUserIds: string[] = []

  test.afterAll(() => {
    cleanupUsersFromDevDb(createdUserIds)
  })

  test('1. 解锁门、举报队列图文 Blob 预览与单条私信审计边界、用户强制下线/封禁/申诉解封与靓号指派', async ({ page }) => {
    test.setTimeout(120_000)
    const consoleErrors: string[] = []
    page.on('pageerror', (err) => consoleErrors.push(String(err)))

    // 准备真实测试数据：正式账号 A & B（互关 + 带图发帖被举报 + 3 条私信只举报中间那条）
    const userA = await registerApiUser('a', '后台测试甲', '203.0.113.51')
    const userB = await registerApiUser('b', '后台测试乙', '203.0.113.52')
    createdUserIds.push(userA.id, userB.id)

    expect((await userApi(userA, 'POST', `/api/users/${userB.id}/follow`, { visitorId: userA.id })).ok).toBe(true)
    expect((await userApi(userB, 'POST', `/api/users/${userA.id}/follow`, { visitorId: userB.id })).ok).toBe(true)

    const img = await uploadPostImage(userA)
    const postTag = `后台验图${Date.now().toString().slice(-5)}`
    const postRes = await userApi(userA, 'POST', '/api/posts', {
      visitorId: userA.id,
      title: `待审帖子 ${postTag}`,
      text: `附带受控图片的举报样本 ${postTag}`,
      slice: 'coffee',
      aspect: '1:1',
      images: [{ ref: img.ref, width: img.width, height: img.height }],
    })
    expect(postRes.status).toBe(201)
    const post = (await postRes.json()) as { id: string }

    expect(
      (
        await userApi(userB, 'POST', '/api/reports', {
          visitorId: userB.id,
          targetType: 'post',
          targetId: post.id,
          reason: '测试图片帖子举报核验',
        })
      ).ok,
    ).toBe(true)

    // 发送 3 条私信，只举报中间那条，验证后台绝对不泄露前后文
    const dmBefore = `私信前文绝不可见_${Date.now()}`
    const dmMiddle = `私信被举报单条_${Date.now()}`
    const dmAfter = `私信后文绝不可见_${Date.now()}`
    expect((await userApi(userA, 'POST', '/api/dm/messages', { visitorId: userA.id, targetVisitorId: userB.id, text: dmBefore })).status).toBe(201)
    const midRes = await userApi(userA, 'POST', '/api/dm/messages', {
      visitorId: userA.id,
      targetVisitorId: userB.id,
      text: dmMiddle,
    })
    expect(midRes.status).toBe(201)
    const midMsg = (await midRes.json()) as { message: { id: string } }
    expect((await userApi(userA, 'POST', '/api/dm/messages', { visitorId: userA.id, targetVisitorId: userB.id, text: dmAfter })).status).toBe(201)

    expect(
      (
        await userApi(userB, 'POST', '/api/reports', {
          visitorId: userB.id,
          targetType: 'dm_message',
          targetId: midMsg.message.id,
          reason: '单条私信举报审计边界验证',
        })
      ).ok,
    ).toBe(true)

    // 1. 打开 /admin/（含 /admin 跳转测试）：先错口令 → 留门内并清 token → 正确口令进入
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/admin\/$/)
    await expect(page.getByTestId('admin-unlock-gate')).toBeVisible()

    await page.getByTestId('admin-token-input').fill('wrong-e2e-token')
    await page.getByTestId('admin-unlock-submit').click()
    await expect(page.getByTestId('admin-unlock-error')).toContainText('口令不对')
    expect(await page.evaluate(() => sessionStorage.getItem('gs.admin.token'))).toBeNull()

    await page.getByTestId('admin-token-input').fill(ADMIN_TOKEN)
    await page.getByTestId('admin-unlock-submit').click()
    // V1.3-4c：解锁后默认落在「数据总览」（契约 §5.4），切区间后图表与分布仍可读
    await expect(page.getByRole('heading', { level: 1, name: '数据总览' })).toBeVisible({ timeout: 15_000 })
    const overview = page.getByTestId('admin-overview-page')
    await expect(overview.locator('[data-range="7d"]')).toBeVisible({ timeout: 10_000 })
    await expect(overview.getByTestId('admin-overview-card-signals')).toHaveText(/^\d[\d,]*$/)
    await expect(overview.getByTestId('admin-overview-health')).toBeVisible()
    await page.getByTestId('admin-overview-range-30d').click()
    await expect(page.getByTestId('admin-overview-range-30d')).toHaveAttribute('aria-checked', 'true')
    await expect(overview.locator('[data-range="30d"]')).toBeVisible({ timeout: 10_000 })
    await expect(overview.getByRole('img').first()).toBeVisible()
    await page.getByTestId('admin-overview-range-today').click()
    await expect(overview.locator('[data-range="today"]')).toBeVisible({ timeout: 10_000 })

    await page.getByTestId('admin-nav-reports').click()
    await expect(page.getByRole('heading', { level: 1, name: '举报队列' })).toBeVisible({ timeout: 15_000 })

    // 口令仅存 sessionStorage，严禁写入 localStorage
    const storageCheck = await page.evaluate(() => ({
      inSession: Boolean(sessionStorage.getItem('gs.admin.token')),
      lsValues: Object.values(localStorage).join(' '),
    }))
    expect(storageCheck.inSession).toBe(true)
    expect(storageCheck.lsValues).not.toContain(ADMIN_TOKEN)

    // 2. 举报队列：带图帖子 Blob 预览 + 隐藏下架
    await page.getByTestId('report-filter-post').click()
    const postRow = page.locator(`[data-testid="report-row"][data-target-id="${post.id}"]`)
    await expect(postRow).toBeVisible({ timeout: 10_000 })
    await postRow.click()

    const panel = page.getByTestId('report-detail-panel')
    await expect(panel).toBeVisible()
    const blobImg = panel.getByTestId('admin-media-image').first()
    await expect(blobImg).toBeVisible({ timeout: 10_000 })
    await expect(blobImg).toHaveAttribute('src', /^blob:/)
    expect(await blobImg.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

    // V1.3-4c：帖子举报详情里加精（二次确认）→ 状态即时翻转
    const featureState = panel.getByTestId('admin-feature-state')
    await expect(featureState).toHaveAttribute('data-featured', 'false')
    await panel.getByTestId('admin-feature-toggle').click()
    await expect(page.getByTestId('admin-confirm-dialog')).toContainText('引力精选')
    await page.getByTestId('admin-confirm-submit').click()
    await expect(featureState).toHaveAttribute('data-featured', 'true', { timeout: 10_000 })
    await expect(panel.getByTestId('admin-feature-toggle')).toHaveText('取消加精')

    await panel.getByTestId('resolve-choice-remove').click()
    await panel.getByTestId('resolve-submit-btn').click()
    await expect(page.getByTestId('admin-confirm-dialog')).toBeVisible()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('admin-toast')).toContainText('已处置')
    await expect(postRow).toHaveCount(0)

    // 3. 举报队列：私信单条审计边界（含顶部提示、只含单条、不含前后文、无隐藏选项）
    await page.getByTestId('report-filter-dm_message').click()
    const dmRow = page.locator(`[data-testid="report-row"][data-target-id="${midMsg.message.id}"]`)
    await expect(dmRow).toBeVisible({ timeout: 10_000 })
    await dmRow.click()

    await expect(panel.getByTestId('report-single-msg-audit-banner')).toContainText('仅用于处理举报')
    await expect(panel.getByTestId('report-single-message-text')).toContainText(dmMiddle)
    const panelText = await panel.innerText()
    expect(panelText).not.toContain(dmBefore)
    expect(panelText).not.toContain(dmAfter)
    await expect(panel.getByTestId('resolve-choice-remove')).toHaveCount(0)

    await panel.getByTestId('resolve-choice-dismiss').click()
    await panel.getByTestId('resolve-submit-btn').click()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('admin-toast')).toContainText('已处置')
    await expect(dmRow).toHaveCount(0)

    // 4. 用户管理：搜索、强制下线（吊销会话）与封禁处罚
    await page.getByTestId('admin-nav-users').click()
    await expect(page.getByRole('heading', { level: 1, name: '用户管理' })).toBeVisible()
    await page.getByTestId('user-search-input').fill(userA.sliceId)
    await page.getByTestId('user-search-submit').click()
    await expect(page.getByTestId('admin-user-card')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('admin-user-name')).toContainText('后台测试甲')
    // 隐私红线：绝不显示明文邮箱与高精度坐标
    const userCardText = await page.getByTestId('admin-user-card').innerText()
    expect(userCardText).not.toContain(userA.email)
    expect(userCardText).not.toMatch(/\b\d{2,3}\.\d{5,}\b/)

    // 强制下线 → 会话立即失效（401）且无处罚行
    await page.getByTestId('user-force-logout-btn').click()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('admin-toast')).toContainText('已强制下线')
    await expect(page.getByTestId('user-no-active-penalty')).toBeVisible()
    const afterLogoutCheck = await userApi(userA, 'GET', `/api/notifications?visitorId=${userA.id}`)
    expect(afterLogoutCheck.status).toBe(401)

    // 执行封禁（3 级 · 30 天）
    await page.getByTestId('user-penalty-kind-ban').click()
    await page.getByTestId('user-penalty-reason').fill('自动化端到端验证封禁流程与申诉解封闭环')
    await page.getByTestId('user-penalty-submit').click()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('user-active-penalty')).toBeVisible({ timeout: 10_000 })

    // 5. 无会话公开申诉 POST /api/appeals（恒 202）→ 申诉处理模块通过自动解封
    const appealReason = `E2E 自动化申诉复核理由_${Date.now()}`
    const appealIp = `203.0.113.${(Math.floor(Date.now() / 1000) % 200) + 20}`
    const appealRes = await fetch(`${API_BASE}/api/appeals`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        'x-gs-requested-with': 'fetch',
        'content-type': 'application/json',
        'x-forwarded-for': appealIp,
      },
      body: JSON.stringify({ sliceId: userA.sliceId, reason: appealReason }),
    })
    expect(appealRes.status).toBe(202)

    await page.getByTestId('admin-nav-appeals').click()
    await expect(page.getByRole('heading', { level: 1, name: '申诉处理' })).toBeVisible()
    const appealRow = page.getByTestId('appeal-row').filter({ hasText: appealReason }).first()
    await expect(appealRow).toBeVisible({ timeout: 10_000 })
    await appealRow.click()
    await expect(page.getByTestId('appeal-detail-reason')).toContainText(appealReason)
    await page.getByTestId('appeal-choice-approve').click()
    await page.getByTestId('appeal-note-input').fill('核实通过自动解封')
    await page.getByTestId('appeal-decide-submit').click()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('admin-toast')).toContainText('申诉已通过并自动解封')

    // 6. 靓号指派：选择预留豹子号段（连 5 个 8 + 随机 3 位）→ 检测可用 → 二次确认 → 写入审计
    const suffix3 = String(Math.floor(Math.random() * 899 + 100))
    const candidatePrettyId = `GS88888${suffix3}`
    await page.getByTestId('admin-nav-slice-id').click()
    await expect(page.getByRole('heading', { level: 1, name: '靓号指派' })).toBeVisible()
    await page.getByTestId('user-search-input').fill(userA.id)
    await page.getByTestId('user-search-submit').click()
    await expect(page.getByTestId('slice-id-assign-form')).toBeVisible({ timeout: 10_000 })

    await page.getByTestId('slice-id-candidate-input').fill(candidatePrettyId)
    await expect(page.getByTestId('slice-id-check-status')).toContainText('可指派', { timeout: 10_000 })
    await page.getByTestId('slice-id-assign-submit').click()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('slice-id-success-card')).toContainText('已写入审计')
    await expect(page.getByTestId('slice-id-success-card')).toContainText(candidatePrettyId)

    // 6.5 V1.3-1 轻量运营项：公告发布与下线、内测邀请码生成与停用、违规资料重置
    await page.getByTestId('admin-nav-announcements').click()
    await expect(page.getByRole('heading', { level: 1, name: '公告横幅' })).toBeVisible()
    const annTitle = `E2E内测公告_${Date.now()}`
    await page.getByTestId('admin-ann-title').fill(annTitle)
    await page.getByTestId('admin-ann-body').fill('自动化验收公告内容')
    await page.getByTestId('admin-ann-submit').click()
    await expect(page.getByTestId('admin-toast')).toContainText('公告已发布')
    await expect(page.getByTestId('admin-announcements-list')).toContainText(annTitle)
    // 清理：立刻下线避免干扰后续其他用例
    await page.getByTestId('admin-announcements-list').getByRole('button', { name: '下线' }).first().click()
    await expect(page.getByTestId('admin-toast')).toContainText('公告已下线')

    await page.getByTestId('admin-nav-invites').click()
    await expect(page.getByRole('heading', { level: 1, name: '内测邀请码' })).toBeVisible()
    const customInvite = `E2E-${String(Date.now()).slice(-6)}`
    await page.getByTestId('admin-invite-custom').fill(customInvite)
    await page.getByTestId('admin-invite-max-uses').fill('5')
    await page.getByTestId('admin-invite-submit').click()
    await expect(page.getByTestId('admin-toast')).toContainText('已生成 1 个邀请码')
    await expect(page.getByTestId('admin-invites-list')).toContainText(customInvite)
    await page.getByTestId(`admin-invite-disable-${customInvite}`).click()
    await expect(page.getByTestId('admin-toast')).toContainText(`已停用 ${customInvite}`)

    await page.getByTestId('admin-nav-users').click()
    await page.getByTestId('user-search-input').fill(userA.id)
    await page.getByTestId('user-search-submit').click()
    await expect(page.getByTestId('user-profile-reset-form')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('reset-nickname-checkbox').check()
    await page.getByTestId('user-reset-reason-input').fill('自动化验收重置昵称')
    await page.getByTestId('user-profile-reset-submit').click()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId('admin-toast')).toContainText('已重置资料')

    // 6.8 V1.3-2 机审复审队列 / 官方专题管理 / 运维健康与 R4 推荐漏斗标签页验收
    await page.getByTestId('admin-nav-moderation').click()
    await expect(page.getByRole('heading', { level: 1, name: '机审复审队列' })).toBeVisible()

    await page.getByTestId('admin-nav-collections').click()
    await expect(page.getByRole('heading', { level: 1, name: '广场官方精选专题（P7）' })).toBeVisible()
    // code-v1.3-6b L-3 / L-4：新建临时专题 → 点删除 → 二次确认弹窗 → 确认移除且焦点落回页标题而非 body
    const tmpSlug = `e2e-del-${String(Date.now()).slice(-6)}`
    await page.getByTestId('collection-slug-input').fill(tmpSlug)
    await page.getByTestId('collection-title-input').fill('临时删专题验证')
    await page.getByTestId('collection-create-btn').click()
    await expect(page.getByTestId(`collection-delete-${tmpSlug}`)).toBeVisible({ timeout: 10_000 })
    await page.getByTestId(`collection-delete-${tmpSlug}`).click()
    await expect(page.getByTestId('admin-confirm-dialog')).toBeVisible()
    await page.getByTestId('admin-confirm-submit').click()
    await expect(page.getByTestId(`collection-delete-${tmpSlug}`)).toHaveCount(0, { timeout: 10_000 })
    await expect(page.getByRole('heading', { level: 1, name: '广场官方精选专题（P7）' })).toBeFocused()

    await page.getByTestId('admin-nav-ops').click()
    await expect(page.getByRole('heading', { level: 1, name: '运维健康与 R4 脱敏推荐漏斗' })).toBeVisible()

    // 7. 锁定退出：回到解锁门并清空 sessionStorage 口令
    await page.getByTestId('admin-lock-btn').click()
    await expect(page.getByTestId('admin-unlock-gate')).toBeVisible()
    expect(await page.evaluate(() => sessionStorage.getItem('gs.admin.token'))).toBeNull()
    expect(consoleErrors).toEqual([])
  })
})
