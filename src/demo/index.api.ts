/**
 * VITE_DATA_MODE=api 专属演示空桩（DATA §41.5）：
 * 严禁引入 ./posts、./phrases、./partner 或 ./registry，确保 api 构建零演示数据体积。
 */
import type { DataApi } from '@/data'

export interface DemoResult {
  visitorIds: string[]
  signalIds: string[]
  count: number
}

export interface DemoPartnerApi extends DataApi {
  resumeDemoPartner(visitorId: string): void
}

export function clearDemoSignals(): void {}

export function generateDemoSignals(): DemoResult {
  return { visitorIds: [], signalIds: [], count: 0 }
}

export function clearDemoPosts(): void {}

export function ensureDemoPosts(): void {}

export function withDemoPartner(api: DataApi): DemoPartnerApi {
  return {
    ...api,
    resumeDemoPartner() {},
  }
}
