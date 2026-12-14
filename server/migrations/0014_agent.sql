-- ============================================================================
-- 0014_agent.sql — V-AgentReviewer Stage 2 Step 2
-- 核心表（agent_*）、pgcrypto 脱敏视图（v_agent_*）与最小权限只读角色（gs_agent_ro）
-- 真相源：
--   - /Users/zy/Personal/aegis-reviewer/docs/data/v-agent-reviewer.md §8
--   - /Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md §2.1–§2.2、§3.5
--   - docs/DECISIONS.md（2026-12-14 Stage 2 架构拍板）
--
-- 设计说明（LEARNING §2）：
-- 1. 事务边界与单连接池同事务写（§8.4）：
--    agent_runs / agent_steps / agent_proposals / agent_breaker_events 与业务写路径共用主连接池，
--    保证副作用节点（熔断隐藏、建提案卡、执行人工裁决）与 checkpoint 推进在同一个 PG 事务内原子提交；
--    一旦崩溃在 COMMIT 前则整体回滚，COMMIT 后已有 checkpoint + 唯一索引兜底不会重复执行。
-- 2. 索引选型与热集控制（适配 2C2G 小规格节点）：
--    - agent_runs(status, lease_until) 支撑兜底扫描 listReclaimable() 的租约回收与待认领队列；
--    - agent_runs(target_type, target_id, content_version) WHERE target_type IS NOT NULL 部分索引
--      只收录审计图行，跳过 brief/ask 运行，支撑按内容版本幂等查审单与 lag 统计；
--    - agent_runs(graph, graph_version) WHERE status = 'waiting_human' 部分索引使启动发版守卫
--      assertResumable() 只扫等待人工的极小热集；
--    - agent_proposals(run_id, kind) 唯一索引兜底同一运行同类型提案不重复建卡；
--    - agent_breaker_events(run_id) WHERE kind = 'hide' 部分唯一索引保证同一 runId 最多计一次隐藏，
--      配合 pg_advisory_xact_lock 消除并发 L2 击穿熔断上限 N 的竞态，同时允许多条 trip/reset 审计事件。
-- 3. 录制回放与一致性兼容（HOST-INTEGRATION §2.2）：
--    - agent_runs.initial_state_json 只在 create 时写一次用于逐步回放（state_json 会随节点推进被覆盖）；
--    - agent_runs.graph 仅校验非空而不写死 ('audit','brief','ask') 枚举，兼容 runStoreConformance
--      使用随机隔离图名（conf-<8位>-*）在同测试库并发运行；
--    - agent_steps.raw_json 原样保存模型/工具/人工录制数据，start_seq 记录节点开始前的 step_count
--      （记账/人工/死信步为 NULL），支持跨 drive 崩溃重跑的精确回放。
-- 4. 隐私红线与数据库层纵深防御（§8.3）：
--    - 启用 pgcrypto，通过 gs_agent_author_ref(uuid) 读取事务内注入的 current_setting('app.agent_author_salt', false)
--      实时计算 HMAC-SHA256(salt, user_id) 前 16 位 hex：盐值不落库、未设盐或空盐立即报错（fail-closed）；
--    - 5 个 v_agent_* 脱敏视图均启用 WITH (security_barrier = true) 阻断外层恶意谓词下推侧信道，
--      并利用 PG 视图默认 owner 权限检查底层表，彻底隐藏 user_id/author_id/visitor_id/reporter_id、
--      signals 坐标与网格列（lat_grid/lng_grid/geom）及私域表（dm_message/meet_message/visitor）；
--    - v_agent_author_compliance 先按 30 天时间窗聚合成少量违规作者再 LEFT JOIN users，避免
--      security_barrier 下对全量用户触发 N+1 相关子查询；
--    - gs_agent_ro 仅授予 5 个脱敏视图的 SELECT 与 gs_agent_author_ref 的 EXECUTE，对全部业务表
--      与 agent_* 表零权限，并在角色级强锁 default_transaction_read_only = on 与 15s 语句超时。
-- ============================================================================

-- 1. 启用 pgcrypto（幂等，用于脱敏视图内计算 HMAC-SHA256）
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 2. 五张 Agent 核心表与索引
-- ============================================================================

