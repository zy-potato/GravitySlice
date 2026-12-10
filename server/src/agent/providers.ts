/**
 * V-AgentReviewer 预研（spike）：双 Provider 抽象 + Jev 客户端 + Xing4.1 客户端。
 *
 * ⚠ 仅为开发前连通性/行为验证，不是正式契约实现（正式契约见后续 docs/data/v-agent-reviewer.md）。
 * 设计要点：
 *  - DecisionProvider（System 1：Jev，结构化概率）与 LlmProvider（System 2：Xing4.1-Preview，自由文本/JSON）
 *    相互独立可插拔，fetch 可注入以便录制回放与离线单测。
 *  - 任何网络/协议/超时错误一律抛 ProviderError，由上层决定降级（默认转人工，绝不放行）。
 *  - 密钥只经环境变量传入，错误信息与日志绝不回显 Key / 原始 UGC 正文。
 */

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'config' | 'timeout' | 'http' | 'protocol',
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

// ───────────────────────── System 1：Jev（TypeSafe System One 协议） ─────────────────────────

export type NoulQuestion = { type: 'noul'; instructions: string; criteria?: Record<string, string> }
export type ChoiceQuestion = { type: 'choice'; instructions: string; criteria: Record<string, string> }
export type ScoreQuestion = { type: 'score'; instructions: string; criteria: string[] }
export type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion
export type QuestionSet = Record<string, Question>

export type NoulAnswer = { type: 'noul'; noul: number }
export type ChoiceAnswer = { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> }
export type ScoreAnswer = { type: 'score'; score: number; confidence: number; probabilities: Record<string, number> }
export type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer
export type Answers = Record<string, Answer>

export interface DecisionResult {
  provider: string
  model: string
  answers: Answers
  usage: { inputTokens: number; outputTokens: number }
}

export interface DecisionProvider {
  readonly name: string
  evaluate(state: string, questions: QuestionSet): Promise<DecisionResult>
}

export interface JevOptions {
  apiKey: string | undefined
  /**
   * 默认 EdgeOne Makers 网关；System One 只支持 /v1/systemone，不支持流式与 chat 协议。
   * 阿里云百炼 decision-model 是同一协议，base 填 `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode`。
   */
  baseUrl?: string
  /** 模型 ID：EdgeOne 为 `@makers/jev`（默认），百炼为 `decision-model` */
  model?: string
  timeoutMs?: number
  fetch?: FetchLike
}

const JEV_DEFAULT_BASE = 'https://ai-gateway.edgeone.link'
const JEV_DEFAULT_MODEL = '@makers/jev'

export class JevProvider implements DecisionProvider {
  readonly name = 'jev'
  constructor(private readonly opts: JevOptions) {}

  async evaluate(state: string, questions: QuestionSet): Promise<DecisionResult> {
    if (!this.opts.apiKey) throw new ProviderError('未配置 Jev Key（GS_JEV_KEY）', 'config')
    const doFetch = this.opts.fetch ?? fetch
    const url = `${(this.opts.baseUrl ?? JEV_DEFAULT_BASE).replace(/\/+$/, '')}/v1/systemone`
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), this.opts.timeoutMs ?? 8000)
    let res: Response
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.opts.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.opts.model ?? JEV_DEFAULT_MODEL, state, questions }),
        signal: ctl.signal,
      })
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new ProviderError('Jev 请求超时', 'timeout')
      throw new ProviderError('Jev 网络错误', 'http')
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) throw new ProviderError(`Jev HTTP ${res.status}`, 'http', res.status)
    const body = (await res.json().catch(() => null)) as {
      model?: string
      answers?: Answers
      usage?: { input_tokens?: number; output_tokens?: number }
    } | null
    if (!body?.answers) throw new ProviderError('Jev 响应缺少 answers', 'protocol')
    // 协议自检：每个问题都必须有同类型答案，缺一即视为协议错误（不得静默放行）
    for (const [id, q] of Object.entries(questions)) {
      if (body.answers[id]?.type !== q.type) throw new ProviderError(`Jev 缺少问题 ${id} 的答案`, 'protocol')
    }
    return {
      provider: this.name,
      model: body.model ?? 'unknown',
      answers: body.answers,
      // 百炼只返回 input_tokens（System One 不生成文本），缺省按 0 记
      usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 },
    }
  }
}

