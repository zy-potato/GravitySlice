/**
 * V-AgentReviewer Stage 2 Step 6 管理后台接口与 SSE 实时事件流真 PG 16 + Redis 7 集成测试：
 * 1. 鉴权与安全防线：`X-GS-Admin-Token` 常量时间头鉴权、SSE/全接口严禁 URL query 传令牌（无头 403、带头+query 400）、
 *    写接口 CSRF/Origin 守卫（缺 `X-GS-Requested-With: fetch` 返回 403）、IP 失败滑窗防猜口令（429）；
 * 2. 提案列表/详情/两阶段人工裁决与 409 并发冲突：
 *    - 待审队列按部分索引 `(priority ASC, created_at ASC, id ASC)` 高优置顶 + HMAC 签名键集分页；
 *    - 并发双请求裁决同一提案：严格只有一个 200、另一个 409，且在 worker 执行 `execute` 前
 *      `agent_proposals.status` 必须保持 `'pending'`（绝不提前置 `confirmed`），只落胜者的 `decision_note`，
 *      `agent_steps.raw_json` 仅含结构化决定不含备注自由文本，并向 Redis Stream `xaddRun` 重投；
 *    - 嵌入式 worker 端到端闭环：`audit` 提案 `confirm` → `execute` 原子置 `confirmed` + `auto_hidden = true` + 审计日志；
 *      `brief` 多提案选择性批准（`approve: [p1]`，驳回 `p2`）→ 仅 `p1` 生效落库、`p2` 置 `dismissed`；
 * 3. 运行列表键集分页、步骤详情（剥离 `draft` 仅展示 `answer`/`brief`）与录制 JSONL 导出回放自洽：
 *    - 导出 `audit` / `brief` / `ask` 运行的 JSONL（`format = RECORDING_FORMAT`），直接喂给 `aegis-reviewer` 的
 *      `replayAny(recording)` 验证 `ok === true` 且 `diffs.length === 0`；
 * 4. `brief` / `ask` / `copilot` 触发与严格参数校验：
 *    - `initialBriefState` / `initialAskState` 校验失败返回 400，`ask` 仅接受管理员 1–500 字手写问题（拒绝额外 UGC 字段、绝不拼接 UGC）
 *      并落库 `agent_sessions`；`copilot/moderation/:id` 严格公域白名单（私域返回 403 `AGENT_PRIVATE_SCOPE`）；
 *    - `GS_AGENT_AUDIT_MODE=off` 时触发返回 503；
 * 5. 方案 B 熔断状态查询与手动复位（`GET /breaker`、`POST /breaker/reset` 未熔断 409、复位后窗计数清零与二次复位 409）
 *    及运维健康快照（`GET /health` 复用 `readAgentHealthSnapshot` + §10 队列/24h 指标）；
 * 6. SSE 实时事件流（`/api/admin/agent/events` 与 `/api/admin/agent/runs/:id/stream`）：
 *    - 覆盖嵌入式 worker 直推与跨进程 Redis Pub/Sub（`publishAgentEventToRedis`）推送，
 *      断言白名单投影零原文/零手机号/零坐标泄漏、不存在运行返回 404。
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  DecisionClient,
  RECORDING_FORMAT,
  ReviewClient,
  auditRunId,
  replayAny,
  type Recording,
  type RunEvent,
} from 'aegis-reviewer'

import { agentAuditStreamKey } from '../../server/src/agent/auditEnqueue'
import { publishAgentEventToRedis } from '../../server/src/agent/eventBus'
import {
  TEST_ADMIN_TOKEN,
  TEST_ALLOWED_ORIGIN,
  TEST_DATABASE_URL,
  createRegisteredClient,
  createTestServer,
  type TestPool,
  type TestServerContext,
} from './helpers'

const TEST_SALT = 'gs-agent-step6-admin-test-salt-do-not-use-prod'
const TEST_RO_PASSWORD = 'gs_agent_ro_step6_pass'

function buildRoleUrl(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl)
  u.username = role
  u.password = password
  return u.toString()
}

/**
 * 构造走真实 `DecisionClient` 管线的确定性假 L1：
 * 真实计算 `inputHash` 与 `L1_QUESTIONS_HASH`，确保 PG 导出的录制 JSONL 能直接通过 `replayAny` 逐字自洽回放。
 */
function makeReplayableL1(): DecisionClient {
  return new DecisionClient({
    name: 'fake-systemone',
    model: 'fake-jev-v1',
    async evaluate(state) {
      const isRisky = state.includes('广告触发词') || state.includes('高危触发词')
      const isHigh = state.includes('高危触发词')
      return {
        provider: 'fake-systemone',
        model: 'fake-jev-v1',
        answers: {
          violation: {
            type: 'choice',
            choice: isRisky ? 'spam_ad' : 'safe',
            confidence: 0.95,
            probabilities: isRisky ? { spam_ad: 0.95, safe: 0.05 } : { safe: 0.95, spam_ad: 0.05 },
          },
          severity: {
            type: 'score',
            score: isHigh ? 3 : isRisky ? 2 : 0,
            confidence: 0.95,
            probabilities: (isHigh ? { '3': 0.95 } : isRisky ? { '2': 0.95 } : { '0': 0.95 }) as Record<string, number>,
          },
          is_injection: { type: 'noul', noul: 0.01 },
          needs_human: { type: 'noul', noul: isRisky ? 0.9 : 0.02 },
        },
        usage: { inputTokens: 25, outputTokens: 8 },
      }
    },
  })
}

/**
 * 构造走真实 `ReviewClient` 管线的确定性假 L2（同时适配 `audit` / `brief` / `ask` 三张图）：
 * 根据提示词特征输出合法结构化 JSON，并由 `ReviewClient` 产出真实 `inputHash` / `before` 轨迹供 `replayAny` 回放。
 */
