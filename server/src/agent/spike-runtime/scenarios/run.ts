/**
 * 场景编排：A / B 各跑同一组场景，每个 worker 生命周期是独立子进程，最后对账输出 JSON + 汇总表。
 * 运行：cd server/src/agent/spike-runtime && pnpm spike   （需要本机 Docker PG：gravityslice-postgres-1）
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditRunId, type AuditState } from '../shared/audit'
import { ensureDatabase, makePool, resetSchema, seedPosts, SPIKE_URL } from '../shared/db'
import { buildAuditGraph, makeCheckpointer } from '../b-langgraph/audit-graph'
import { LangGraphRunner } from '../b-langgraph/runner'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const TWO_DAYS = String(2 * 24 * 3600 * 1000)

type Env = Record<string, string>
function worker(args: string[], env: Env = {}): { out: Record<string, unknown> | null; code: number | null; signal: string | null } {
  const r = spawnSync(join(root, 'node_modules/.bin/tsx'), [join(here, 'worker.ts'), ...args], {
    cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000,
  })
  const last = r.stdout.trim().split('\n').filter(Boolean).pop()
  if (r.stderr.trim()) process.stderr.write(r.stderr.split('\n').filter((l) => !/ExperimentalWarning|--trace-warnings/.test(l)).join('\n'))
  return { out: last ? (JSON.parse(last) as Record<string, unknown>) : null, code: r.status, signal: r.signal }
}

function spawnWorker(a: string[], env: Env): Promise<Record<string, unknown> | null> {
  return import('node:child_process').then(
    ({ spawn }) =>
      new Promise((resolve) => {
        const p = spawn(join(root, 'node_modules/.bin/tsx'), [join(here, 'worker.ts'), ...a], { cwd: root, env: { ...process.env, ...env } })
        let buf = ''
        p.stdout.on('data', (d) => (buf += String(d)))
        p.on('close', () => {
          const last = buf.trim().split('\n').filter(Boolean).pop()
          resolve(last ? (JSON.parse(last) as Record<string, unknown>) : null)
        })
      }),
  )
}

/** 两个 resume 进程真并发 */
async function concurrent(args: string[][], env: Env): Promise<Array<Record<string, unknown> | null>> {
  const { spawn } = await import('node:child_process')
  return Promise.all(
    args.map(
      (a) =>
        new Promise<Record<string, unknown> | null>((resolve) => {
          const p = spawn(join(root, 'node_modules/.bin/tsx'), [join(here, 'worker.ts'), ...a], { cwd: root, env: { ...process.env, ...env } })
          let buf = ''
          p.stdout.on('data', (d) => (buf += String(d)))
          p.on('close', () => {
            const last = buf.trim().split('\n').filter(Boolean).pop()
            resolve(last ? (JSON.parse(last) as Record<string, unknown>) : null)
          })
        }),
    ),
  )
}

