import { describe, expect, it, vi } from 'vitest'
import { createAgentAdminClient } from '@/admin/agentClient'
import {
  buildAgentEventsPath,
  buildAgentProposalsPath,
  buildAgentRunsPath,
  extractProposalDisplay,
  extractVerifiedRunOutput,
  formatDurationMs,
  formatSecondsCompact,
  parseDownloadFilename,
  parseSafeSseEvent,
  parseSseChunk,
  stripDraftFields,
  sumRunTokens,
  validateAskForm,
  validateBriefForm,
  validateOptionalNote,
  type AgentProposalSummary,
} from '@/admin/agentLib'

describe('src/admin/agentLib 纯逻辑与安全防线', () => {
  it('正确构建提案、运行与 SSE 路径，严格限制 limit 且绝不带口令参数', () => {
    expect(buildAgentProposalsPath()).toBe('/admin/agent/proposals?limit=20')
    expect(
      buildAgentProposalsPath({
        status: 'pending',
        kind: 'content_moderation',
        priority: 'high',
        cursor: 'cur+1/=',
        limit: 99,
      }),
    ).toBe('/admin/agent/proposals?status=pending&kind=content_moderation&priority=high&cursor=cur%2B1%2F%3D&limit=50')

    expect(
      buildAgentRunsPath({
        graph: 'audit',
        status: 'waiting_human',
        finalRoute: 'high_risk',
        failed: true,
        overflowAllow: true,
        cursor: 'run_cur',
        limit: 0,
      }),
    ).toBe(
      '/admin/agent/runs?graph=audit&status=waiting_human&finalRoute=high_risk&failed=true&overflowAllow=true&cursor=run_cur&limit=1',
    )

    expect(buildAgentEventsPath()).toBe('/admin/agent/events')
    expect(buildAgentEventsPath({ graph: 'all' })).toBe('/admin/agent/events')
    expect(buildAgentEventsPath({ graph: 'brief', runId: 'run-123' })).toBe(
      '/admin/agent/events?graph=brief&runId=run-123',
    )
    expect(buildAgentEventsPath({ graph: 'audit' })).not.toMatch(/token/i)
  })

  it('SSE 增量分帧解析支持跨 chunk 拆包、CRLF、心跳注释与白名单字段校验', () => {
    const step1 = parseSseChunk('', ': ping\n\nevent: connected\ndata: {"ok":true}\n\nevent: run_event\ndata: {"runId":"r1",')
    expect(step1.frames).toEqual([{ event: 'connected', data: { ok: true } }])
    expect(step1.rest).toContain('"runId":"r1"')

    const step2 = parseSseChunk(
      step1.rest,
      '"seq":2,"node":"l2","status":"waiting_human","ms":340,"ts":"2026-12-14T10:00:00.000Z","graph":"audit","secretRaw":"SHOULD_DROP"}\r\n\r\n',
    )
    expect(step2.frames).toHaveLength(1)
    expect(step2.rest).toBe('')

    const safe = parseSafeSseEvent(step2.frames[0]?.data)
    expect(safe).toEqual({
      runId: 'r1',
      seq: 2,
      node: 'l2',
      status: 'waiting_human',
      ms: 340,
      ts: '2026-12-14T10:00:00.000Z',
      graph: 'audit',
    })
    expect(safe).not.toHaveProperty('secretRaw')
    expect(parseSafeSseEvent({ runId: 'r1', seq: 1, node: 'x', status: 'invalid_status', ms: 1, ts: 't' })).toBeNull()
  })

  it('纵深防线：递归剥离未核对 draft 字段并脱敏坐标与口令', () => {
    const token = 'admin-secret-xyz'
    const dirty = {
      draft: { text: '未核对中间稿绝不能展示', summary: 'draft-secret' },
      answer: { source: 'model', text: `正常汇总，坐标 31.230416, 121.473701 与口令 ${token}` },
      nested: { draft: 'nested-draft', ok: true },
    }
    const stripped = stripDraftFields(dirty, token) as Record<string, unknown>
    expect(stripped).not.toHaveProperty('draft')
    expect(stripped.nested).toEqual({ ok: true })
    expect(JSON.stringify(stripped)).not.toContain('未核对中间稿')
    expect(JSON.stringify(stripped)).not.toContain('nested-draft')
    expect(JSON.stringify(stripped)).not.toContain(token)
    expect(JSON.stringify(stripped)).not.toMatch(/\b\d{2,3}\.\d{5,}\b/)

    const verified = extractVerifiedRunOutput(dirty, 'answer', token)
    expect(verified).toEqual({
      source: 'model',
      text: '正常汇总，坐标 [坐标已隐藏], [坐标已隐藏] 与口令 [已脱敏]',
    })
    expect(extractVerifiedRunOutput({ draft: { source: 'model', text: 'nope' } }, 'brief')).toBeNull()
  })

  it('提取内容审核与运营提案脱敏展示字段', () => {
    const auditProposal: AgentProposalSummary = {
      id: 'p-1',
      runId: 'audit:post:12345678-1234-1234-1234-1234567890ab:v0',
      kind: 'content_moderation',
      slot: 0,
      priority: 'high',
      status: 'pending',
      payload: {
        sanitizedSnippet: '疑似广告 31.230416',
        l2Reason: '命中引流规则',
        labels: ['spam_ad'],
        reasons: ['R3:high_risk'],
        hidden: true,
        deadLetter: { reason: 'timeout' },
        authorRef: 'a1b2c3d4e5f60708',
      },
      decidedBy: null,
      decisionNote: null,
      mark: null,
      createdAt: '2026-12-14T10:00:00.000Z',
      decidedAt: null,
      run: {
        graph: 'audit',
        graphVersion: '1',
        status: 'waiting_human',
        targetType: 'post',
        targetId: '12345678-1234-1234-1234-1234567890ab',
        contentVersion: 0,
        finalRoute: 'high_risk',
      },
    }
    const info = extractProposalDisplay(auditProposal)
    expect(info.headline).toBe('疑似广告 [坐标已隐藏]')
    expect(info.body).toBe('命中引流规则')
    expect(info.hidden).toBe(true)
    expect(info.deadLetterReason).toBe('timeout')
    expect(info.labels).toEqual(['spam_ad'])
    expect(info.targetSummary).toContain('帖子')
  })

  it('校验 brief / ask / 备注表单与辅助格式化函数', () => {
    expect(validateBriefForm({ kind: 'daily', days: 7, focus: '  队列  ' })).toEqual({
      ok: true,
      value: { kind: 'daily', days: 7, focus: '队列' },
    })
    expect(validateBriefForm({ kind: 'daily', days: 0, focus: '' }).ok).toBe(false)
    expect(validateBriefForm({ kind: 'anomaly', days: 31, focus: '' }).ok).toBe(false)

    expect(validateAskForm({ question: '  查询待审水位  ', deadlineSeconds: 180 })).toEqual({
      ok: true,
      value: { question: '查询待审水位', deadlineMs: 180_000 },
    })
    expect(validateAskForm({ question: '   ', deadlineSeconds: 180 }).ok).toBe(false)
    expect(validateAskForm({ question: '测试', deadlineSeconds: 301 }).ok).toBe(false)
    expect(validateAskForm({ question: 'a'.repeat(501), deadlineSeconds: 180 }).ok).toBe(false)

    expect(validateOptionalNote('')).toEqual({ ok: true, value: undefined })
    expect(validateOptionalNote('  人工确认  ')).toEqual({ ok: true, value: '人工确认' })
    expect(validateOptionalNote('字'.repeat(501)).ok).toBe(false)

    expect(sumRunTokens({ jevInputTokens: 10, l2PromptTokens: 25, bad: 'x' })).toBe(35)
    expect(formatDurationMs(420)).toBe('420ms')
    expect(formatDurationMs(1250)).toBe('1.3s')
    expect(formatSecondsCompact(125)).toBe('2分5秒')
    expect(parseDownloadFilename('attachment; filename="agent-run-abc.jsonl"', 'abc')).toBe('agent-run-abc.jsonl')
    expect(parseDownloadFilename('attachment; filename="../evil.jsonl"', 'abc')).toBe('_evil.jsonl')
    expect(parseDownloadFilename('attachment; filename=".."', 'abc')).toBe('agent-run-abc.jsonl')
  })
})

