-- ============================================================================
-- 0015_agent_proposals_slot.sql — V-AgentReviewer Stage 2 Step 4（收口 Step2 M-4）
--
-- 设计说明（LEARNING §2）：
-- 1. 核对 aegis-reviewer/src/runtime/briefPrompts.ts（parseDraft）确认：
--    brief 图单次运行允许产出最多 3 条提案，且不按 kind 去重（例如同时产出 2 张 ops_ticket 或
--    2 张 collection 卡片）。原唯一索引 (run_id, kind) 在此场景会触发 23505 唯一冲突导致建卡失败。
-- 2. 为 agent_proposals 补齐非负序号列 slot（DEFAULT 0），并将唯一索引演进为 (run_id, kind, slot)：
--    - audit 图固定使用 slot = 0，维持「同一 runId 至多一张 content_moderation 卡」的强幂等语义；
--    - brief / ask 图按 state.proposals 数组下标依次写入 slot = 0, 1, 2，同时满足同 kind 多提案并存
--      与重试/死信/崩溃重跑下的 ON CONFLICT (run_id, kind, slot) 幂等兜底。
-- 3. 独立编号 0015 确保已执行过 0014_agent.sql 的本机开发库与测试库都能幂等自动升级。
-- ============================================================================

ALTER TABLE public.agent_proposals
  ADD COLUMN IF NOT EXISTS slot integer NOT NULL DEFAULT 0 CHECK (slot >= 0);

DROP INDEX IF EXISTS public.idx_agent_proposals_run_kind;

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_proposals_run_kind_slot
  ON public.agent_proposals (run_id, kind, slot);