// ───────────────────────── System 2：OpenAI 兼容 Chat（Xing4.1-Preview） ─────────────────────────

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LlmResult {
  provider: string
  model: string
  /** 仅最终 content；推理链 reasoning_content 一律丢弃，不落库不展示 */
  content: string
  usage: { promptTokens: number; completionTokens: number }
}

export interface LlmProvider {
  readonly name: string
  chat(messages: ChatMessage[], opts?: { json?: boolean }): Promise<LlmResult>
}

export interface XingOptions {
  apiKey: string | undefined
  baseUrl?: string
  model?: string
  timeoutMs?: number
  /** 推理模型的 token 上限含推理 token，设太小会得到空 content */
  maxCompletionTokens?: number
  /** Provider 名（写进运行记录）；默认 xing。Stage 0.5-2 起二轮也可接官方 DeepSeek */
  name?: string
  /** 上限字段名：Xing（新版 OpenAI 协议）用 max_completion_tokens，DeepSeek 官方用 max_tokens */
  tokenParam?: 'max_completion_tokens' | 'max_tokens'
  fetch?: FetchLike
}

const XING_DEFAULT_BASE = 'https://api-maas.teleai.com.cn'

/** OpenAI 兼容 Chat 客户端：默认指向 Xing4.1-Preview，传 baseUrl/model/tokenParam 即可换成 DeepSeek 等 */
export class XingProvider implements LlmProvider {
  readonly name: string
  constructor(private readonly opts: XingOptions) {
    this.name = opts.name ?? 'xing'
  }

  /** 推理模型偶发空 content：仅对 protocol 类空响应重试一次，网络/HTTP/超时错误不重试 */
  async chat(messages: ChatMessage[], o: { json?: boolean } = {}): Promise<LlmResult> {
    try {
      return await this.chatOnce(messages, o)
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'protocol') return this.chatOnce(messages, o)
      throw e
    }
  }

  private async chatOnce(messages: ChatMessage[], o: { json?: boolean }): Promise<LlmResult> {
    if (!this.opts.apiKey) throw new ProviderError(`未配置 ${this.name} Key`, 'config')
    const doFetch = this.opts.fetch ?? fetch
    const model = this.opts.model ?? 'Xing4.1-Preview'
    const url = `${(this.opts.baseUrl ?? XING_DEFAULT_BASE).replace(/\/+$/, '')}/v1/chat/completions`
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), this.opts.timeoutMs ?? 45000)
    let res: Response
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.opts.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          [this.opts.tokenParam ?? 'max_completion_tokens']: this.opts.maxCompletionTokens ?? 1500,
          ...(o.json ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: ctl.signal,
      })
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new ProviderError('LLM 请求超时', 'timeout')
      throw new ProviderError('LLM 网络错误', 'http')
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) throw new ProviderError(`LLM HTTP ${res.status}`, 'http', res.status)
    const body = (await res.json().catch(() => null)) as {
      model?: string
      choices?: { message?: { content?: string | null }; finish_reason?: string }[]
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    } | null
    const content = body?.choices?.[0]?.message?.content
    // content 为空（典型：推理 token 占满上限）视为协议错误，调用方走降级
    if (!content) throw new ProviderError(`LLM 返回空 content（finish_reason=${body?.choices?.[0]?.finish_reason ?? 'n/a'}，可能被推理 token 占满）`, 'protocol')
    return {
      provider: this.name,
      model: body?.model ?? model,
      content,
      usage: { promptTokens: body?.usage?.prompt_tokens ?? 0, completionTokens: body?.usage?.completion_tokens ?? 0 },
    }
  }
}
