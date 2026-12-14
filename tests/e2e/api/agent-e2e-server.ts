/**
 * V-AgentReviewer Stage 3 真后端 E2E 夹具服务：
 * 启动真实 Fastify（连接本机 PG 16 `gravityslice_test` + Redis 7 DB 1 + 嵌入式 `AuditWorker` + `AgentEventHub` SSE），
 * 配合流式透明 HTTP 反向代理（`/api/**` 直通 Fastify 零缓冲保真 SSE，其余路径转发至 Playwright Vite 服务），
 * 使用确定性可回放的假 L1/L2，确保浏览器端到端跑通全套 `/api/admin/agent/*` 接口而零外网依赖、零 LLM 费用。
 */
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { DecisionClient, ReviewClient, auditRunId } from 'aegis-reviewer'

import { agentAuditStreamKey } from '../../../server/src/agent/auditEnqueue'
import { agentHeartbeatKey } from '../../../server/src/agent/covering'
import {
  TEST_ADMIN_TOKEN,
  TEST_DATABASE_URL,
  createRegisteredClient,
  createTestServer,
  type TestPool,
  type TestServerContext,
} from '../../api/helpers'

const TEST_SALT = 'gs-agent-stage3-e2e-salt-do-not-use-prod'
const TEST_RO_PASSWORD = 'gs_agent_ro_stage3_e2e_pass'
const VITE_TARGET = new URL(process.env.GS_VITE_URL ?? 'http://localhost:5199')

function buildRoleUrl(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl)
  u.username = role
  u.password = password
  return u.toString()
}

function makeDeterministicL1(): DecisionClient {
  return new DecisionClient({
    name: 'e2e-systemone',
    model: 'e2e-jev-v1',
    async evaluate(state) {
      const isHigh = state.includes('高危触发词')
      const isRisky = isHigh || state.includes('广告触发词')
      return {
        provider: 'e2e-systemone',
        model: 'e2e-jev-v1',
        answers: {
          violation: {
            type: 'choice',
            choice: isRisky ? 'spam_ad' : 'safe',
            confidence: isHigh ? 0.96 : 0.85,
            probabilities: isHigh
              ? { spam_ad: 0.96, safe: 0.04 }
              : isRisky
                ? { spam_ad: 0.55, safe: 0.45 }
                : { safe: 0.96, spam_ad: 0.04 },
          },
          severity: {
            type: 'score',
            score: isHigh ? 2 : isRisky ? 1 : 0,
            confidence: 0.95,
            probabilities: (isHigh ? { '2': 0.95 } : isRisky ? { '1': 0.95 } : { '0': 0.95 }) as Record<string, number>,
          },
          is_injection: { type: 'noul', noul: 0.01 },
          needs_human: { type: 'noul', noul: isRisky ? 0.9 : 0.02 },
        },
        usage: { inputTokens: 20, outputTokens: 8 },
      }
    },
  })
}

