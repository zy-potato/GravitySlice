/**
 * Spike 专用库：本机 Docker PG 里的独立数据库 gs_agent_spike（不碰 gravityslice 主库、不建迁移）。
 * 每次跑 scenarios/run.ts 都会 DROP + 重建 spike / lg 两个 schema，结果可重复。
 *
 * 表的含义：
 *  - spike.posts / moderation_effects / effect_attempts / admin_audit_logs：模拟「业务事实」与副作用账本
 *  - spike.provider_calls：模型调用计费账本（跨进程统计「同一次审计到底调了几次 Jev / Xing」）
 *  - spike.agent_runs / agent_steps：复盘 §1.4 设想的执行记录 = 审计表（自研方案直接把它当 checkpoint）
 *  - lg.*：LangGraph PostgresSaver.setup() 自建的 checkpoint 表（方案 B 的第二份状态）
 */
import pg from 'pg'

const ADMIN_URL = process.env.SPIKE_PG_ADMIN_URL ?? 'postgresql://gravityslice:gravityslice@127.0.0.1:5432/gravityslice'
export const SPIKE_DB = 'gs_agent_spike'
export const SPIKE_URL = process.env.SPIKE_PG_URL ?? `postgresql://gravityslice:gravityslice@127.0.0.1:5432/${SPIKE_DB}`

export function makePool(max = 4): pg.Pool {
  return new pg.Pool({ connectionString: SPIKE_URL, max })
}

export async function ensureDatabase(): Promise<void> {
  const c = new pg.Client({ connectionString: ADMIN_URL })
  await c.connect()
  try {
    const r = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [SPIKE_DB])
    if (r.rowCount === 0) await c.query(`CREATE DATABASE ${SPIKE_DB}`)
  } finally {
    await c.end()
  }
}

export async function resetSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`
    DROP SCHEMA IF EXISTS spike CASCADE;
    DROP SCHEMA IF EXISTS lg CASCADE;
    CREATE SCHEMA spike;
    CREATE SCHEMA lg;

    CREATE TABLE spike.posts (
      id text PRIMARY KEY, text text NOT NULL,
      auto_hidden boolean NOT NULL DEFAULT false, removed boolean NOT NULL DEFAULT false
    );
    -- 副作用账本：幂等键唯一 → 同一副作用最多生效一次
    CREATE TABLE spike.moderation_effects (
      idem_key text PRIMARY KEY, impl text NOT NULL, kind text NOT NULL, post_id text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    -- 副作用「代码被执行了几次」（无唯一约束），用来观察重跑
    CREATE TABLE spike.effect_attempts (
      id bigserial PRIMARY KEY, impl text NOT NULL, run_id text NOT NULL, kind text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE spike.admin_audit_logs (
      id bigserial PRIMARY KEY, impl text NOT NULL, run_id text NOT NULL, action text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE spike.provider_calls (
      id bigserial PRIMARY KEY, impl text NOT NULL, run_id text NOT NULL, provider text NOT NULL,
      call_no int NOT NULL, at timestamptz NOT NULL DEFAULT now()
    );
    -- 节点入口计数（含 interrupt 前的代码），观察「恢复时节点从头重跑」
    CREATE TABLE spike.node_entries (
      id bigserial PRIMARY KEY, impl text NOT NULL, run_id text NOT NULL, node text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE spike.agent_runs (
      id text PRIMARY KEY, impl text NOT NULL, graph text NOT NULL, graph_version int NOT NULL,
      status text NOT NULL,            -- queued | running | waiting_human | done | failed
      current_node text NOT NULL,
      state_json jsonb NOT NULL,
      interrupt_json jsonb,
      step_count int NOT NULL DEFAULT 0,
      lease_owner text, lease_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE SEQUENCE spike.b_step_seq;
    CREATE TABLE spike.agent_steps (
      run_id text NOT NULL, seq int NOT NULL, node text NOT NULL,
      update_json jsonb NOT NULL, raw_json jsonb, worker text,
      at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (run_id, seq)
    );
  `)
}

export async function seedPosts(pool: pg.Pool, posts: Array<{ id: string; text: string }>): Promise<void> {
  for (const p of posts) {
    await pool.query('INSERT INTO spike.posts (id, text) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [p.id, p.text])
  }
}