function makeReplayableL2(): ReviewClient {
  return new ReviewClient({
    name: 'fake-deepseek',
    model: 'fake-l2-v1',
    timeoutMs: 5_000,
    async chat(messages) {
      const sys = messages[0]?.content ?? ''
      const user = messages[messages.length - 1]?.content ?? ''

      // 1. brief 规划节点
      if (sys.includes('规划') || user.includes('步骤上限') || sys.includes('plan')) {
        return {
          provider: 'fake-deepseek',
          model: 'fake-l2-v1',
          content: JSON.stringify({
            steps: [
              { tool: 'get_overview', args: { days: 7 } },
              { tool: 'get_funnel', args: { days: 7 } },
              { tool: 'get_ops_health', args: {} },
              { tool: 'get_queue_stats', args: {} },
            ],
          }),
          usage: { promptTokens: 40, completionTokens: 28 },
        }
      }

      // 2. brief 撰写节点（附带 2 条提案用于验证选择性批准）
      if (sys.includes('简报') || user.includes('撰写') || sys.includes('summary')) {
        return {
          provider: 'fake-deepseek',
          model: 'fake-l2-v1',
          content: JSON.stringify({
            summary: '最近 7 天平台整体运行稳定，队列无明显异常 [R1] [R4]。',
            proposals: [
              {
                kind: 'ops_ticket',
                title: '核查审核队列巡检工单',
                body: '建议值班按例核查待审举报与提案队列 [R4]。',
                refs: ['R4'],
              },
              {
                kind: 'announcement',
                title: '社区安全例行提示',
                body: '请大家继续文明交流，共同维护社区氛围 [R1]。',
                refs: ['R1'],
              },
            ],
          }),
          usage: { promptTokens: 60, completionTokens: 45 },
        }
      }

      // 3. ask ReAct 节点：未调工具时先查 get_queue_stats，已有 R1 时直接作答并附 1 条提案
      if (sys.includes('action') || sys.includes('只读工具') || user.includes('问题')) {
        const hasR1 = user.includes('R1')
        const payload = hasR1
          ? {
              action: 'answer',
              answer: '已查询当前队列状态，待审工单均处于可控水位 [R1]。',
              proposal: {
                kind: 'ops_ticket',
                title: '问答巡检记录',
                body: '根据最新队列统计安排例行复核 [R1]。',
                refs: ['R1'],
              },
            }
          : {
              action: 'tool',
              tool: 'get_queue_stats',
              args: {},
              why: '查看当前队列统计数据',
            }
        return {
          provider: 'fake-deepseek',
          model: 'fake-l2-v1',
          content: JSON.stringify(payload),
          usage: { promptTokens: 50, completionTokens: 32 },
        }
      }

      // 4. audit 二轮审单
      const isHigh = user.includes('高危触发词')
      const isRisky = isHigh || user.includes('广告触发词')
      return {
        provider: 'fake-deepseek',
        model: 'fake-l2-v1',
        content: JSON.stringify(
          isHigh
            ? {
                labels: ['spam_ad'],
                severity: 3,
                route: 'high_risk',
                confidence: 0.96,
                reason: '检测到高危批量引流广告特征',
              }
            : isRisky
              ? {
                  labels: ['spam_ad'],
                  severity: 2,
                  route: 'escalate',
                  confidence: 0.9,
                  reason: '疑似商业引流内容，转人工复核',
                }
              : {
                  labels: [],
                  severity: 0,
                  route: 'allow',
                  confidence: 0.98,
                  reason: '正常同城交流内容',
                },
        ),
        usage: { promptTokens: 45, completionTokens: 20 },
      }
    },
  })
}

