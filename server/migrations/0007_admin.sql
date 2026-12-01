-- V1.2-7 管理后台：举报工单化、阶梯处罚、申诉（零坐标、零明文凭证，docs/data/v1.2-7-admin.md）
--
-- 设计说明（LEARNING §2）：
-- 1. 举报按「被举报目标 (target_type, target_id)」聚合处置：同一目标的所有 open 举报在一次处置事务中原子翻转状态，
--    idx_reports_queue 部分索引只收录 status='open' 的活跃工单，使 GROUP BY 热集体积与历史总举报数解耦；
--    键集游标按 (min(created_at), target_type, target_id) 严格全序翻页，避免深翻 OFFSET 扫描与并发处置漂移。
-- 2. admin_penalties 通过部分唯一索引 idx_admin_penalties_active_user (user_id) WHERE status='active'
--    在数据库层兜底「一人至多一条生效中处罚」，消除并发重复处罚竞态；ends_at NULL 代表永久处罚；
--    所有读/写/登录判定前先执行 lazyExpirePenalties 把过期行翻成 expired，避免依赖后台定时轮询产生窗口期。
-- 3. admin_appeals 通过部分唯一索引 idx_admin_appeals_pending (penalty_id) WHERE status='pending'
--    限制单次处罚至多 1 条待审申诉；approve 分支与解封处罚在同一事务内按 users -> admin_penalties -> admin_appeals 锁序完成。

ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'actioned', 'dismissed')),
  ADD COLUMN IF NOT EXISTS handled_at timestamptz,
  ADD COLUMN IF NOT EXISTS handled_action text,
  ADD COLUMN IF NOT EXISTS penalty_id uuid;

-- 仅索引待处理举报，GROUP BY 聚合队列热集始终维持在未处置集合内
CREATE INDEX IF NOT EXISTS idx_reports_queue
  ON reports (status, target_type, created_at, target_id)
  WHERE status = 'open';

-- 仅索引已处置举报，加速后台统计「今日已处置」查询
CREATE INDEX IF NOT EXISTS idx_reports_handled_at
  ON reports (handled_at DESC)
  WHERE handled_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS admin_penalties (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('mute', 'ban')),
  -- 1: 24h | 2: 7d | 3: 30d | 4: 永久 (ends_at IS NULL)
  level smallint NOT NULL CHECK (level BETWEEN 1 AND 4),
  reason text NOT NULL,
  source_report_id uuid,
  status text NOT NULL CHECK (status IN ('active', 'lifted', 'expired')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  lifted_at timestamptz,
  lift_reason text,
  operator text NOT NULL DEFAULT 'admin',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

-- 数据库层防并发双开处罚：同一用户最多存在 1 条 status='active' 的处罚
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_penalties_active_user
  ON admin_penalties (user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_admin_penalties_user_created
  ON admin_penalties (user_id, created_at DESC, id ASC);

-- 处罚列表分页（支持按 active/all 键集翻页）
CREATE INDEX IF NOT EXISTS idx_admin_penalties_status_created
  ON admin_penalties (status, created_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS admin_appeals (
  id uuid PRIMARY KEY,
  penalty_id uuid NOT NULL REFERENCES admin_penalties(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note text,
  created_at timestamptz NOT NULL,
  decided_at timestamptz
);

-- 每次处罚至多一条待审核申诉
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_appeals_pending
  ON admin_appeals (penalty_id)
  WHERE status = 'pending';

-- 待处理申诉队列键集分页部分索引
CREATE INDEX IF NOT EXISTS idx_admin_appeals_queue
  ON admin_appeals (created_at ASC, id ASC)
  WHERE status = 'pending';