-- 2.1 运行主表（checkpoint + 租约 + 版本组 + 路由摘要）
CREATE TABLE IF NOT EXISTS agent_runs (
  -- 审计图使用 sha256(targetType, targetId, contentVersion, policyVersion) 前 32 位 hex；brief / ask 使用 UUID
  id text PRIMARY KEY CHECK (length(btrim(id)) > 0),
  -- 生产三图为 audit / brief / ask；不写死枚举以兼容 runStoreConformance 随机隔离图名（conf-*-*）
  graph text NOT NULL CHECK (length(btrim(graph)) > 0),
  graph_version text NOT NULL CHECK (length(btrim(graph_version)) > 0),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'waiting_human', 'done', 'failed')),
  current_node text NOT NULL CHECK (length(btrim(current_node)) > 0),
  step_count integer NOT NULL DEFAULT 0 CHECK (step_count >= 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  -- 建运行时的初始 State（仅 create 写入一次，用于逐步录制回放；严禁写入原文/密钥/PII/坐标）
  initial_state_json jsonb NOT NULL,
  -- 随节点推进覆盖的当前脱敏 State
  state_json jsonb NOT NULL,
  -- 租约持有人为「每次 drive 一个随机令牌」（<worker>#<uuid>），无「自己持有」重入分支
  lease_owner text,
  lease_until timestamptz,
  -- release 时记录最近一次异常短原因（如 error:llm_review / wall_clock），不含正文或 SQL
  last_error text,
  -- waiting_human 期间的人工上下文，resume 或后续提交清空为 NULL
  interrupt_json jsonb,
  -- 仅审计图使用：数据库层卡死公域三类白名单，物理阻断私域对象进入审单
  target_type text CHECK (target_type IS NULL OR target_type IN ('post', 'comment', 'signal')),
  target_id text,
  content_version integer CHECK (content_version IS NULL OR content_version >= 0),
  -- 版本组与模型/token 观测摘要（契约 §7.5）
  policy_version text,
  thresholds_version text,
  lexicon_version text,
  models jsonb NOT NULL DEFAULT '{}'::jsonb,
  tokens jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_route text CHECK (first_route IS NULL OR first_route IN ('allow', 'escalate', 'high_risk')),
  final_route text CHECK (final_route IS NULL OR final_route IN ('allow', 'escalate', 'high_risk', 'skipped')),
  failed boolean NOT NULL DEFAULT false,
  sampled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 契约 §8.1 索引 1：支撑 listReclaimable()（queued 无租约 + running 租约过期回收）
CREATE INDEX IF NOT EXISTS idx_agent_runs_status_lease
  ON agent_runs (status, lease_until);

-- 契约 §8.1 索引 2：支撑兜底扫描按 (target_type, target_id, content_version) 查当前版本审单（部分索引跳过 brief/ask）
CREATE INDEX IF NOT EXISTS idx_agent_runs_target
  ON agent_runs (target_type, target_id, content_version)
  WHERE target_type IS NOT NULL;

-- 契约 §8.1 索引 3：支撑按最终路由筛选历史运行与截断放行抽查
CREATE INDEX IF NOT EXISTS idx_agent_runs_final_route_created
  ON agent_runs (final_route, created_at DESC);

-- 发版守卫热集部分索引：assertResumable() 启动扫描 waiting_human 运行的去重 (graph, graph_version)
CREATE INDEX IF NOT EXISTS idx_agent_runs_waiting_versions
  ON agent_runs (graph, graph_version)
  WHERE status = 'waiting_human';

-- 后台运行列表键集游标分页索引
CREATE INDEX IF NOT EXISTS idx_agent_runs_created_id
  ON agent_runs (created_at DESC, id DESC);

-- 2.2 运行步骤审计与录制回放表（执行状态 = 审计记录）
CREATE TABLE IF NOT EXISTS agent_steps (
  run_id text NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  seq integer NOT NULL CHECK (seq >= 1),
  node text NOT NULL CHECK (length(btrim(node)) > 0),
  -- 普通节点为驱动令牌（<worker>#<uuid>），人工裁决步骤为 human:<by>
  worker text NOT NULL CHECK (length(btrim(worker)) > 0),
  ms integer NOT NULL DEFAULT 0 CHECK (ms >= 0),
  update_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- 模型/工具/人工/死信的录制数据原样落库（严禁含原文/密钥/PII/坐标）；无录制数据时为 NULL
  raw_json jsonb,
  -- 节点步骤开始时的 step_count（在其自身 <node>:reserve 之前）；记账/人工/死信步为 NULL
  start_seq integer CHECK (start_seq IS NULL OR start_seq >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, seq)
);

-- 2.3 提案卡表（人工审批唯一出口，永不自动删帖封号）
CREATE TABLE IF NOT EXISTS agent_proposals (
  id uuid PRIMARY KEY,
  run_id text NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('content_moderation', 'collection', 'announcement', 'ops_ticket')),
  -- 同一次运行内提案序号（从 0 起）：audit 固定 0，brief 最多 3 条且允许同 kind 多提案并存（收口 Step2 M-4）
  slot integer NOT NULL DEFAULT 0 CHECK (slot >= 0),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high')),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'dismissed')),
  decided_by text,
  -- 管理员自由文本备注只落此列，不夹带进 resume 决定对象与 agent_steps.raw_json（HOST-INTEGRATION §3.4）
  decision_note text,
  mark text CHECK (mark IS NULL OR mark IN ('false_positive', 'false_negative')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

-- 幂等兼容早期 Step 2 库：补齐 slot 列并替换旧 (run_id, kind) 索引为 (run_id, kind, slot)
ALTER TABLE agent_proposals
  ADD COLUMN IF NOT EXISTS slot integer NOT NULL DEFAULT 0 CHECK (slot >= 0);

DROP INDEX IF EXISTS idx_agent_proposals_run_kind;

-- 契约 §8.2 唯一索引演进（收口 Step2 M-4）：同一运行同 (kind, slot) 至多一张，兼顾 audit 单卡幂等与 brief 同 kind 多提案
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_proposals_run_kind_slot
  ON agent_proposals (run_id, kind, slot);

-- 后台待审提案列表部分索引（按 priority 升序时 'high' < 'normal'，高优自动置顶）
CREATE INDEX IF NOT EXISTS idx_agent_proposals_pending_queue
  ON agent_proposals (priority ASC, created_at ASC, id ASC)
  WHERE status = 'pending';

-- 按类型/状态筛选提案列表与合规统计索引
CREATE INDEX IF NOT EXISTS idx_agent_proposals_kind_status_created
  ON agent_proposals (kind, status, created_at DESC, id DESC);

-- 2.4 管理员问答会话表（仅给 ask 图使用）
CREATE TABLE IF NOT EXISTS agent_sessions (
  id uuid PRIMARY KEY,
  admin_id text NOT NULL CHECK (length(btrim(admin_id)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_sessions_admin_created
  ON agent_sessions (admin_id, created_at DESC);

-- 2.5 方案 B 熔断事件与审计表（状态持久化在 PG 而非 Redis，重启不丢）
CREATE TABLE IF NOT EXISTS agent_breaker_events (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('hide', 'trip', 'reset')),
  -- 不可变审计关联键（不建 ON DELETE SET NULL 外键，避免清理历史 agent_runs 时破坏审计记录或与下述 CHECK 冲突）
  run_id text,
  actor text NOT NULL DEFAULT 'agent' CHECK (length(btrim(actor)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'hide' OR run_id IS NOT NULL)
);

-- 幂等清理旧草稿外键（若曾存在），确保删除 agent_runs 不会触发 23514 冲突
ALTER TABLE agent_breaker_events
  DROP CONSTRAINT IF EXISTS agent_breaker_events_run_id_fkey;

-- 契约 §8.2 部分唯一索引：同一 runId 最多写入一次 hide 事件，保证方案 B 隐藏与计数幂等
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_breaker_events_hide_run
  ON agent_breaker_events (run_id)
  WHERE kind = 'hide';

-- 10 分钟滑动窗口隐藏计数热集部分索引
CREATE INDEX IF NOT EXISTS idx_agent_breaker_events_hide_window
  ON agent_breaker_events (created_at DESC)
  WHERE kind = 'hide';

-- 读取最近一条 trip / reset 判定当前熔断状态的部分索引
CREATE INDEX IF NOT EXISTS idx_agent_breaker_events_state
  ON agent_breaker_events (created_at DESC)
  WHERE kind IN ('trip', 'reset');

-- ============================================================================
-- 3. HMAC-SHA256 author_ref 脱敏函数与空表 fail-closed 盐守卫（盐不落库）
-- ============================================================================

-- 盐前置校验函数（只返回 true 或抛错，绝不返回盐本身）：
-- 在各视图中以 InitPlan 子查询 `(SELECT public.gs_agent_assert_salt())` 触发，
-- 即使底层业务表当前为 0 行也会在扫描前立刻执行一次并 fail-closed 拒绝未配盐/空盐查询，
-- 避免测试空表时掩盖漏注入盐的缺陷、上线有数据后才暴露。
CREATE OR REPLACE FUNCTION public.gs_agent_assert_salt()
RETURNS boolean
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
DECLARE
  v_salt text;
BEGIN
  -- missing_ok = false：未执行 SET LOCAL app.agent_author_salt 时直接抛 42704 拒绝查询
  v_salt := current_setting('app.agent_author_salt', false);
  -- 拒绝空字符串或纯空白盐，避免退化为无盐可逆哈希
  IF length(btrim(v_salt)) = 0 THEN
    RAISE EXCEPTION 'app.agent_author_salt must be a non-empty string'
      USING ERRCODE = '22023';
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.gs_agent_author_ref(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
STRICT
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
DECLARE
  v_salt text;
BEGIN
  v_salt := current_setting('app.agent_author_salt', false);
  IF length(btrim(v_salt)) = 0 THEN
    RAISE EXCEPTION 'app.agent_author_salt must be a non-empty string'
      USING ERRCODE = '22023';
  END IF;
  -- 显式限定 public.hmac 防 search_path 劫持；与 Node createHmac('sha256', salt).update(uuid, 'utf8') 逐字节一致
  RETURN left(
    encode(
      public.hmac(
        convert_to(p_user_id::text, 'UTF8'),
        convert_to(v_salt, 'UTF8'),
        'sha256'
      ),
      'hex'
    ),
    16
  );
END;
$$;

-- ============================================================================
-- 4. 五个 v_agent_* 脱敏视图（全部启用 security_barrier = true 防谓词下推侧信道）
-- ============================================================================

-- 4.1 公开帖子视图（含 auto_hidden，过滤 is_demo；零 author_id / 零坐标）
CREATE OR REPLACE VIEW public.v_agent_public_posts
WITH (security_barrier = true)
AS
SELECT
  p.id,
  public.gs_agent_author_ref(p.author_id) AS author_ref,
  p.title,
  p.text,
  COALESCE(
    (
      SELECT array_agg(pt.tag ORDER BY pt.position ASC, pt.tag ASC)
      FROM public.post_tags pt
      WHERE pt.post_id = p.id
    ),
    ARRAY[]::text[]
  ) AS tags,
  p.category,
  p.slice,
  p.like_count,
  p.comment_count,
  p.signal_count,
  p.meet_count,
  p.view_count,
  p.edit_count,
  p.created_at,
  p.auto_hidden
FROM public.posts p
WHERE (SELECT public.gs_agent_assert_salt())
  AND p.is_demo = false;

-- 4.2 公开评论视图（关联非演示帖子；零 author_id / 零坐标）
CREATE OR REPLACE VIEW public.v_agent_public_comments
WITH (security_barrier = true)
AS
SELECT
  c.id,
  c.post_id,
  public.gs_agent_author_ref(c.author_id) AS author_ref,
  c.text,
  c.auto_hidden,
  c.created_at
FROM public.post_comments c
JOIN public.posts p ON p.id = c.post_id
WHERE (SELECT public.gs_agent_assert_salt())
  AND p.is_demo = false;

-- 4.3 公开信号视图（严禁暴露 visitor_id、lat_grid、lng_grid、geom，只留模糊地标名）
CREATE OR REPLACE VIEW public.v_agent_public_signals
WITH (security_barrier = true)
AS
SELECT
  s.id,
  public.gs_agent_author_ref(s.visitor_id) AS author_ref,
  s.note,
  s.slice,
  s.place_label,
  s.status,
  s.created_at,
  s.expires_at
FROM public.signals s
WHERE (SELECT public.gs_agent_assert_salt())
  AND s.is_demo = false;

-- 4.4 公域被举报目标视图（严格白名单 post / comment / signal；彻底屏蔽 dm_message / meet_message / visitor 与 reporter_id）
CREATE OR REPLACE VIEW public.v_agent_report_targets
WITH (security_barrier = true)
AS
SELECT
  r.id AS report_id,
  'post'::text AS target_type,
  r.target_id,
  public.gs_agent_author_ref(p.author_id) AS author_ref,
  p.title AS target_title,
  p.text AS target_text,
  r.reason AS report_reason,
  r.status AS report_status,
  r.created_at AS reported_at
FROM public.reports r
JOIN public.posts p
  ON r.target_type = 'post'
 AND p.id = r.target_id
 AND p.is_demo = false
WHERE (SELECT public.gs_agent_assert_salt())
UNION ALL
SELECT
  r.id AS report_id,
  'comment'::text AS target_type,
  r.target_id,
  public.gs_agent_author_ref(c.author_id) AS author_ref,
  NULL::text AS target_title,
  c.text AS target_text,
  r.reason AS report_reason,
  r.status AS report_status,
  r.created_at AS reported_at
FROM public.reports r
JOIN public.post_comments c
  ON r.target_type = 'comment'
 AND c.id = r.target_id
JOIN public.posts p
  ON p.id = c.post_id
 AND p.is_demo = false
WHERE (SELECT public.gs_agent_assert_salt())
UNION ALL
SELECT
  r.id AS report_id,
  'signal'::text AS target_type,
  r.target_id,
  public.gs_agent_author_ref(s.visitor_id) AS author_ref,
  s.place_label AS target_title,
  s.note AS target_text,
  r.reason AS report_reason,
  r.status AS report_status,
  r.created_at AS reported_at
FROM public.reports r
JOIN public.signals s
  ON r.target_type = 'signal'
 AND s.id = r.target_id
 AND s.is_demo = false
WHERE (SELECT public.gs_agent_assert_salt());

-- 4.5 作者合规计数视图（零 user_id / 零 PII / 零私域；先聚 30 天热集再 LEFT JOIN 消除 N+1）
CREATE OR REPLACE VIEW public.v_agent_author_compliance
WITH (security_barrier = true)
AS
WITH upheld_30d AS (
  SELECT target_author_id AS user_id, COUNT(*)::integer AS cnt
  FROM (
    SELECT p.author_id AS target_author_id
    FROM public.reports r
    JOIN public.posts p
      ON r.target_type = 'post'
     AND p.id = r.target_id
     AND p.is_demo = false
    WHERE r.status = 'actioned'
      AND COALESCE(r.handled_at, r.created_at) >= now() - interval '30 days'
    UNION ALL
    SELECT c.author_id AS target_author_id
    FROM public.reports r
    JOIN public.post_comments c
      ON r.target_type = 'comment'
     AND c.id = r.target_id
    JOIN public.posts p
      ON p.id = c.post_id
     AND p.is_demo = false
    WHERE r.status = 'actioned'
      AND COALESCE(r.handled_at, r.created_at) >= now() - interval '30 days'
    UNION ALL
    SELECT s.visitor_id AS target_author_id
    FROM public.reports r
    JOIN public.signals s
      ON r.target_type = 'signal'
     AND s.id = r.target_id
     AND s.is_demo = false
    WHERE r.status = 'actioned'
      AND COALESCE(r.handled_at, r.created_at) >= now() - interval '30 days'
  ) t
  GROUP BY target_author_id
),
rejected_30d AS (
  SELECT owner_id AS user_id, COUNT(*)::integer AS cnt
  FROM (
    -- 仅统计公开域云审驳回，严禁将 dm_message / chat_image / user_profile 私域记录混入 Agent 视图
    SELECT m.owner_id
    FROM public.moderation_tasks m
    WHERE m.owner_id IS NOT NULL
      AND m.status = 'rejected'
      AND m.target_type IN ('post', 'comment', 'signal', 'post_image', 'video_poster')
      AND COALESCE(m.decided_at, m.created_at) >= now() - interval '30 days'
    UNION ALL
    -- 同步纳入人工 confirmed 的 Agent 内容审核提案（先校验 UUID 格式再转 uuid，既走主键索引又防脏 target_id 报 22P02）
    SELECT p.author_id AS owner_id
    FROM public.agent_proposals ap
    JOIN public.agent_runs ar ON ar.id = ap.run_id
    JOIN public.posts p
      ON ar.target_type = 'post'
     AND p.id = (
       CASE
         WHEN ar.target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN ar.target_id::uuid
       END
     )
     AND p.is_demo = false
    WHERE ap.kind = 'content_moderation'
      AND ap.status = 'confirmed'
      AND COALESCE(ap.decided_at, ap.created_at) >= now() - interval '30 days'
    UNION ALL
    SELECT c.author_id AS owner_id
    FROM public.agent_proposals ap
    JOIN public.agent_runs ar ON ar.id = ap.run_id
    JOIN public.post_comments c
      ON ar.target_type = 'comment'
     AND c.id = (
       CASE
         WHEN ar.target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN ar.target_id::uuid
       END
     )
    JOIN public.posts p
      ON p.id = c.post_id
     AND p.is_demo = false
    WHERE ap.kind = 'content_moderation'
      AND ap.status = 'confirmed'
      AND COALESCE(ap.decided_at, ap.created_at) >= now() - interval '30 days'
    UNION ALL
    SELECT s.visitor_id AS owner_id
    FROM public.agent_proposals ap
    JOIN public.agent_runs ar ON ar.id = ap.run_id
    JOIN public.signals s
      ON ar.target_type = 'signal'
     AND s.id = (
       CASE
         WHEN ar.target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN ar.target_id::uuid
       END
     )
     AND s.is_demo = false
    WHERE ap.kind = 'content_moderation'
      AND ap.status = 'confirmed'
      AND COALESCE(ap.decided_at, ap.created_at) >= now() - interval '30 days'
  ) rj
  GROUP BY owner_id
)
SELECT
  public.gs_agent_author_ref(u.id) AS author_ref,
  GREATEST(0, floor(extract(epoch FROM (now() - u.created_at)) / 86400))::integer AS account_age_days,
  GREATEST(0, floor(extract(epoch FROM (now() - u.created_at)) / 3600))::integer AS account_age_hours,
  COALESCE(up.cnt, 0)::integer AS upheld_reports_30d,
  COALESCE(rj.cnt, 0)::integer AS rejected_content_30d
FROM public.users u
LEFT JOIN upheld_30d up ON up.user_id = u.id
LEFT JOIN rejected_30d rj ON rj.user_id = u.id
WHERE (SELECT public.gs_agent_assert_salt())
  AND u.is_demo = false;

-- ============================================================================
-- 5. 幂等只读角色 gs_agent_ro（仅授予 5 个脱敏视图 SELECT，对全部业务表与 agent_* 表零权限）
-- ============================================================================

DO $$
BEGIN
  -- PG 角色是集群全局对象；迁移中严禁硬编码密码（密码由运维/环境按需通过 ALTER ROLE 设置）
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gs_agent_ro') THEN
    CREATE ROLE gs_agent_ro
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      NOREPLICATION
      NOBYPASSRLS;
  ELSE
    -- 幂等收敛角色属性，防止手工误改提权
    ALTER ROLE gs_agent_ro
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      NOREPLICATION
      NOBYPASSRLS;
  END IF;

  -- 数据库级与 PUBLIC 收敛：
  -- 1) 必须从 PUBLIC 收回 TEMP 权限（NOINHERIT 不会阻断 PUBLIC 继承），防止 gs_agent_ro 经 BEGIN READ WRITE 建 pg_temp 对象；
  -- 2) 仅授予 gs_agent_ro 对当前库的 CONNECT 权限（数据库/schema 所有者不受 PUBLIC 收回影响）。
  EXECUTE format('REVOKE TEMP ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM gs_agent_ro', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO gs_agent_ro', current_database());
END $$;

-- 角色级安全护栏：默认只读事务 + 单个只读工具 15s 语句超时 + 锁/空闲事务上限（HOST-INTEGRATION §3.1）
ALTER ROLE gs_agent_ro SET default_transaction_read_only = on;
ALTER ROLE gs_agent_ro SET statement_timeout = '15s';
ALTER ROLE gs_agent_ro SET lock_timeout = '2s';
ALTER ROLE gs_agent_ro SET idle_in_transaction_session_timeout = '30s';

-- Schema / 表 / 序列 / 函数权限全量收敛后再精确放行白名单
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM gs_agent_ro;
GRANT USAGE ON SCHEMA public TO gs_agent_ro;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM gs_agent_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM gs_agent_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM gs_agent_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM gs_agent_ro;

-- 函数权限最小化：gs_agent_assert_salt / gs_agent_author_ref 仅授给 gs_agent_ro（视图调用者检查 EXECUTE），从 PUBLIC 收回
REVOKE ALL ON FUNCTION public.gs_agent_assert_salt() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gs_agent_assert_salt() TO gs_agent_ro;
REVOKE ALL ON FUNCTION public.gs_agent_author_ref(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gs_agent_author_ref(uuid) TO gs_agent_ro;

-- 唯一白名单：仅授予 5 个脱敏视图的 SELECT 权限，对所有业务表与 agent_* 表保持零权限
GRANT SELECT ON
  public.v_agent_public_posts,
  public.v_agent_public_comments,
  public.v_agent_public_signals,
  public.v_agent_report_targets,
  public.v_agent_author_compliance
TO gs_agent_ro;
