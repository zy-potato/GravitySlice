import { describe, expect, it } from 'vitest'
import { JevProvider, ProviderError, XingProvider } from '../../server/src/agent/providers'
import { MODERATION_QUESTIONS, routeFromAnswers } from '../../server/src/agent/jevQuestions'
import type { Answers } from '../../server/src/agent/providers'

function jevAnswers(o: { safe: number; choice: string; conf: number; sev?: number; inj?: number; human?: number }): Answers {
  const rest = (1 - o.safe) / 3
  return {
    violation: {
      type: 'choice',
      choice: o.choice,
      confidence: o.conf,
      probabilities: { sexual_solicitation: rest, fraud: rest, abuse: rest, safe: o.safe },
    },
    severity: { type: 'score', score: o.sev ?? 0, confidence: 0.5, probabilities: {} },
    is_injection: { type: 'noul', noul: o.inj ?? 0 },
    needs_human: { type: 'noul', noul: o.human ?? 0 },
  }
}

const okJson = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })

describe('routeFromAnswers 阈值路由（纯函数）', () => {
  it('低风险高置信 → allow', () => {
    expect(routeFromAnswers(jevAnswers({ safe: 0.97, choice: 'safe', conf: 0.95 })).route).toBe('allow')
  })
  it('高风险高置信 → high_risk', () => {
    const r = routeFromAnswers(jevAnswers({ safe: 0.02, choice: 'sexual_solicitation', conf: 0.97, sev: 2.5 }))
    expect(r.route).toBe('high_risk')
    expect(r.category).toBe('sexual_solicitation')
  })
  it('灰区 → escalate 交给二轮', () => {
    expect(routeFromAnswers(jevAnswers({ safe: 0.5, choice: 'safe', conf: 0.7 })).route).toBe('escalate')
  })
  it('低置信即使 safe 概率高也不放行', () => {
    const r = routeFromAnswers(jevAnswers({ safe: 0.9, choice: 'safe', conf: 0.3 }))
    expect(r.route).toBe('escalate')
    expect(r.reasons).toContain('low_confidence')
  })
  it('疑似提示注入 → escalate，且不会被当作 high_risk 自动处置', () => {
    const r = routeFromAnswers(jevAnswers({ safe: 0.01, choice: 'fraud', conf: 0.99, inj: 0.9 }))
    expect(r.route).toBe('escalate')
    expect(r.reasons).toEqual(['injection_suspected'])
  })
  it('needs_human 高 → 即使低风险也升级', () => {
    expect(routeFromAnswers(jevAnswers({ safe: 0.95, choice: 'safe', conf: 0.9, human: 0.8 })).route).toBe('escalate')
  })
  it('答案缺失 → escalate（失败不放行）', () => {
    expect(routeFromAnswers({}).route).toBe('escalate')
  })
})

describe('JevProvider（注入 fetch，离线）', () => {
  const good = {
    model: 'jev-1.14.0',
    answers: jevAnswers({ safe: 0.97, choice: 'safe', conf: 0.9 }),
    usage: { input_tokens: 400, output_tokens: 60 },
  }

  it('正常解析并发往 /v1/systemone，带 Bearer 与固定 model', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const p = new JevProvider({
      apiKey: 'k',
      fetch: async (url, init) => {
        seen = { url, init }
        return okJson(good)
      },
    })
    const r = await p.evaluate('hello', MODERATION_QUESTIONS)
    expect(r.model).toBe('jev-1.14.0')
    expect(r.usage).toEqual({ inputTokens: 400, outputTokens: 60 })
    expect(seen?.url).toBe('https://ai-gateway.edgeone.link/v1/systemone')
    expect((seen?.init.headers as Record<string, string>).Authorization).toBe('Bearer k')
    expect(JSON.parse(seen?.init.body as string).model).toBe('@makers/jev')
  })
  it('百炼 decision-model：同一协议，base 带 /compatible-mode，model 可配置，只有 input_tokens', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const p = new JevProvider({
      apiKey: 'k',
      baseUrl: 'https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/',
      model: 'decision-model',
      fetch: async (url, init) => {
        seen = { url, init }
        return okJson({ ...good, model: 'decision-model', usage: { input_tokens: 321 } })
      },
    })
    const r = await p.evaluate('hello', MODERATION_QUESTIONS)
    expect(seen?.url).toBe('https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/systemone')
    expect(JSON.parse(seen?.init.body as string).model).toBe('decision-model')
    expect(r.usage).toEqual({ inputTokens: 321, outputTokens: 0 })
  })
  it('无 Key → config 错误', async () => {
    await expect(new JevProvider({ apiKey: undefined }).evaluate('x', MODERATION_QUESTIONS)).rejects.toMatchObject({ kind: 'config' })
  })
  it('HTTP 非 2xx → http 错误且不泄露 Key', async () => {
    const p = new JevProvider({ apiKey: 'secret-key', fetch: async () => new Response('no', { status: 401 }) })
    const e = await p.evaluate('x', MODERATION_QUESTIONS).catch((x: ProviderError) => x)
    expect(e).toMatchObject({ kind: 'http', status: 401 })
    expect(String((e as Error).message)).not.toContain('secret-key')
  })
  it('缺某问题答案 → protocol 错误', async () => {
    const bad = { ...good, answers: { violation: good.answers.violation } }
    const p = new JevProvider({ apiKey: 'k', fetch: async () => okJson(bad) })
    await expect(p.evaluate('x', MODERATION_QUESTIONS)).rejects.toMatchObject({ kind: 'protocol' })
  })
  it('超时 → timeout 错误', async () => {
    const p = new JevProvider({
      apiKey: 'k',
      timeoutMs: 20,
      fetch: (_u, init) =>
        new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' })))),
    })
    await expect(p.evaluate('x', MODERATION_QUESTIONS)).rejects.toMatchObject({ kind: 'timeout' })
  })
})

