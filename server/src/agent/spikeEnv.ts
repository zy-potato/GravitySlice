/** 预研：从环境变量构造 Provider。Key 只读 env，绝不入库入日志。 */
import { JevProvider, XingProvider } from './providers'

export function jevFromEnv(env: NodeJS.ProcessEnv = process.env): JevProvider {
  return new JevProvider({ apiKey: env.GS_JEV_KEY, baseUrl: env.GS_JEV_BASE_URL, model: env.GS_JEV_MODEL?.trim() || undefined })
}

export function xingFromEnv(env: NodeJS.ProcessEnv = process.env): XingProvider {
  return new XingProvider({ apiKey: env.GS_LLM_KEY, baseUrl: env.GS_LLM_BASE_URL, model: env.GS_LLM_MODEL })
}

/**
 * Stage 0.5-2 二轮模型：官方 DeepSeek（与 V1.3-4c 帖子转信号共用 GS_LLM_API_KEY / GS_LLM_BASE_URL / GS_LLM_MODEL）。
 * 不读 Xing 的 GS_LLM_KEY，避免两套 Key 混用。
 */
export function deepseekFromEnv(env: NodeJS.ProcessEnv = process.env): XingProvider {
  return new XingProvider({
    name: 'deepseek',
    apiKey: env.GS_LLM_API_KEY?.trim() || undefined,
    baseUrl: env.GS_LLM_BASE_URL?.trim() || 'https://api.deepseek.com',
    model: env.GS_LLM_MODEL?.trim() || 'deepseek-flash',
    tokenParam: 'max_tokens',
    maxCompletionTokens: 800,
    timeoutMs: 30000,
  })
}