function makeDeterministicL2(): ReviewClient {
  return new ReviewClient({
    name: 'e2e-deepseek',
    model: 'e2e-l2-v1',
    timeoutMs: 5_000,
    async chat(messages) {
      const sys = messages[0]?.content ?? ''
      const user = messages[messages.length - 1]?.content ?? ''

      // 1. brief 撰写节点（user 明确含 "tool results:"）
      if (user.includes('tool results:')) {
        return {
          provider: 'e2e-deepseek',
          model: 'e2e-l2-v1',
          content: JSON.stringify({
            summary: '平台整体运行稳定，待审队列与健康探针均处于可控水位 [R1] [R4]。',
            proposals: [
              {
                kind: 'ops_ticket',
                title: '核查 Agent 待审提案巡检工单',
                body: '请值班同学按例复核当前待审队列 [R4]。',
                refs: ['R4'],
              },
            ],
          }),
          usage: { promptTokens: 52, completionTokens: 38 },
        }
      }

      // 2. brief 规划节点（system/user 明确要求规划 steps）
      if (sys.includes('get_overview') && sys.includes('steps')) {
        return {
          provider: 'e2e-deepseek',
          model: 'e2e-l2-v1',
          content: JSON.stringify({
            steps: [
              { tool: 'get_overview', args: { days: 7 } },
              { tool: 'get_funnel', args: { days: 7 } },
              { tool: 'get_trending', args: { limit: 10 } },
              { tool: 'get_ops_health', args: {} },
              { tool: 'get_queue_stats', args: {} },
            ],
          }),
          usage: { promptTokens: 35, completionTokens: 24 },
        }
      }

      // 3. ask ReAct 节点（system 明确包含工具列表与 action/answer 协议）
      if (sys.includes('get_queue_stats') || (sys.includes('"action"') && sys.includes('"answer"'))) {
        const hasR1 = user.includes('R1')
        const payload = hasR1
          ? {
              action: 'answer',
              answer: '已查询当前队列状态，待审工单均处于可控水位 [R1]。',
              proposal: {
                kind: 'ops_ticket',
                title: '运维问答巡检跟进',
                body: '依据最新队列统计安排例行抽检 [R1]。',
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
          provider: 'e2e-deepseek',
          model: 'e2e-l2-v1',
          content: JSON.stringify(payload),
          usage: { promptTokens: 45, completionTokens: 28 },
        }
      }

      // 4. audit 二轮审单
      const isHigh = user.includes('高危触发词')
      const isRisky = isHigh || user.includes('广告触发词')
      return {
        provider: 'e2e-deepseek',
        model: 'e2e-l2-v1',
        content: JSON.stringify(
          isHigh
            ? {
                labels: ['spam_ad'],
                severity: 2,
                route: 'high_risk',
                confidence: 0.97,
                reason: '检测到高危引流特征，触发方案 B 自动暂隐与高优人工复核',
              }
            : isRisky
              ? {
                  labels: ['spam_ad'],
                  severity: 1,
                  route: 'escalate',
                  confidence: 0.9,
                  reason: '疑似商业推广，转普通优先级人工复核',
                }
              : {
                  labels: [],
                  severity: 0,
                  route: 'allow',
                  confidence: 0.98,
                  reason: '正常同城交流内容',
                },
        ),
        usage: { promptTokens: 40, completionTokens: 18 },
      }
    },
  })
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const val = await fn()
    if (val) return val
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error(`Timed out waiting for E2E seed condition (${timeoutMs}ms)`)
}

async function seedFixtures(env: TestServerContext, pool: TestPool) {
  // 刷新 Redis 心跳与消费组，确保发帖立即走完整 Agent 流水线
  await env.redis.set(
    agentHeartbeatKey(env.config.agentStreamPrefix),
    JSON.stringify({ ts: env.now(), mode: 'enforce', hideAllowed: true }),
    'EX',
    300,
  )
  const streamKey = agentAuditStreamKey(env.config.agentStreamPrefix)
  await env.redis.xgroup('CREATE', streamKey, 'agent', '0', 'MKSTREAM').catch(() => undefined)

  const { api, visitorId } = await createRegisteredClient(env, { nickname: 'Stage3测试作者' })

  // 先发普通疑似广告、再发高危批量广告，验证待审队列仍将高优置顶（priority ASC, created_at ASC）
  const normalPost = await api.createPost(visitorId, {
    title: '普通疑似广告',
    text: '这是一条含广告触发词的公域帖子',
    slice: 'coffee',
    category: 'share',
  })
  const highPost = await api.createPost(visitorId, {
    title: '高危批量广告',
    text: '这是一条含高危触发词的公域帖子',
    slice: 'coffee',
    category: 'share',
  })

  const normalRunId = auditRunId({ type: 'post', id: normalPost.id, contentVersion: 0 })
  const highRunId = auditRunId({ type: 'post', id: highPost.id, contentVersion: 0 })

  const seededProposals = await waitFor(async () => {
    const res = await pool.query<{ id: string; run_id: string; priority: string }>(
      `SELECT id, run_id, priority FROM public.agent_proposals WHERE run_id IN ($1, $2) AND status = 'pending'`,
      [normalRunId, highRunId],
    )
    if (res.rows.length < 2) return null
    const high = res.rows.find((r) => r.run_id === highRunId)
    const normal = res.rows.find((r) => r.run_id === normalRunId)
    if (!high || !normal) return null
    if (high.priority !== 'high' || normal.priority !== 'normal') {
      throw new Error(
        `Unexpected seeded proposal priorities: high=${high.priority}, normal=${normal.priority}`,
      )
    }
    return { highProposalId: high.id, normalProposalId: normal.id }
  })

  // 额外写入 22 条历史已完成运行，用于验收运行列表键集翻页（每页 20 条）
  for (let i = 0; i < 22; i += 1) {
    const runId = `audit:post:00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}:v0`
    const ts = new Date(Date.now() - (60 + i) * 60_000).toISOString()
    await pool.query(
      `INSERT INTO public.agent_runs
         (id, graph, graph_version, status, current_node, step_count, attempts, target_type, target_id, content_version,
          final_route, failed, sampled, models, tokens, initial_state_json, state_json, created_at, updated_at)
       VALUES
         ($1, 'audit', '1', 'done', 'done', 2, 1, 'post', $2, 0, 'allow', false, false,
          '{"l1":"e2e-jev-v1"}'::jsonb, '{"jevInputTokens":12,"jevOutputTokens":4}'::jsonb,
          '{}'::jsonb, '{"finalRoute":"allow"}'::jsonb, $3::timestamptz, $3::timestamptz)
       ON CONFLICT (id) DO NOTHING`,
      [runId, `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, ts],
    )
  }

  // 写入一条方案 B 熔断触发事件，供 E2E 验收熔断状态展示与人工复位
  await pool.query(
    `INSERT INTO public.agent_breaker_events (id, kind, run_id, actor, created_at)
     VALUES ($1::uuid, 'trip', $2, 'system', $3::timestamptz)`,
    [crypto.randomUUID(), highRunId, new Date(Date.now() - 5_000).toISOString()],
  )

  // 刷新 Redis 心跳确保 health.covering === true
  await env.redis.set(
    agentHeartbeatKey(env.config.agentStreamPrefix),
    JSON.stringify({ ts: Date.now(), mode: 'enforce' }),
    'EX',
    300,
  )

  return {
    highProposalId: seededProposals.highProposalId,
    normalProposalId: seededProposals.normalProposalId,
    highRunId,
    normalRunId,
  }
}

async function main() {
  const roUrl = buildRoleUrl(TEST_DATABASE_URL, 'gs_agent_ro', TEST_RO_PASSWORD)

  // 1. 先起流式透明代理确定端口，使 Fastify allowedOrigins 精确放行该来源
  let apiTarget: URL | null = null
  const proxyServer = http.createServer((clientReq, clientRes) => {
    const reqUrl = clientReq.url ?? '/'
    const target = reqUrl.startsWith('/api/') && apiTarget ? apiTarget : VITE_TARGET
    const proxyReq = http.request(
      {
        hostname: target.hostname,
        port: Number(target.port) || 80,
        path: reqUrl,
        method: clientReq.method,
        headers: {
          ...clientReq.headers,
          host: target.host,
        },
      },
      (proxyRes) => {
        clientRes.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers)
        if (typeof clientRes.flushHeaders === 'function') clientRes.flushHeaders()
        proxyRes.pipe(clientRes)
      },
    )
    proxyReq.on('error', () => {
      if (!clientRes.headersSent) {
        clientRes.writeHead(502, { 'content-type': 'application/json' })
      }
      clientRes.end(JSON.stringify({ error: { code: 'unavailable', reason: 'Proxy upstream error' } }))
    })
    clientRes.on('close', () => {
      if (!clientRes.writableEnded) proxyReq.destroy()
    })
    clientReq.pipe(proxyReq)
  })

  await new Promise<void>((resolve) => proxyServer.listen(0, '127.0.0.1', resolve))
  const proxyPort = (proxyServer.address() as AddressInfo).port
  const proxyOrigin = `http://127.0.0.1:${proxyPort}`

  // 2. 确保 gs_agent_ro 密码已就绪，然后启动完整带嵌入式 Worker 的真 Fastify 后端
  const boot = await createTestServer({
    withOtpObserver: true,
    enableAgentWorker: false,
    configOverrides: { agentAuditMode: 'off' },
  })
  await boot.pool.query(`ALTER ROLE gs_agent_ro WITH PASSWORD '${TEST_RO_PASSWORD}'`)
  await boot.close()

  const env = await createTestServer({
    withOtpObserver: true,
    enableAgentWorker: true,
    agentL1: makeDeterministicL1(),
    agentL2: makeDeterministicL2(),
    configOverrides: {
      allowedOrigins: new Set([
        proxyOrigin,
        `http://localhost:${proxyPort}`,
        'http://localhost:5199',
        'http://127.0.0.1:5199',
        'http://127.0.0.1:5173',
        'http://localhost:5173',
      ]),
      agentAuditMode: 'enforce',
      agentAutoHide: true,
      agentAuthorSalt: TEST_SALT,
      agentRoDatabaseUrl: roUrl,
      agentSampleRate: 0,
      agentJevConcurrency: 2,
      decisionApiKey: 'e2e-decision-key',
      llmApiKey: 'e2e-llm-key',
    },
  })
  await env.resetState()
  apiTarget = new URL(env.baseUrl)

  const seed = await seedFixtures(env, env.pool)

  const shutdown = async () => {
    proxyServer.close()
    await env.close().catch(() => undefined)
    process.exit(0)
  }
  process.on('SIGTERM', () => void shutdown())
  process.on('SIGINT', () => void shutdown())

  process.stdout.write(
    `__AGENT_E2E_READY__:${JSON.stringify({
      proxyUrl: proxyOrigin,
      apiUrl: env.baseUrl,
      adminToken: TEST_ADMIN_TOKEN,
      seed,
    })}\n`,
  )
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`)
  process.exit(1)
})
