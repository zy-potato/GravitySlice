-- ============================================================================
-- 0016_agent_recording_json.sql — V-AgentReviewer Stage 2 Step 6
-- 录制回放三列由 jsonb 演进为 json，保留精确键序保证 PG 导出录制经 replayAny 零差异自洽
--
-- 设计说明（docs/LEARNING.md §2）：
-- 1. 为什么 `agent_runs.initial_state_json` 与 `agent_steps.update_json` / `raw_json` 选用 `json` 而非 `jsonb`：
--    - PostgreSQL `jsonb` 内部按「键字节长度升序 → 字典序」重排对象键；
--    - `aegis-reviewer` 的 `brief`（`buildSynthMessages`）与 `ask`（`buildAgentMessages`）在实时 `drive()` 中
--      按 JS 内存原键序对工具结果执行 `JSON.stringify(r.output)` 并计算 `inputHash` 写入 `raw`；
--    - 若录制步骤以 `jsonb` 落库，回放导出读回时键序已被 PG 重排，会导致 `replayAny` 必报虚假的 `input` 指纹差异；
--    - 录制三列只作顺序读写与离线回放导出、不建 GIN 索引也不做 `->`/`@>` 查询，改为 `json` 既保留 PG 严格 JSON
--      语法校验，又按字节原样保真键序；运行态查询列 `agent_runs.state_json` / `models` / `tokens` 仍保持 `jsonb`。
-- ============================================================================

ALTER TABLE public.agent_runs
  ALTER COLUMN initial_state_json TYPE json USING initial_state_json::text::json;

ALTER TABLE public.agent_steps
  ALTER COLUMN update_json DROP DEFAULT,
  ALTER COLUMN update_json TYPE json USING update_json::text::json,
  ALTER COLUMN update_json SET DEFAULT '{}'::json,
  ALTER COLUMN raw_json TYPE json USING raw_json::text::json;
