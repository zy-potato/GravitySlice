-- V1.3-2 云端机审复审队列、R4 脱敏推荐漏斗日聚合、P7 广场官方精选专题（docs/data/v1.3-2-ops-curation.md）
--
-- 设计说明（LEARNING §2）：
-- 1. moderation_tasks 通过部分索引 idx_moderation_tasks_pending 仅覆盖 status='pending' 的待审队列，
--    按 (risk_level DESC, created_at ASC, id ASC) 排序实现高危优先键集翻页，热集体积与历史归档解耦；
--    同时以部分唯一索引 idx_moderation_tasks_dedupe 约束同一 (target_type, target_id, scene) 至多一条待审单，防重试风暴重复排队。
-- 2. rec_funnel_daily 采用复合主键 (day, slice, recall_source, personalize_enabled) 存日聚合计数，
--    写路径走单条 INSERT ... ON CONFLICT DO UPDATE 原子累加，彻底不落单用户行为流水与任何坐标/PII，
--    在 2C2G 小规格节点上同时实现零隐私泄漏与极低磁盘/索引开销。
-- 3. plaza_collections 与 plaza_collection_posts 通过 ON DELETE CASCADE 自动清理被删帖子关联，
--    idx_plaza_collections_active 部分索引只收录 active=true 的上线专题，确保广场首屏读专题列表恒为亚毫秒级索引扫描。

-- 1. 云端机审复审任务表
CREATE TABLE IF NOT EXISTS moderation_tasks (
  id uuid PRIMARY KEY,
  target_type text NOT NULL CHECK (target_type IN ('post', 'comment', 'signal', 'user_profile', 'post_image', 'chat_image', 'video_poster', 'dm_message')),
  target_id text NOT NULL,
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  scene text NOT NULL,
  provider text NOT NULL DEFAULT 'local',
  risk_level smallint NOT NULL DEFAULT 50 CHECK (risk_level BETWEEN 0 AND 100),
  labels jsonb NOT NULL DEFAULT '[]'::jsonb,
  snippet text NOT NULL DEFAULT '',
  provider_ref text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewer text,
  decision_note text,
  created_at timestamptz NOT NULL,
  decided_at timestamptz
);

-- 仅索引待人工复审任务，高危优先 + 键集全序翻页
CREATE INDEX IF NOT EXISTS idx_moderation_tasks_pending
  ON moderation_tasks (risk_level DESC, created_at ASC, id ASC)
  WHERE status = 'pending';

-- 同一目标同场景至多一条 pending 待审单，避免并发重试重复刷屏
CREATE UNIQUE INDEX IF NOT EXISTS idx_moderation_tasks_dedupe
  ON moderation_tasks (target_type, target_id, scene)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_moderation_tasks_owner
  ON moderation_tasks (owner_id, created_at DESC)
  WHERE owner_id IS NOT NULL;

-- 2. R4 脱敏推荐漏斗日聚合表（严禁含 user_id、IP 或任何坐标字段）
CREATE TABLE IF NOT EXISTS rec_funnel_daily (
  day date NOT NULL,
  slice text NOT NULL CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'none')),
  recall_source text NOT NULL CHECK (recall_source IN ('city_hot', 'pref_slice', 'social_2hop', 'explore_new', 'fallback', 'global', 'direct')),
  personalize_enabled boolean NOT NULL,
  exposures bigint NOT NULL DEFAULT 0 CHECK (exposures >= 0),
  clicks bigint NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  interacts bigint NOT NULL DEFAULT 0 CHECK (interacts >= 0),
  converts bigint NOT NULL DEFAULT 0 CHECK (converts >= 0),
  meetups bigint NOT NULL DEFAULT 0 CHECK (meetups >= 0),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (day, slice, recall_source, personalize_enabled)
);

CREATE INDEX IF NOT EXISTS idx_rec_funnel_daily_day
  ON rec_funnel_daily (day DESC);

-- 3. P7 广场官方精选专题 / 合集
CREATE TABLE IF NOT EXISTS plaza_collections (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,47}$'),
  title text NOT NULL,
  subtitle text NOT NULL DEFAULT '',
  cover_url text,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT false,
  created_by text NOT NULL DEFAULT 'admin',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plaza_collections_active
  ON plaza_collections (sort_order ASC, created_at DESC, id ASC)
  WHERE active = true;

CREATE TABLE IF NOT EXISTS plaza_collection_posts (
  collection_id uuid NOT NULL REFERENCES plaza_collections(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  added_at timestamptz NOT NULL,
  PRIMARY KEY (collection_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_plaza_collection_posts_order
  ON plaza_collection_posts (collection_id, position ASC, added_at DESC);