describe('src/admin/agentClient Header 鉴权与 ReadableStream SSE 守卫', () => {
  it('SSE 与录制下载一律使用 X-GS-Admin-Token 请求头，严禁在 URL query 传口令', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; credentials?: RequestCredentials }> = []
    const token = 'test-header-only-token'

    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url, headers, credentials: init?.credentials })

      if (url.startsWith('/api/admin/agent/events')) {
        const encoder = new TextEncoder()
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('event: connected\ndata: {"ok":true}\n\n'))
            controller.enqueue(
              encoder.encode(
                'event: run_event\ndata: {"runId":"run-99","seq":1,"node":"l1","status":"done","ms":42,"ts":"2026-12-14T10:00:00.000Z","graph":"audit"}\n\n',
              ),
            )
            controller.close()
          },
        })
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        })
      }

      if (url.endsWith('/recording')) {
        return new Response('{"id":"run-99","recording":{"format":2}}\n', {
          status: 200,
          headers: {
            'content-type': 'application/x-ndjson',
            'content-disposition': 'attachment; filename="agent-run-run-99.jsonl"',
          },
        })
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })

    const client = createAgentAdminClient(() => token, undefined, mockFetch)

    const received: unknown[] = []
    const states: string[] = []
    await new Promise<void>((resolve) => {
      const handle = client.subscribeEvents(
        { graph: 'audit' },
        {
          onStateChange(s) {
            states.push(s)
          },
          onEvent(ev) {
            received.push(ev)
            handle.close()
            resolve()
          },
        },
      )
    })

    expect(received).toHaveLength(1)
    expect(states).toContain('connected')

    const rec = await client.fetchRunRecording('run-99')
    expect(rec.filename).toBe('agent-run-run-99.jsonl')
    expect(await rec.blob.text()).toContain('"format":2')

    for (const c of calls) {
      expect(c.url).not.toContain(token)
      expect(c.url).not.toMatch(/[?&](token|adminToken|admin_token)=/i)
      expect(c.headers['x-gs-admin-token']).toBe(token)
      expect(c.credentials).toBe('omit')
    }
  })

  it('SSE 返回 403 时触发 onUnauthorized 且不再无限重连', async () => {
    const onUnauthorized = vi.fn()
    const mockFetch: typeof fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: { code: 'forbidden', reason: '口令不对' } }), { status: 403 })
    })
    const client = createAgentAdminClient(() => 'wrong-token', onUnauthorized, mockFetch)

    await new Promise<void>((resolve) => {
      client.subscribeEvents(
        {},
        {
          onStateChange(state) {
            if (state === 'error') resolve()
          },
          onEvent() {
            // noop
          },
        },
      )
    })

    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('403 AGENT_PRIVATE_SCOPE（按 error.code）不误锁屏；多帧 SSE 首帧 close 后不继续派发后续帧', async () => {
    const onUnauthorized = vi.fn()
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/copilot/moderation/')) {
        return new Response(
          JSON.stringify({ error: { code: 'AGENT_PRIVATE_SCOPE', reason: '仅支持公域内容' } }),
          { status: 403 },
        )
      }
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'event: run_event\ndata: {"runId":"r1","seq":1,"node":"l1","status":"running","ms":10,"ts":"2026-12-14T10:00:00.000Z"}\n\n' +
                'event: run_event\ndata: {"runId":"r1","seq":2,"node":"l2","status":"done","ms":20,"ts":"2026-12-14T10:00:01.000Z"}\n\n',
            ),
          )
          controller.close()
        },
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const client = createAgentAdminClient(() => 'valid-token', onUnauthorized, mockFetch)
    await expect(client.triggerCopilotModeration('00000000-0000-4000-8000-000000000001')).rejects.toThrow('仅支持公域内容')
    expect(onUnauthorized).not.toHaveBeenCalled()

    const received: number[] = []
    await new Promise<void>((resolve) => {
      const handle = client.subscribeEvents(
        {},
        {
          onEvent(ev) {
            received.push(ev.seq)
            handle.close()
            queueMicrotask(resolve)
          },
        },
      )
    })
    expect(received).toEqual([1])
  })
})
