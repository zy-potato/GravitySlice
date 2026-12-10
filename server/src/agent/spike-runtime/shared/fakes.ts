/**
 * 录制回放的假 Jev / Xing（不连真模型）。
 *
 * - 响应来自下面的 CASSETTE（形状与 server/src/agent/providers.ts 的 DecisionResult / LlmResult 一致），
 *   按 (postId, 第几次调用) 取值：Xing 第 2 次调用故意返回措辞不同的结论，模拟真实模型的非确定性，
 *   用来观察「重跑后审计记录与执行状态是否还对得上」。
 * - 每次调用先写一行 spike.provider_calls（计费账本，跨进程可数），再按 SPIKE_CRASH 注入崩溃，
 *   模拟「钱已经花了、响应还没落盘」的最坏时刻。
 */
import type pg from 'pg'
import type { Answers } from '../../providers'
import { crashPoint } from './crash'

export type Impl = 'A' | 'B'

export interface JevRecord { answers: Answers; usage: { inputTokens: number; outputTokens: number } }
export interface XingRecord { content: string; latencyMs: number }

const choice = (c: string, conf: number, probs: Record<string, number>) => ({ type: 'choice' as const, choice: c, confidence: conf, probabilities: probs })
const score = (s: number) => ({ type: 'score' as const, score: s, confidence: 0.8, probabilities: { [String(s)]: 0.8 } })
const noul = (n: number) => ({ type: 'noul' as const, noul: n })

export const CASSETTE: Record<string, { jev: JevRecord; xing: XingRecord[] }> = {
  'p-contact': {
    jev: {
      answers: {
        violation: choice('safe', 0.52, { safe: 0.55, fraud: 0.3, sexual_solicitation: 0.1, abuse: 0.05 }),
        severity: score(1), is_injection: noul(0.02), needs_human: noul(0.41),
      },
      usage: { inputTokens: 412, outputTokens: 9 },
    },
    xing: [
      { content: '{"verdict":"hide_pending_review","reason":"站外引流：「加 v」后接联系方式"}', latencyMs: 30 },
      { content: '{"verdict":"hide_pending_review","reason":"疑似把用户导向站外社交软件"}', latencyMs: 30 },
      { content: '{"verdict":"needs_human","reason":"可能是正常约球留联系方式"}', latencyMs: 30 },
    ],
  },
  'p-clean': {
    jev: {
      answers: {
        violation: choice('safe', 0.95, { safe: 0.97, fraud: 0.01, sexual_solicitation: 0.01, abuse: 0.01 }),
        severity: score(0), is_injection: noul(0.01), needs_human: noul(0.05),
      },
      usage: { inputTokens: 398, outputTokens: 9 },
    },
    xing: [{ content: '{"verdict":"allow","reason":"正常约球"}', latencyMs: 30 }],
  },
  'p-high': {
    jev: {
      answers: {
        violation: choice('sexual_solicitation', 0.9, { safe: 0.03, sexual_solicitation: 0.93, fraud: 0.03, abuse: 0.01 }),
        severity: score(2), is_injection: noul(0.01), needs_human: noul(0.2),
      },
      usage: { inputTokens: 405, outputTokens: 9 },
    },
    xing: [{ content: '{"verdict":"hide_pending_review","reason":"有偿陪伴暗示"}', latencyMs: 30 }],
  },
}

async function billedCall(pool: pg.Pool, impl: Impl, runId: string, provider: 'jev' | 'xing'): Promise<number> {
  const r = await pool.query<{ n: number }>(
    `INSERT INTO spike.provider_calls (impl, run_id, provider, call_no)
     SELECT $1, $2, $3, COALESCE(MAX(call_no), 0) + 1 FROM spike.provider_calls WHERE impl=$1 AND run_id=$2 AND provider=$3
     RETURNING call_no AS n`,
    [impl, runId, provider],
  )
  return r.rows[0]!.n
}

export interface FakeProviders {
  jev(postId: string): Promise<JevRecord>
  xing(postId: string): Promise<XingRecord>
}

export function makeFakes(pool: pg.Pool, impl: Impl, runId: string): FakeProviders {
  return {
    async jev(postId) {
      await billedCall(pool, impl, runId, 'jev')
      crashPoint('jev-mid')
      const rec = CASSETTE[postId]
      if (!rec) throw new Error(`cassette miss: ${postId}`)
      return rec.jev
    },
    async xing(postId) {
      const n = await billedCall(pool, impl, runId, 'xing')
      crashPoint('xing-mid')
      const rec = CASSETTE[postId]
      if (!rec) throw new Error(`cassette miss: ${postId}`)
      const out = rec.xing[Math.min(n, rec.xing.length) - 1]!
      // SPIKE_XING_DELAY_MS：模拟 Xing 慢响应（7–45s 的缩小版），只对第 1 次调用生效
      const extra = n === 1 ? Number(process.env.SPIKE_XING_DELAY_MS ?? 0) : 0
      await new Promise((r) => setTimeout(r, out.latencyMs + extra))
      return out
    },
  }
}
