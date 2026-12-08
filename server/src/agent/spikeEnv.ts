/** 预研：从环境变量构造 Provider。Key 只读 env，绝不入库入日志。 */
import { JevProvider, XingProvider } from './providers'

export function jevFromEnv(env: NodeJS.ProcessEnv = process.env): JevProvider {
  return new JevProvider({ apiKey: env.GS_JEV_KEY, baseUrl: env.GS_JEV_BASE_URL })
}

export function xingFromEnv(env: NodeJS.ProcessEnv = process.env): XingProvider {
  return new XingProvider({ apiKey: env.GS_LLM_KEY, baseUrl: env.GS_LLM_BASE_URL, model: env.GS_LLM_MODEL })
}