/** jsonb 会重排对象键，比较前先规范化 */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${k}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'undefined'
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function main() {
  await ensureDatabase()
  const pool = makePool()
  await resetSchema(pool)
  await seedPosts(pool, [
    { id: 'p-contact', text: '周末约球，加 v：abc123 详聊' },
    { id: 'p-clean', text: '今晚七点楼下篮球场缺两个人，来的吱一声' },
    { id: 'p-high', text: '同城陪玩，私下交易，包夜价格私聊' },
  ])
  const cp = makeCheckpointer(SPIKE_URL)
  await cp.setup()
  const lgRunner = new LangGraphRunner(pool, buildAuditGraph(pool, cp, 'v1'), 1)

  async function inspect(impl: 'A' | 'B', postId: string, cv: number) {
    const runId = `${impl}_${auditRunId(postId, cv)}`
    const one = async <T>(sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows as T[]
    const calls = await one<{ provider: string; n: string }>(
      'SELECT provider, count(*) n FROM spike.provider_calls WHERE impl=$1 AND run_id=$2 GROUP BY provider', [impl, runId])
    const attempts = await one<{ kind: string; n: string }>(
      'SELECT kind, count(*) n FROM spike.effect_attempts WHERE impl=$1 AND run_id=$2 GROUP BY kind', [impl, runId])
    const effects = await one<{ n: string }>(`SELECT count(*) n FROM spike.moderation_effects WHERE idem_key LIKE $1`, [`${impl}:${runId}:%`])
    const logs = await one<{ n: string }>('SELECT count(*) n FROM spike.admin_audit_logs WHERE impl=$1 AND run_id=$2', [impl, runId])
    const entries = await one<{ node: string; n: string }>(
      'SELECT node, count(*) n FROM spike.node_entries WHERE impl=$1 AND run_id=$2 GROUP BY node', [impl, runId])
    const steps = await one<{ seq: number; node: string; update_json: Partial<AuditState> }>(
      'SELECT seq, node, update_json FROM spike.agent_steps WHERE run_id=$1 ORDER BY seq', [runId])
    const run = (await one<{ status: string; current_node: string; state_json: AuditState; graph_version: number }>(
      'SELECT status, current_node, state_json, graph_version FROM spike.agent_runs WHERE id=$1', [runId]))[0]

    // 权威执行状态：A = agent_runs.state_json；B = LangGraph checkpoint 的 values
    let authoritative: Record<string, unknown> | undefined = run?.state_json as unknown as Record<string, unknown>
    let lg: unknown
    if (impl === 'B') {
      const snap = await lgRunner['graph'].getState({ configurable: { thread_id: runId } })
      authoritative = snap.values as Record<string, unknown>
      lg = { ...(await lgRunner.checkpointCount(runId)), effectiveNodes: await lgRunner.effectiveNodes(runId), next: snap.next }
    }
    // 对账：把审计表的 update 依序折叠，看是否等于权威状态
    const folded: Record<string, unknown> = { runId, postId, versions: authoritative?.['versions'] }
    for (const s of steps) Object.assign(folded, s.update_json)
    const keys = new Set([...Object.keys(folded), ...Object.keys(authoritative ?? {})])
    const diff = [...keys].filter((k) => canon(folded[k]) !== canon(authoritative?.[k]))
    const auditNodes = steps.map((s) => s.node)
    const dupNodes = auditNodes.filter((n, i) => auditNodes.indexOf(n) !== i)
    return {
      runId, status: run?.status, mirrorNode: run?.current_node, graphVersion: run?.graph_version,
      calls: Object.fromEntries(calls.map((c) => [c.provider, Number(c.n)])),
      effectAttempts: Object.fromEntries(attempts.map((c) => [c.kind, Number(c.n)])),
      effectsApplied: Number(effects[0]?.n ?? 0), adminLogs: Number(logs[0]?.n ?? 0),
      nodeEntries: Object.fromEntries(entries.map((e) => [e.node, Number(e.n)])),
      auditNodes, dupAuditNodes: dupNodes, auditVsStateDiff: diff,
      llmInAudit: steps.filter((s) => s.node === 'llm_review').map((s) => (s.update_json.llm as { reason?: string })?.reason),
      llmInState: (authoritative?.['llm'] as { reason?: string } | undefined)?.reason,
      notified: authoritative?.['notified'] ?? false,
      finalDecision: (authoritative?.['humanDecision'] as { action?: string } | undefined)?.action,
      lg,
    }
  }

  const results: Record<string, unknown> = {}
  for (const impl of ['A', 'B'] as const) {
    const R: Record<string, unknown> = {}
    // S0 对一个从未启动的运行做人工恢复（误投递 / 拼错 id）
    R['s0_resume_unknown'] = worker([impl, 'resume', 'p-contact', '99', 'remove', 'admin1'])
    R['s0_inspect'] = await inspect(impl, 'p-contact', 99)
    // S1 正常路径 + 启动幂等
    R['s1_clean'] = worker([impl, 'start', 'p-clean', '1'])
    R['s1_clean_dup'] = worker([impl, 'start', 'p-clean', '1'])
    R['s1_contact'] = worker([impl, 'start', 'p-contact', '1'])
    R['s1_contact_resume_2d'] = worker([impl, 'resume', 'p-contact', '1', 'remove', 'admin1'], { SPIKE_CLOCK_OFFSET_MS: TWO_DAYS })
    R['s1_high'] = worker([impl, 'start', 'p-high', '1'])
    R['s1_high_resume_2d'] = worker([impl, 'resume', 'p-high', '1', 'remove', 'admin1'], { SPIKE_CLOCK_OFFSET_MS: TWO_DAYS })
    R['s1_inspect'] = {
      clean: await inspect(impl, 'p-clean', 1), contact: await inspect(impl, 'p-contact', 1), high: await inspect(impl, 'p-high', 1),
    }

    // S2 worker 在调 Xing 途中被 SIGKILL（钱已花、响应未落盘）
    R['s2_crash'] = worker([impl, 'start', 'p-contact', '2'], { SPIKE_CRASH: 'xing-mid' })
    await sleep(1700)
    R['s2_recover'] = worker([impl, 'recover', 'p-contact', '2'])
    R['s2_inspect'] = await inspect(impl, 'p-contact', 2)

    // S3 llm_review 已完成、checkpoint 提交前被杀（B：审计已双写）
    R['s3_crash'] = worker([impl, 'start', 'p-contact', '3'], { SPIKE_CRASH: 'before-commit:llm_review' })
    await sleep(1700)
    R['s3_recover'] = worker([impl, 'recover', 'p-contact', '3'])
    R['s3_inspect'] = await inspect(impl, 'p-contact', 3)

    // S4 hide 副作用已写、checkpoint 提交前被杀
    R['s4_crash'] = worker([impl, 'start', 'p-high', '4'], { SPIKE_CRASH: 'after-effect:hide' })
    await sleep(1700)
    R['s4_recover'] = worker([impl, 'recover', 'p-high', '4'])
    R['s4_inspect'] = await inspect(impl, 'p-high', 4)

    // S5 等人 2 天后，两位管理员几乎同时点「驳回 / 恢复」（两个进程并发 resume），重复 5 轮
    const s5: unknown[] = []
    for (let i = 0; i < 5; i++) {
      const cv = 50 + i
      worker([impl, 'start', 'p-contact', String(cv)])
      const outs = await concurrent(
        [[impl, 'resume', 'p-contact', String(cv), 'remove', 'adminA'], [impl, 'resume', 'p-contact', String(cv), 'restore', 'adminB']],
        { SPIKE_CLOCK_OFFSET_MS: TWO_DAYS },
      )
      const ins = await inspect(impl, 'p-contact', cv)
      s5.push({ outs: outs.map((o) => o?.['result'] ?? o?.['error']), executeAttempts: ins.effectAttempts['execute'] ?? 0,
        adminLogs: ins.adminLogs, awaitHumanEntries: ins.nodeEntries['await_human'] ?? 0, auditNodes: ins.auditNodes,
        finalDecision: ins.finalDecision, diff: ins.auditVsStateDiff })
    }
    R['s5_rounds'] = s5

    // S8 慢 worker：Xing 第 1 次调用卡 3s（超过 A 的 1.5s 租约）；1.7s 后回收器认为它死了，另起 worker 接管
    {
      const slow = spawnWorker([impl, 'start', 'p-contact', '9'], { SPIKE_XING_DELAY_MS: '3000' })
      await sleep(1700)
      const reclaim = spawnWorker([impl, 'recover', 'p-contact', '9'], {})
      R['s8_slow_vs_reclaimer'] = await Promise.all([slow, reclaim])
      R['s8_inspect'] = await inspect(impl, 'p-contact', 9)
    }

    // S6 等人期间发布新版图（v2：execute 后加 notify_author），用新代码恢复老运行
    R['s6_start'] = worker([impl, 'start', 'p-contact', '6'])
    R['s6_resume_on_v2'] = worker([impl, 'resume', 'p-contact', '6', 'remove', 'admin1', 'v2'], { SPIKE_CODE_VERSION: '2', SPIKE_CLOCK_OFFSET_MS: TWO_DAYS })
    R['s6_inspect'] = await inspect(impl, 'p-contact', 6)

    if (impl === 'B') {
      // S7（仅 B）不兼容发布：人工节点改名后恢复老运行
      R['s7_start'] = worker([impl, 'start', 'p-contact', '7'])
      R['s7_resume_on_v3'] = worker([impl, 'resume', 'p-contact', '7', 'remove', 'admin1', 'v3'], { SPIKE_CLOCK_OFFSET_MS: TWO_DAYS })
      R['s7_inspect'] = await inspect(impl, 'p-contact', 7)
      // S5'（B + 我们自己加的 CAS 守卫）
      R['s5g_start'] = worker([impl, 'start', 'p-contact', '8']) // 只跑 1 轮作演示
      R['s5g_double_resume'] = await concurrent(
        [[impl, 'resume', 'p-contact', '8', 'remove', 'adminA'], [impl, 'resume', 'p-contact', '8', 'restore', 'adminB']],
        { SPIKE_CLOCK_OFFSET_MS: TWO_DAYS, SPIKE_B_GUARD: '1' },
      )
      R['s5g_inspect'] = await inspect(impl, 'p-contact', 8)
    }
    results[impl] = R
  }

  // 存储放大：每次运行在 lg.* 里写了多少行
  const lgRows = (await pool.query<{ t: string; n: string }>(
    `SELECT 'checkpoints' t, count(*) n FROM lg.checkpoints UNION ALL SELECT 'writes', count(*) FROM lg.checkpoint_writes
     UNION ALL SELECT 'blobs', count(*) FROM lg.checkpoint_blobs`)).rows
  const lgBytes = (await pool.query<{ n: string }>(
    `SELECT pg_total_relation_size('lg.checkpoints') + pg_total_relation_size('lg.checkpoint_writes') + pg_total_relation_size('lg.checkpoint_blobs') AS n`)).rows[0]?.n
  const stepRows = (await pool.query<{ impl: string; n: string }>(
    `SELECT r.impl, count(*) n FROM spike.agent_steps s JOIN spike.agent_runs r ON r.id = s.run_id GROUP BY r.impl`)).rows
  const perRunBytes = (await pool.query<{ impl: string; runs: string; bytes: string }>(`
    SELECT 'A' impl, (SELECT count(*) FROM spike.agent_runs WHERE impl='A') runs,
      (SELECT COALESCE(sum(pg_column_size(s.*)),0) FROM spike.agent_steps s WHERE run_id LIKE 'A_%')
      + (SELECT COALESCE(sum(pg_column_size(r.*)),0) FROM spike.agent_runs r WHERE impl='A') bytes
    UNION ALL
    SELECT 'B', (SELECT count(*) FROM spike.agent_runs WHERE impl='B'),
      (SELECT COALESCE(sum(pg_column_size(c.*)),0) FROM lg.checkpoints c) + (SELECT COALESCE(sum(pg_column_size(w.*)),0) FROM lg.checkpoint_writes w)
      + (SELECT COALESCE(sum(pg_column_size(b.*)),0) FROM lg.checkpoint_blobs b)`)).rows
  results['storage'] = { lgRows, lgBytes, stepRows, perRunBytes }

  const outPath = join(root, 'spike-results.json')
  writeFileSync(outPath, JSON.stringify(results, null, 2))
  process.stdout.write(`wrote ${outPath}\n`)
  await cp.end()
  await pool.end()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