async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs = 8_000,
  intervalMs = 30,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let lastErr: unknown
  while (Date.now() < deadline) {
    try {
      const value = await fn()
      if (value) return value
    } catch (err) {
      lastErr = err
    }
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  if (lastErr) throw lastErr
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`)
}

function adminReadHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'X-GS-Admin-Token': TEST_ADMIN_TOKEN,
    ...extra,
  }
}

function adminWriteHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'X-GS-Admin-Token': TEST_ADMIN_TOKEN,
    'X-GS-Requested-With': 'fetch',
    Origin: TEST_ALLOWED_ORIGIN,
    'Content-Type': 'application/json',
    ...extra,
  }
}

interface ParsedSseFrame {
  event: string
  data: unknown
}

/**
 * 读取 SSE 响应流直到满足 `stopWhen`，随后主动 abort 断开连接避免测试挂起。
 */
async function collectSseFrames(
  url: string,
  headers: Record<string, string>,
  opts: {
    onConnected?: () => Promise<void> | void
    stopWhen: (frames: ParsedSseFrame[]) => boolean
    timeoutMs?: number
  },
): Promise<ParsedSseFrame[]> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 6_000)
  const frames: ParsedSseFrame[] = []

  try {
    const res = await fetch(url, { headers, signal: controller.signal })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type') ?? '').toContain('text/event-stream')
    const reader = res.body?.getReader()
    if (!reader) throw new Error('SSE response has no readable body')

    const decoder = new TextDecoder()
    let buffer = ''
    let triggered = false

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let sepIdx = buffer.indexOf('\n\n')
      while (sepIdx >= 0) {
        const block = buffer.slice(0, sepIdx)
        buffer = buffer.slice(sepIdx + 2)
        sepIdx = buffer.indexOf('\n\n')

        if (!block.trim() || block.startsWith(':')) continue
        let eventName = 'message'
        const dataLines: string[] = []
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim()
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
        }
        const rawData = dataLines.join('\n')
        let parsed: unknown = rawData
        try {
          parsed = JSON.parse(rawData)
        } catch {
          // keep raw string
        }
        frames.push({ event: eventName, data: parsed })

        if (!triggered && (eventName === 'connected' || eventName === 'snapshot')) {
          triggered = true
          if (opts.onConnected) {
            void Promise.resolve(opts.onConnected()).catch((e) => {
              controller.abort(e)
            })
          }
        }
        if (opts.stopWhen(frames)) {
          controller.abort()
          return frames
        }
      }
    }
    return frames
  } catch (err) {
    if (controller.signal.aborted && opts.stopWhen(frames)) {
      return frames
    }
    throw err
  } finally {
    clearTimeout(timeout)
  }
}

async function seedUser(pool: TestPool): Promise<string> {
  const id = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  const sliceId = `GS${Math.floor(10000000 + Math.random() * 89999999)}`
  await pool.query(
    `INSERT INTO users (id, is_registered, status, slice_id, name, avatar_seed, is_demo, created_at, updated_at)
     VALUES ($1::uuid, true, 'active', $2, '管理接口测试用户', 'seed06', false, $3::timestamptz, $3::timestamptz)`,
    [id, sliceId, nowIso],
  )
  return id
}

async function seedPost(pool: TestPool, authorId: string, text: string): Promise<string> {
  const id = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  await pool.query(
    `INSERT INTO posts (id, author_id, title, text, aspect, slice, category, auto_hidden, edit_count, is_demo, created_at)
     VALUES ($1::uuid, $2::uuid, '测试标题', $3, '1:1', 'coffee', 'share', false, 0, false, $4::timestamptz)`,
    [id, authorId, text, nowIso],
  )
  return id
}

describe('V-AgentReviewer Stage 2 Step 6: /api/admin/agent/* 管理接口与 SSE 实时事件流', () => {
  let env: TestServerContext
  let roUrl: string

  beforeAll(async () => {
    roUrl = buildRoleUrl(TEST_DATABASE_URL, 'gs_agent_ro', TEST_RO_PASSWORD)
    // 先起一个临时基础库连接确保迁移已建 gs_agent_ro 并设置本轮测试密码
    const boot = await createTestServer({
      withOtpObserver: true,
      enableAgentWorker: false,
      configOverrides: { agentAuditMode: 'off' },
    })
    await boot.pool.query(`ALTER ROLE gs_agent_ro WITH PASSWORD '${TEST_RO_PASSWORD}'`)
    await boot.close()

    env = await createTestServer({
      withOtpObserver: true,
      enableAgentWorker: true,
      agentL1: makeReplayableL1(),
      agentL2: makeReplayableL2(),
      configOverrides: {
        agentAuditMode: 'enforce',
        agentAutoHide: true,
        agentAuthorSalt: TEST_SALT,
        agentRoDatabaseUrl: roUrl,
        agentSampleRate: 0,
        agentJevConcurrency: 2,
        decisionApiKey: 'test-decision-key',
        llmApiKey: 'test-llm-key',
      },
    })
  })

  afterAll(async () => {
    await env.close()
  })

  beforeEach(async () => {
    await env.resetState()
    // resetState 清空了 Redis，补写一次最新心跳以便 health 接口能验证在线态
    await env.redis.set(
      `${env.config.agentStreamPrefix}:heartbeat`,
      JSON.stringify({ ts: env.now(), mode: 'enforce', hideAllowed: true }),
      'EX',
      300,
    )
    // 确保消费组在 flushdb 后仍存在（嵌入式 worker 循环遇到 NOGROUP 也会自动重建，这里显式建好消除首条等待）
    const streamKey = agentAuditStreamKey(env.config.agentStreamPrefix)
    await env.redis.xgroup('CREATE', streamKey, 'agent', '0', 'MKSTREAM').catch(() => undefined)
  })

  it('1. 鉴权防线：全接口要求 X-GS-Admin-Token 头，SSE 绝不接受 query token，写接口校验来源头，错口令触发 429', async () => {
    // 1) 无头访问读接口与 SSE 均返回 403
    for (const path of [
      '/api/admin/agent/health',
      '/api/admin/agent/breaker',
      '/api/admin/agent/proposals',
      '/api/admin/agent/runs',
      '/api/admin/agent/events',
      '/api/admin/agent/runs/nonexistent/stream',
    ]) {
      const res = await fetch(`${env.baseUrl}${path}`)
      expect(res.status).toBe(403)
    }

    // 2) SSE 仅把正确口令放进 URL query（不带头）→ 必须 403
    const sseQueryOnly = await fetch(
      `${env.baseUrl}/api/admin/agent/events?token=${encodeURIComponent(TEST_ADMIN_TOKEN)}`,
    )
    expect(sseQueryOnly.status).toBe(403)

    // 3) 即使带正确头、同时把 token 放进 query → 主动拒收 400 防止日志/代理泄露
    const sseBoth = await fetch(
      `${env.baseUrl}/api/admin/agent/events?token=${encodeURIComponent(TEST_ADMIN_TOKEN)}`,
      { headers: adminReadHeaders() },
    )
    expect(sseBoth.status).toBe(400)

    // 4) 写接口缺 X-GS-Requested-With: fetch → 403
    const noCsrfHeader = await fetch(`${env.baseUrl}/api/admin/agent/brief`, {
      method: 'POST',
      headers: {
        'X-GS-Admin-Token': TEST_ADMIN_TOKEN,
        Origin: TEST_ALLOWED_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kind: 'daily', days: 7 }),
    })
    expect(noCsrfHeader.status).toBe(403)

    // 5) 独立来源 IP 连续 10 次错误口令 → 触发 429 rate_limited（受 trustProxy 保护的回环 X-Forwarded-For）
    let got429 = false
    for (let i = 0; i < 11; i += 1) {
      const r = await fetch(`${env.baseUrl}/api/admin/agent/health`, {
        headers: {
          'X-GS-Admin-Token': 'wrong-admin-token-attempt',
          'X-Forwarded-For': '198.51.100.42',
        },
      })
      if (r.status === 429) {
        got429 = true
        break
      }
      expect(r.status).toBe(403)
    }
    expect(got429).toBe(true)
  })

  it('2. 审计提案端到端闭环：发帖 → 提案队列高优置顶 → 裁决 confirm 写 note → execute 原子隐藏并落审计，录制导出通过 replayAny', async () => {
    const { api, visitorId } = await createRegisteredClient(env, { nickname: '发帖作者' })
    const post = await api.createPost(visitorId, {
      title: '周末推广',
      text: '这是一条包含广告触发词的测试内容，用于验证人工裁决与录制回放',
      slice: 'coffee',
      category: 'share',
    })
    const expectedRunId = auditRunId({ type: 'post', id: post.id, contentVersion: 0 })

    // 等待嵌入式 worker 推进到 waiting_human 并建出 content_moderation 提案卡
    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [expectedRunId],
      )
      return r.rows[0]?.status === 'waiting_human' ? true : false
    })

    // 查询待审提案列表与详情
    const listRes = await fetch(`${env.baseUrl}/api/admin/agent/proposals?status=pending`, {
      headers: adminReadHeaders(),
    })
    expect(listRes.status).toBe(200)
    const listData = (await listRes.json()) as {
      items: Array<{ id: string; runId: string; status: string; kind: string }>
      nextCursor: string | null
    }
    const proposal = listData.items.find((p) => p.runId === expectedRunId)
    expect(proposal).toBeDefined()
    expect(proposal!.status).toBe('pending')
    expect(proposal!.kind).toBe('content_moderation')

    const detailRes = await fetch(`${env.baseUrl}/api/admin/agent/proposals/${proposal!.id}`, {
      headers: adminReadHeaders(),
    })
    expect(detailRes.status).toBe(200)
    const detailData = (await detailRes.json()) as {
      id: string
      runDetail: { id: string; status: string }
      siblingProposals: Array<{ id: string }>
    }
    expect(detailData.runDetail.id).toBe(expectedRunId)
    expect(detailData.runDetail.status).toBe('waiting_human')
    expect(detailData.siblingProposals.length).toBe(1)

    // 管理员裁决 confirm + note
    const adminNote = '人工复核确认为批量引流广告'
    const decideRes = await fetch(`${env.baseUrl}/api/admin/agent/proposals/${proposal!.id}/decide`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ decision: 'confirm', note: adminNote }),
    })
    expect(decideRes.status).toBe(200)
    const decideData = (await decideRes.json()) as { accepted: boolean; requeued: boolean; runId: string }
    expect(decideData.accepted).toBe(true)
    expect(decideData.requeued).toBe(true)
    expect(decideData.runId).toBe(expectedRunId)

    // 等待 worker 消费 xaddRun 重投消息并执行 execute → done
    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [expectedRunId],
      )
      return r.rows[0]?.status === 'done' ? true : false
    })

    // 核验副作用原子落库：提案 confirmed + 保留 decision_note、帖子 auto_hidden = true、审计日志写入
    const propDb = await env.pool.query<{
      status: string
      decision_note: string | null
      decided_by: string | null
    }>(`SELECT status, decision_note, decided_by FROM public.agent_proposals WHERE id = $1::uuid`, [
      proposal!.id,
    ])
    expect(propDb.rows[0]?.status).toBe('confirmed')
    expect(propDb.rows[0]?.decision_note).toBe(adminNote)
    expect(propDb.rows[0]?.decided_by).toBe('admin')

    const postDb = await env.pool.query<{ auto_hidden: boolean }>(
      `SELECT auto_hidden FROM public.posts WHERE id = $1::uuid`,
      [post.id],
    )
    expect(postDb.rows[0]?.auto_hidden).toBe(true)

    // 核验 agent_steps 人工步骤 raw_json 绝不含管理员自由文本备注（HOST-INTEGRATION §3.4）
    const humanStep = await env.pool.query<{ worker: string; raw_json: Record<string, unknown> }>(
      `SELECT worker, raw_json FROM public.agent_steps WHERE run_id = $1 AND worker LIKE 'human:%'`,
      [expectedRunId],
    )
    expect(humanStep.rows.length).toBe(1)
    expect(JSON.stringify(humanStep.rows[0]?.raw_json)).not.toContain(adminNote)

    // 已终态再次裁决 → 必须返回 409 conflict
    const secondDecide = await fetch(`${env.baseUrl}/api/admin/agent/proposals/${proposal!.id}/decide`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ decision: 'dismiss', note: '迟到覆盖尝试' }),
    })
    expect(secondDecide.status).toBe(409)

    // 导出录制 JSONL 并用 aegis-reviewer 的 replayAny 做离线回放自洽检验（HOST-INTEGRATION §6）
    const recRes = await fetch(`${env.baseUrl}/api/admin/agent/runs/${expectedRunId}/recording`, {
      headers: adminReadHeaders(),
    })
    expect(recRes.status).toBe(200)
    expect(recRes.headers.get('content-type') ?? '').toContain('application/x-ndjson')
    const jsonl = await recRes.text()
    const lines = jsonl.trim().split('\n')
    expect(lines.length).toBe(1)
    const exported = JSON.parse(lines[0]!) as { id: string; recording: Recording<unknown> }
    expect(exported.id).toBe(expectedRunId)
    expect(exported.recording.format).toBe(RECORDING_FORMAT)

    const replayReport = await replayAny(exported.recording, { sampleRate: 0 })
    expect(replayReport.ok).toBe(true)
    expect(replayReport.diffs).toEqual([])
    expect(replayReport.replayed).toBeGreaterThan(0)
  })

  it('3. 并发裁决 409 冲突与「绝不在 execute 前提前置 confirmed」红线验证（无 worker 消费静态检验）', async () => {
    // 启一个不消费队列的独立 API 实例（enableAgentWorker: false），精确检验 resume 后、execute 前的数据库状态
    const apiOnly = await createTestServer({
      withOtpObserver: false,
      enableAgentWorker: false,
      configOverrides: {
        agentAuditMode: 'propose',
        agentAuthorSalt: TEST_SALT,
        agentRoDatabaseUrl: roUrl,
        agentStreamPrefix: 'gs:agent:test:race',
      },
    })

    try {
      const authorId = await seedUser(apiOnly.pool)
      const postId = await seedPost(apiOnly.pool, authorId, '并发裁决测试帖')
      const runId = `race-run-${crypto.randomUUID().slice(0, 8)}`
      const proposalId = crypto.randomUUID()
      const nowIso = apiOnly.isoNow()

      const initialState = {
        runId,
        target: { type: 'post', id: postId, contentVersion: 0 },
        reasons: [],
        versions: { graph: 'audit-1', policy: 'policy-v1.1', thresholds: 'thr-v0.3', lexicon: 'lex-v1.2', models: { jev: 'fake-jev-v1', l2: 'fake-l2-v1' } },
        usage: { jevInputTokens: 0, jevOutputTokens: 0, l2PromptTokens: 0, l2CompletionTokens: 0 },
      }
      const waitingState = {
        ...initialState,
        finalRoute: 'escalate',
        proposalId,
      }

      await apiOnly.pool.query(
        `INSERT INTO public.agent_runs
           (id, graph, graph_version, status, current_node, step_count, attempts,
            initial_state_json, state_json, interrupt_json, target_type, target_id, content_version, final_route, created_at, updated_at)
         VALUES
           ($1, 'audit', 'audit-1', 'waiting_human', 'await_human', 5, 0,
            $2::jsonb, $3::jsonb, $4::jsonb, 'post', $5, 0, 'escalate', $6::timestamptz, $6::timestamptz)`,
        [
          runId,
          JSON.stringify(initialState),
          JSON.stringify(waitingState),
          JSON.stringify({ kind: 'audit_review', runId, proposalId }),
          postId,
          nowIso,
        ],
      )
      await apiOnly.pool.query(
        `INSERT INTO public.agent_proposals
           (id, run_id, kind, slot, priority, payload_json, status, created_at)
         VALUES ($1::uuid, $2, 'content_moderation', 0, 'high', '{}'::jsonb, 'pending', $3::timestamptz)`,
        [proposalId, runId, nowIso],
      )

      // 同时发出两条互斥裁决请求（confirm vs dismiss）
      const [resA, resB] = await Promise.all([
        fetch(`${apiOnly.baseUrl}/api/admin/agent/proposals/${proposalId}/decide`, {
          method: 'POST',
          headers: adminWriteHeaders(),
          body: JSON.stringify({ decision: 'confirm', note: '管理员A确认' }),
        }),
        fetch(`${apiOnly.baseUrl}/api/admin/agent/proposals/${proposalId}/decide`, {
          method: 'POST',
          headers: adminWriteHeaders(),
          body: JSON.stringify({ decision: 'dismiss', note: '管理员B驳回' }),
        }),
      ])

      const statuses = [resA.status, resB.status].sort((a, b) => a - b)
      expect(statuses).toEqual([200, 409])
      const winnerIsA = resA.status === 200
      const expectedNote = winnerIsA ? '管理员A确认' : '管理员B驳回'
      const expectedDecision = winnerIsA ? 'confirm' : 'dismiss'

      // 关键红线断言：execute 尚未运行，agent_proposals.status 必须仍是 'pending'（绝不能提前改 confirmed/dismissed）
      const propRow = await apiOnly.pool.query<{
        status: string
        decided_by: string | null
        decision_note: string | null
      }>(`SELECT status, decided_by, decision_note FROM public.agent_proposals WHERE id = $1::uuid`, [
        proposalId,
      ])
      expect(propRow.rows[0]?.status).toBe('pending')
      expect(propRow.rows[0]?.decided_by).toBeNull()
      // 败者绝不能覆盖胜者的 decision_note
      expect(propRow.rows[0]?.decision_note).toBe(expectedNote)

      // 运行已推进至 queued / execute 且写入了恰好 1 条人工 step（raw_json 零 note）
      const runRow = await apiOnly.pool.query<{ status: string; current_node: string; step_count: number }>(
        `SELECT status, current_node, step_count FROM public.agent_runs WHERE id = $1`,
        [runId],
      )
      expect(runRow.rows[0]?.status).toBe('queued')
      expect(runRow.rows[0]?.current_node).toBe('execute')
      expect(Number(runRow.rows[0]?.step_count)).toBe(6)

      const stepRow = await apiOnly.pool.query<{ worker: string; raw_json: { decision?: Record<string, unknown> } }>(
        `SELECT worker, raw_json FROM public.agent_steps WHERE run_id = $1 AND seq = 6`,
        [runId],
      )
      expect(stepRow.rows[0]?.worker).toBe('human:admin')
      expect(stepRow.rows[0]?.raw_json?.decision).toEqual({ decision: expectedDecision, by: 'admin' })

      // 验证 Redis Stream 收到了 xaddRun 重投消息且载荷零正文
      const streamKey = agentAuditStreamKey('gs:agent:test:race')
      const entries = (await apiOnly.redis.xrange(streamKey, '-', '+')) as Array<[string, string[]]>
      expect(entries.length).toBe(1)
      expect(entries[0]![1]).toEqual(['run_id', runId, 'graph', 'audit'])
    } finally {
      await apiOnly.close()
    }
  })

  it('4. brief 与 ask 触发校验（400/503）、端到端执行（不暴露 draft）、选择性批准、录制回放与 copilot 公域白名单', async () => {
    // 4.1 brief 非法参数 → initialBriefState 校验失败返回 400
    for (const badBrief of [
      { kind: 'weekly', days: 7 },
      { kind: 'daily', days: 0 },
      { kind: 'daily', days: 31 },
      { kind: 'daily', days: 7, focus: 'x'.repeat(201) },
      { kind: 'daily', days: 7, extraUgc: '不应该接受额外字段' },
    ]) {
      const r = await fetch(`${env.baseUrl}/api/admin/agent/brief`, {
        method: 'POST',
        headers: adminWriteHeaders(),
        body: JSON.stringify(badBrief),
      })
      expect(r.status).toBe(400)
    }

    // 4.2 ask 非法参数 → initialAskState 校验失败返回 400，且严格拒绝额外 UGC 字段
    for (const badAsk of [
      { question: '' },
      { question: '   ' },
      { question: '问'.repeat(501) },
      { question: '查看最近队列', deadlineMs: 300_001 },
      { question: '查看最近队列', deadlineMs: 0 },
      { question: '帮我审这条帖', postText: '禁止把 UGC 正文拼进问题' },
    ]) {
      const r = await fetch(`${env.baseUrl}/api/admin/agent/ask`, {
        method: 'POST',
        headers: adminWriteHeaders(),
        body: JSON.stringify(badAsk),
      })
      expect(r.status).toBe(400)
    }

    // 4.3 触发 brief（生成 2 条提案）→ 人工选择性批准第 1 条（ops_ticket）、驳回第 2 条（announcement）→ 录制回放自洽
    const briefTrigger = await fetch(`${env.baseUrl}/api/admin/agent/brief`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ kind: 'daily', days: 7, focus: '关注待审队列' }),
    })
    expect(briefTrigger.status).toBe(202)
    const { runId: briefRunId } = (await briefTrigger.json()) as { runId: string; graph: string }

    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [briefRunId],
      )
      return r.rows[0]?.status === 'waiting_human' ? true : false
    })

    // 检查 GET /runs/:id 绝不暴露 state.draft 或 steps[].update.draft（HOST-INTEGRATION §9）
    const briefDetailRes = await fetch(`${env.baseUrl}/api/admin/agent/runs/${briefRunId}`, {
      headers: adminReadHeaders(),
    })
    expect(briefDetailRes.status).toBe(200)
    const briefDetail = (await briefDetailRes.json()) as {
      state: Record<string, unknown>
      steps: Array<{ update: Record<string, unknown> }>
      proposals: Array<{ id: string; kind: string; status: string }>
    }
    expect(briefDetail.state.draft).toBeUndefined()
    expect(briefDetail.state.brief).toBeDefined()
    expect(briefDetail.steps.every((s) => !('draft' in (s.update ?? {})))).toBe(true)
    expect(briefDetail.proposals.length).toBe(2)

    const [pTicket, pAnn] = briefDetail.proposals
    expect(pTicket!.kind).toBe('ops_ticket')
    expect(pAnn!.kind).toBe('announcement')

    // 仅批准 pTicket，驳回 pAnn；传非法提案 id 先验证返回 400
    const badApprove = await fetch(`${env.baseUrl}/api/admin/agent/proposals/${pTicket!.id}/decide`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ approve: [crypto.randomUUID()] }),
    })
    expect(badApprove.status).toBe(400)

    const okApprove = await fetch(`${env.baseUrl}/api/admin/agent/proposals/${pTicket!.id}/decide`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ approve: [pTicket!.id], note: '只落工单，暂不发公告' }),
    })
    expect(okApprove.status).toBe(200)

    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [briefRunId],
      )
      return r.rows[0]?.status === 'done' ? true : false
    })

    const briefPropsDb = await env.pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM public.agent_proposals WHERE run_id = $1 ORDER BY slot ASC`,
      [briefRunId],
    )
    expect(briefPropsDb.rows).toEqual([
      { id: pTicket!.id, status: 'confirmed' },
      { id: pAnn!.id, status: 'dismissed' },
    ])
    const annCount = await env.pool.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM public.admin_announcements`)
    expect(annCount.rows[0]?.cnt).toBe(0)

    const briefRecRes = await fetch(`${env.baseUrl}/api/admin/agent/runs/${briefRunId}/recording`, {
      headers: adminReadHeaders(),
    })
    const briefExported = JSON.parse((await briefRecRes.text()).trim()) as { recording: Recording<unknown> }
    const briefReplay = await replayAny(briefExported.recording)
    expect(briefReplay.diffs).toEqual([])
    expect(briefReplay.ok).toBe(true)

    // 4.4 触发 ask（仅管理员手写问题）→ 创建 agent_sessions → 驱动至 waiting_human → 批准完成 → 验证不暴露 draft & 回放自洽
    const askTrigger = await fetch(`${env.baseUrl}/api/admin/agent/ask`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ question: '看看当前审核和举报队列是否积压？', deadlineMs: 60_000 }),
    })
    expect(askTrigger.status).toBe(202)
    const { runId: askRunId, sessionId } = (await askTrigger.json()) as {
      runId: string
      sessionId: string
      graph: string
    }
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/)

    const sessDb = await env.pool.query<{ admin_id: string }>(
      `SELECT admin_id FROM public.agent_sessions WHERE id = $1::uuid`,
      [sessionId],
    )
    expect(sessDb.rows[0]?.admin_id).toBe('admin')

    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [askRunId],
      )
      return r.rows[0]?.status === 'waiting_human' ? true : false
    })

    const askDetailRes = await fetch(`${env.baseUrl}/api/admin/agent/runs/${askRunId}`, {
      headers: adminReadHeaders(),
    })
    const askDetail = (await askDetailRes.json()) as {
      state: { answer?: { source: string; text: string }; draft?: unknown }
      proposals: Array<{ id: string }>
    }
    expect(askDetail.state.draft).toBeUndefined()
    expect(askDetail.state.answer?.text).toContain('队列状态')

    const askDecide = await fetch(
      `${env.baseUrl}/api/admin/agent/proposals/${askDetail.proposals[0]!.id}/decide`,
      {
        method: 'POST',
        headers: adminWriteHeaders(),
        body: JSON.stringify({ decision: 'confirm', note: '批准问答巡检工单' }),
      },
    )
    expect(askDecide.status).toBe(200)

    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [askRunId],
      )
      return r.rows[0]?.status === 'done' ? true : false
    })

    const askRecRes = await fetch(`${env.baseUrl}/api/admin/agent/runs/${askRunId}/recording`, {
      headers: adminReadHeaders(),
    })
    const askExported = JSON.parse((await askRecRes.text()).trim()) as { recording: Recording<unknown> }
    const askReplay = await replayAny(askExported.recording)
    expect(askReplay.ok).toBe(true)
    expect(askReplay.diffs).toEqual([])

    // 4.5 copilot/moderation/:id 公域白名单：私域 dm_message 返回 403 AGENT_PRIVATE_SCOPE，公域 post 返回 202
    const userId = await seedUser(env.pool)
    const pubPostId = await seedPost(env.pool, userId, '公开协审测试帖')
    const dmReportId = crypto.randomUUID()
    const pubReportId = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO public.reports (id, reporter_id, target_type, target_id, reason, status, created_at)
       VALUES
         ($1::uuid, $3::uuid, 'dm_message', $4::uuid, '私信举报', 'open', now()),
         ($2::uuid, $3::uuid, 'post', $5::uuid, '帖子举报', 'open', now())`,
      [dmReportId, pubReportId, userId, crypto.randomUUID(), pubPostId],
    )

    const dmCopilot = await fetch(`${env.baseUrl}/api/admin/agent/copilot/moderation/${dmReportId}`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({}),
    })
    expect(dmCopilot.status).toBe(403)
    expect(await dmCopilot.text()).toContain('AGENT_PRIVATE_SCOPE')

    const pubCopilot = await fetch(`${env.baseUrl}/api/admin/agent/copilot/moderation/${pubReportId}`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({}),
    })
    expect(pubCopilot.status).toBe(202)
    const pubCopilotBody = (await pubCopilot.json()) as { runId: string; graph: string }
    expect(pubCopilotBody.graph).toBe('audit')
    expect(pubCopilotBody.runId).toBe(auditRunId({ type: 'post', id: pubPostId, contentVersion: 0 }))

    // 4.6 GS_AGENT_AUDIT_MODE=off → 触发返回 503 AGENT_DISABLED
    const offEnv = await createTestServer({
      enableAgentWorker: false,
      configOverrides: { agentAuditMode: 'off' },
    })
    try {
      const offRes = await fetch(`${offEnv.baseUrl}/api/admin/agent/ask`, {
        method: 'POST',
        headers: adminWriteHeaders(),
        body: JSON.stringify({ question: '测试关闭态' }),
      })
      expect(offRes.status).toBe(503)
    } finally {
      await offEnv.close()
    }
  })

  it('5. 运行列表键集分页（零重复/零漏行、跨筛选游标拦截）与健康快照（readAgentHealthSnapshot + §10 指标）', async () => {
    const baseMs = env.now()
    // 构造 5 条运行（含 2 条同毫秒时间戳测试键集分页稳定性 + 1 条 sig.input_overflow 放行样本）
    const insertedIds: string[] = []
    for (let i = 0; i < 5; i += 1) {
      const id = `page-run-${i}-${crypto.randomUUID().slice(0, 6)}`
      insertedIds.push(id)
      const tsIso = new Date(baseMs - (i < 2 ? 1000 : i * 1000)).toISOString()
      const stateJson =
        i === 0
          ? { reasons: ['R1>R10', 'force:sig.input_overflow'], finalRoute: 'allow' }
          : { reasons: ['R11'], finalRoute: 'allow' }
      await env.pool.query(
        `INSERT INTO public.agent_runs
           (id, graph, graph_version, status, current_node, step_count, attempts,
            initial_state_json, state_json, final_route, tokens, created_at, updated_at)
         VALUES
           ($1, 'audit', 'audit-1', 'done', 'END', 4, $2, '{}'::jsonb, $3::jsonb, 'allow',
            '{"jevInputTokens":10,"jevOutputTokens":5,"l2PromptTokens":30,"l2CompletionTokens":10}'::jsonb,
            $4::timestamptz, $4::timestamptz)`,
        [id, i === 1 ? 2 : 0, JSON.stringify(stateJson), tsIso],
      )
    }

    // 以 limit=2 键集翻页遍历全部 5 条
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const url = new URL(`${env.baseUrl}/api/admin/agent/runs`)
      url.searchParams.set('graph', 'audit')
      url.searchParams.set('limit', '2')
      if (cursor) url.searchParams.set('cursor', cursor)
      const r = await fetch(url, { headers: adminReadHeaders() })
      expect(r.status).toBe(200)
      const page = (await r.json()) as { items: Array<{ id: string }>; nextCursor: string | null }
      for (const item of page.items) seen.push(item.id)
      // 在第 1 页拿到的游标换一个筛选条件提交，必须被 HMAC 作用域绑定拒绝（400）
      if (pages === 0 && page.nextCursor) {
        const crossFilter = await fetch(
          `${env.baseUrl}/api/admin/agent/runs?graph=brief&cursor=${encodeURIComponent(page.nextCursor)}`,
          { headers: adminReadHeaders() },
        )
        expect(crossFilter.status).toBe(400)
      }
      cursor = page.nextCursor
      pages += 1
    } while (cursor && pages < 10)

    expect(seen.length).toBe(5)
    expect(new Set(seen).size).toBe(5)
    for (const id of insertedIds) expect(seen).toContain(id)

    // overflowAllow=true 精确命中 sig.input_overflow 放行样本
    const ovRes = await fetch(`${env.baseUrl}/api/admin/agent/runs?overflowAllow=true`, {
      headers: adminReadHeaders(),
    })
    expect(ovRes.status).toBe(200)
    const ovBody = (await ovRes.json()) as { items: Array<{ id: string }> }
    expect(ovBody.items.map((x) => x.id)).toEqual([insertedIds[0]])

    // 健康快照（readAgentHealthSnapshot + §10 24h 指标）
    const healthRes = await fetch(`${env.baseUrl}/api/admin/agent/health`, {
      headers: adminReadHeaders(),
    })
    expect(healthRes.status).toBe(200)
    const health = (await healthRes.json()) as {
      mode: string
      autoHide: boolean
      heartbeatAlive: boolean
      covering: boolean
      breakerState: string
      tokens24h: { total: number; byGraph: Record<string, { runs: number; tokens: number }> }
      metrics24h: { totalRuns: number; retryRuns: number; overflowAllowRuns: number }
      worker: { embeddedEnabled: boolean; registeredGraphs: Array<{ graph: string }> }
    }
    expect(health.mode).toBe('enforce')
    expect(health.autoHide).toBe(true)
    expect(health.heartbeatAlive).toBe(true)
    expect(health.covering).toBe(true)
    expect(health.breakerState).toBe('closed')
    expect(health.tokens24h.total).toBe(5 * 55)
    expect(health.metrics24h.totalRuns).toBe(5)
    expect(health.metrics24h.retryRuns).toBe(1)
    expect(health.metrics24h.overflowAllowRuns).toBe(1)
    expect(health.worker.embeddedEnabled).toBe(true)
    expect(health.worker.registeredGraphs.map((g) => g.graph).sort()).toEqual(['ask', 'audit', 'brief'])
  })

  it('6. 方案 B 熔断状态查询与手动复位（未熔断 409 → trip 后复位 200 → 窗口归零与二次复位 409）', async () => {
    // 初始 closed，直接 reset 必须返回 409
    const initRes = await fetch(`${env.baseUrl}/api/admin/agent/breaker`, {
      headers: adminReadHeaders(),
    })
    expect(initRes.status).toBe(200)
    const initView = (await initRes.json()) as { state: string; window: { hides: number } }
    expect(initView.state).toBe('closed')
    expect(initView.window.hides).toBe(0)

    const earlyReset = await fetch(`${env.baseUrl}/api/admin/agent/breaker/reset`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ note: '未熔断误点' }),
    })
    expect(earlyReset.status).toBe(409)

    // 写入 5 条 hide 与 1 条 trip 模拟触发熔断
    const baseMs = env.now() - 60_000
    for (let i = 0; i < 5; i += 1) {
      await env.pool.query(
        `INSERT INTO public.agent_breaker_events (id, kind, run_id, actor, created_at)
         VALUES ($1::uuid, 'hide', $2, 'agent', $3::timestamptz)`,
        [crypto.randomUUID(), `trip-hide-${i}`, new Date(baseMs + i * 1000).toISOString()],
      )
    }
    await env.pool.query(
      `INSERT INTO public.agent_breaker_events (id, kind, run_id, actor, created_at)
       VALUES ($1::uuid, 'trip', 'trip-hide-4', 'agent', $2::timestamptz)`,
      [crypto.randomUUID(), new Date(baseMs + 6_000).toISOString()],
    )

    const trippedRes = await fetch(`${env.baseUrl}/api/admin/agent/breaker`, {
      headers: adminReadHeaders(),
    })
    const trippedView = (await trippedRes.json()) as {
      state: string
      window: { hides: number }
      lastTripAt: string | null
    }
    expect(trippedView.state).toBe('tripped')
    expect(trippedView.window.hides).toBe(5)
    expect(trippedView.lastTripAt).not.toBeNull()

    // 手动复位
    const resetRes = await fetch(`${env.baseUrl}/api/admin/agent/breaker/reset`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ note: '已排查误报规则，手动恢复' }),
    })
    expect(resetRes.status).toBe(200)
    const resetData = (await resetRes.json()) as { state: string; actor: string; resetAt: string }
    expect(resetData.state).toBe('closed')
    expect(resetData.actor).toBe('admin')

    // 复位后 window.hides 受 lastResetAt 下界截断归零，二次复位返回 409，并记录 admin_audit_logs
    const afterRes = await fetch(`${env.baseUrl}/api/admin/agent/breaker`, {
      headers: adminReadHeaders(),
    })
    const afterView = (await afterRes.json()) as {
      state: string
      window: { hides: number }
      lastResetAt: string | null
    }
    expect(afterView.state).toBe('closed')
    expect(afterView.window.hides).toBe(0)
    expect(afterView.lastResetAt).not.toBeNull()

    const dupReset = await fetch(`${env.baseUrl}/api/admin/agent/breaker/reset`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({}),
    })
    expect(dupReset.status).toBe(409)

    const auditLog = await env.pool.query<{ action: string }>(
      `SELECT action FROM public.admin_audit_logs WHERE action = 'agent_breaker_reset'`,
    )
    expect(auditLog.rows.length).toBe(1)
  })

  it('7. SSE 实时事件流：嵌入式 worker 直推 + 跨进程 Redis Pub/Sub 扇出，白名单投影严守零原文/PII/坐标红线', async () => {
    // 7.1 不存在的运行流返回 404
    const missingStream = await fetch(`${env.baseUrl}/api/admin/agent/runs/does-not-exist/stream`, {
      headers: adminReadHeaders(),
    })
    expect(missingStream.status).toBe(404)

    // 7.2 订阅全局 /events，发一条正常帖触发嵌入式 worker 实时推流，同时模拟独立 worker 经 Redis Pub/Sub 发布含非法字段的事件
    const { api, visitorId } = await createRegisteredClient(env, { nickname: 'SSE测试用户' })
    const secretUgcText = '绝密用户正文13800138000坐标31.2304,121.4737'
    const externalRunId = `ext-worker-${crypto.randomUUID().slice(0, 8)}`
    let postRunId = ''

    const frames = await collectSseFrames(
      `${env.baseUrl}/api/admin/agent/events`,
      adminReadHeaders(),
      {
        onConnected: async () => {
          // 1) 嵌入式 worker 事件（发帖走完整 audit 图）
          const post = await api.createPost(visitorId, {
            title: 'SSE验证',
            text: secretUgcText,
            slice: 'coffee',
            category: 'share',
          })
          postRunId = auditRunId({ type: 'post', id: post.id, contentVersion: 0 })

          // 2) 跨进程 Redis Pub/Sub 事件（故意混入禁止透传的 text / phone / lat / lng，验证白名单投影剥离）
          const pollutedEvent = {
            runId: externalRunId,
            seq: 2,
            node: 'jev_triage',
            status: 'running',
            ms: 15,
            route: 'first:R11',
            text: '私密原文不应出现',
            phone: '13912345678',
            lat: 31.2304,
            lng: 121.4737,
          } as unknown as RunEvent
          publishAgentEventToRedis(
            env.redis,
            env.config.agentStreamPrefix,
            pollutedEvent,
            'standalone-worker-origin',
            env.now,
          )
        },
        stopWhen: (list) => {
          // 含手机号与坐标的帖子经 sanitize + L0 会安全升级至 waiting_human（同样产生多条 run_event），绝不透传原文/PII
          const hasPostSettled = list.some(
            (f) =>
              f.event === 'run_event' &&
              (f.data as { runId?: string; status?: string }).runId === postRunId &&
              ((f.data as { status?: string }).status === 'waiting_human' ||
                (f.data as { status?: string }).status === 'done'),
          )
          const hasExt = list.some(
            (f) =>
              f.event === 'run_event' &&
              (f.data as { runId?: string }).runId === externalRunId,
          )
          return Boolean(postRunId) && hasPostSettled && hasExt
        },
      },
    )

    expect(frames[0]?.event).toBe('connected')
    const serialized = JSON.stringify(frames)
    // 严格零原文 / 零手机号 / 零精确坐标断言
    expect(serialized).not.toContain('绝密用户正文')
    expect(serialized).not.toContain('13800138000')
    expect(serialized).not.toContain('13912345678')
    expect(serialized).not.toContain('31.2304')
    expect(serialized).not.toContain('121.4737')
    expect(serialized).not.toContain('私密原文不应出现')

    const extFrame = frames.find(
      (f) => f.event === 'run_event' && (f.data as { runId?: string }).runId === externalRunId,
    )
    expect(extFrame).toBeDefined()
    expect(Object.keys(extFrame!.data as Record<string, unknown>).sort()).toEqual([
      'ms',
      'node',
      'route',
      'runId',
      'seq',
      'status',
      'ts',
    ])

    // 7.3 单运行流 /runs/:id/stream：先下发 snapshot，再实时推送该 runId 的 execute done 事件
    const riskyPost = await api.createPost(visitorId, {
      title: '单流测试',
      text: '包含广告触发词的单流测试帖',
      slice: 'coffee',
      category: 'share',
    })
    const singleRunId = auditRunId({ type: 'post', id: riskyPost.id, contentVersion: 0 })
    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [singleRunId],
      )
      return r.rows[0]?.status === 'waiting_human' ? true : false
    })

    const propRes = await env.pool.query<{ id: string }>(
      `SELECT id FROM public.agent_proposals WHERE run_id = $1 LIMIT 1`,
      [singleRunId],
    )
    const singlePropId = propRes.rows[0]!.id

    const runFrames = await collectSseFrames(
      `${env.baseUrl}/api/admin/agent/runs/${singleRunId}/stream`,
      adminReadHeaders(),
      {
        onConnected: async () => {
          await fetch(`${env.baseUrl}/api/admin/agent/proposals/${singlePropId}/decide`, {
            method: 'POST',
            headers: adminWriteHeaders(),
            body: JSON.stringify({ decision: 'dismiss', note: '单流误报放行' }),
          })
        },
        stopWhen: (list) =>
          list.some(
            (f) =>
              f.event === 'run_event' &&
              (f.data as { runId?: string; status?: string }).runId === singleRunId &&
              (f.data as { status?: string }).status === 'done',
          ),
      },
    )

    expect(runFrames[0]?.event).toBe('snapshot')
    expect((runFrames[0]?.data as { runId?: string; status?: string }).runId).toBe(singleRunId)
    expect((runFrames[0]?.data as { status?: string }).status).toBe('waiting_human')
    expect(JSON.stringify(runFrames)).not.toContain('单流误报放行')
  })

  it('8. 待审提案队列优先级与键集分页、统一 POST /runs、GET /runs/:id/steps 与 POST /runs/:id/resume', async () => {
    const baseMs = env.now() - 10_000
    const rNormalOld = `q-norm-old-${crypto.randomUUID().slice(0, 6)}`
    const rHighOld = `q-high-old-${crypto.randomUUID().slice(0, 6)}`
    const rHighNew = `q-high-new-${crypto.randomUUID().slice(0, 6)}`
    const pNormalOld = crypto.randomUUID()
    const pHighOld = crypto.randomUUID()
    const pHighNew = crypto.randomUUID()

    for (const [runId, propId, priority, offsetMs] of [
      [rNormalOld, pNormalOld, 'normal', 0],
      [rHighOld, pHighOld, 'high', 1000],
      [rHighNew, pHighNew, 'high', 2000],
    ] as const) {
      const ts = new Date(baseMs + offsetMs).toISOString()
      await env.pool.query(
        `INSERT INTO public.agent_runs
           (id, graph, graph_version, status, current_node, step_count, attempts,
            initial_state_json, state_json, created_at, updated_at)
         VALUES ($1, 'audit', 'audit-1', 'waiting_human', 'await_human', 3, 0, '{}'::json, '{}'::jsonb, $2::timestamptz, $2::timestamptz)`,
        [runId, ts],
      )
      await env.pool.query(
        `INSERT INTO public.agent_proposals
           (id, run_id, kind, slot, priority, payload_json, status, created_at)
         VALUES ($1::uuid, $2, 'content_moderation', 0, $3, '{}'::jsonb, 'pending', $4::timestamptz)`,
        [propId, runId, priority, ts],
      )
    }

    // status=pending 必须高优置顶且同优先级 FIFO：顺序应为 [pHighOld, pHighNew, pNormalOld]
    const orderedIds: string[] = []
    let cursor: string | null = null
    for (let page = 0; page < 5; page += 1) {
      const u = new URL(`${env.baseUrl}/api/admin/agent/proposals`)
      u.searchParams.set('status', 'pending')
      u.searchParams.set('limit', '1')
      if (cursor) u.searchParams.set('cursor', cursor)
      const res = await fetch(u, { headers: adminReadHeaders() })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { items: Array<{ id: string }>; nextCursor: string | null }
      for (const item of body.items) orderedIds.push(item.id)
      if (page === 0 && body.nextCursor) {
        // 篡改游标或换 status 筛选必须返回 400
        const tampered = await fetch(
          `${env.baseUrl}/api/admin/agent/proposals?status=pending&cursor=${encodeURIComponent(`${body.nextCursor}x`)}`,
          { headers: adminReadHeaders() },
        )
        expect(tampered.status).toBe(400)
      }
      cursor = body.nextCursor
      if (!cursor) break
    }
    expect(orderedIds).toEqual([pHighOld, pHighNew, pNormalOld])

    // 统一 POST /api/admin/agent/runs 触发 brief → 验证 /steps 与 /runs/:id/resume
    const unified = await fetch(`${env.baseUrl}/api/admin/agent/runs`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ graph: 'brief', kind: 'daily', days: 7 }),
    })
    expect(unified.status).toBe(202)
    const { runId: uRunId } = (await unified.json()) as { runId: string }

    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [uRunId],
      )
      return r.rows[0]?.status === 'waiting_human' ? true : false
    })

    const stepsRes = await fetch(`${env.baseUrl}/api/admin/agent/runs/${uRunId}/steps`, {
      headers: adminReadHeaders(),
    })
    expect(stepsRes.status).toBe(200)
    const stepsBody = (await stepsRes.json()) as { runId: string; items: Array<{ seq: number; node: string }> }
    expect(stepsBody.runId).toBe(uRunId)
    expect(stepsBody.items.length).toBeGreaterThan(0)

    const resumeRes = await fetch(`${env.baseUrl}/api/admin/agent/runs/${uRunId}/resume`, {
      method: 'POST',
      headers: adminWriteHeaders(),
      body: JSON.stringify({ approve: [] }),
    })
    expect(resumeRes.status).toBe(200)

    await waitFor(async () => {
      const r = await env.pool.query<{ status: string }>(
        `SELECT status FROM public.agent_runs WHERE id = $1`,
        [uRunId],
      )
      return r.rows[0]?.status === 'done' ? true : false
    })
  })

  it('9. 审查回归：SSE 在线时 app.close() 经 preClose 优雅退出不死锁 + /events?graph=brief 严格过滤非 brief 事件', async () => {
    // 9.1 /events?graph=brief 只推送 brief 运行事件，fail-closed 拦截 audit 事件（收口 M-1）
    const { api, visitorId } = await createRegisteredClient(env, { nickname: '图筛选测试用户' })
    let briefRunId = ''
    let auditPostRunId = ''
    const briefOnlyFrames = await collectSseFrames(
      `${env.baseUrl}/api/admin/agent/events?graph=brief`,
      adminReadHeaders(),
      {
        onConnected: async () => {
          const post = await api.createPost(visitorId, {
            title: '不应进入 brief 流',
            text: '普通公开帖，用于验证 audit 事件被 graph=brief 过滤',
            slice: 'coffee',
            category: 'share',
          })
          auditPostRunId = auditRunId({ type: 'post', id: post.id, contentVersion: 0 })

          const res = await fetch(`${env.baseUrl}/api/admin/agent/brief`, {
            method: 'POST',
            headers: adminWriteHeaders(),
            body: JSON.stringify({ kind: 'daily', days: 7 }),
          })
          const body = (await res.json()) as { runId: string }
          briefRunId = body.runId
        },
        stopWhen: (list) =>
          Boolean(briefRunId) &&
          list.some(
            (f) =>
              f.event === 'run_event' &&
              (f.data as { runId?: string; status?: string }).runId === briefRunId &&
              (f.data as { status?: string }).status === 'waiting_human',
          ),
      },
    )

    const runEventFrames = briefOnlyFrames.filter((f) => f.event === 'run_event')
    expect(runEventFrames.length).toBeGreaterThan(0)
    expect(runEventFrames.every((f) => (f.data as { graph?: string }).graph === 'brief')).toBe(true)
    expect(runEventFrames.some((f) => (f.data as { runId?: string }).runId === auditPostRunId)).toBe(false)

    // 9.2 SSE 保持在线连接时直接调用 close()（Fastify preClose 先关 SSE），必须在 2s 内优雅完成无死锁（收口 H-1）
    const tmpEnv = await createTestServer({
      enableAgentWorker: false,
      configOverrides: {
        agentAuditMode: 'propose',
        agentStreamPrefix: 'gs:agent:test:graceful',
      },
    })

    const sseRes = await fetch(`${tmpEnv.baseUrl}/api/admin/agent/events`, {
      headers: adminReadHeaders(),
    })
    expect(sseRes.status).toBe(200)
    const reader = sseRes.body!.getReader()
    // 读出首帧 connected，确认 SSE 处于已建立的在线长连接态
    const firstChunk = await reader.read()
    expect(firstChunk.done).toBe(false)

    // 在 SSE 客户端未主动断开的前提下直接触发服务端 close()，必须迅速收敛（绝不卡死）
    const t0 = Date.now()
    await Promise.race([
      tmpEnv.close(),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('app.close() deadlocked with active SSE connection')), 3_000),
      ),
    ])
    expect(Date.now() - t0).toBeLessThan(3_000)

    // 确认服务端主动结束了 SSE 流
    while (true) {
      const next = await reader.read()
      if (next.done) break
    }
  })
})