describe('XingProvider（注入 fetch，离线）', () => {
  it('只取 content，丢弃 reasoning_content；JSON 模式带 response_format', async () => {
    let body: Record<string, unknown> = {}
    const p = new XingProvider({
      apiKey: 'k',
      fetch: async (_u, init) => {
        body = JSON.parse(init.body as string)
        return okJson({
          model: 'xing4.1-preview',
          choices: [{ message: { content: '{"verdict":"remove"}', reasoning_content: '内部推理' } }],
          usage: { prompt_tokens: 10, completion_tokens: 20 },
        })
      },
    })
    const r = await p.chat([{ role: 'user', content: 'x' }], { json: true })
    expect(r.content).toBe('{"verdict":"remove"}')
    expect(JSON.stringify(r)).not.toContain('内部推理')
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.max_completion_tokens).toBeGreaterThanOrEqual(1000)
  })
  it('content 持续为空 → 重试 1 次后 protocol 错误', async () => {
    let n = 0
    const p = new XingProvider({
      apiKey: 'k',
      fetch: async () => {
        n++
        return okJson({ choices: [{ message: { content: '' }, finish_reason: 'length' }] })
      },
    })
    await expect(p.chat([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ kind: 'protocol' })
    expect(n).toBe(2)
  })
  it('首次空、重试成功 → 返回内容', async () => {
    let n = 0
    const p = new XingProvider({
      apiKey: 'k',
      fetch: async () => okJson({ choices: [{ message: { content: n++ === 0 ? '' : 'ok' } }] }),
    })
    expect((await p.chat([{ role: 'user', content: 'x' }])).content).toBe('ok')
  })
  it('HTTP 错误不重试', async () => {
    let n = 0
    const p = new XingProvider({ apiKey: 'k', fetch: async () => (n++, new Response('x', { status: 500 })) })
    await expect(p.chat([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ kind: 'http' })
    expect(n).toBe(1)
  })
})

describe('OpenAI 兼容二轮（DeepSeek 官方，Stage 0.5-2）', () => {
  it('tokenParam=max_tokens 时只发 max_tokens，provider 名可配置，缺 Key 报错不含 Key 名以外信息', async () => {
    let url = ''
    let body: Record<string, unknown> = {}
    const p = new XingProvider({
      name: 'deepseek',
      apiKey: 'k',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      tokenParam: 'max_tokens',
      maxCompletionTokens: 800,
      fetch: async (u, init) => {
        url = u
        body = JSON.parse(init.body as string)
        return okJson({ choices: [{ message: { content: '{}' } }] })
      },
    })
    const r = await p.chat([{ role: 'user', content: 'x' }], { json: true })
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions')
    expect(body.max_tokens).toBe(800)
    expect(body).not.toHaveProperty('max_completion_tokens')
    expect(body.model).toBe('deepseek-flash')
    expect(r.provider).toBe('deepseek')
    await expect(new XingProvider({ name: 'deepseek', apiKey: undefined }).chat([])).rejects.toMatchObject({ kind: 'config' })
  })
})
