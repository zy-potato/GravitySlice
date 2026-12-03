-- V1.3-4：广场内容分区与引力精选、搜索热榜城市风向、后台数据大屏日聚合（docs/data/v1.3-4-plaza-search-metrics.md）
--
-- 设计说明（LEARNING §2）：
-- 1. posts.category 先以 DEFAULT 'share' 加列：PG 11+ 对带常量默认值的 ADD COLUMN 只改目录（不重写整表、只持有极短
--    ACCESS EXCLUSIVE 锁），随后一次 UPDATE 按「有视频 → video；切片映射」回填，与前端 defaultPostCategory 同口径。
-- 2. 所有新索引都是部分索引（WHERE auto_hidden = false / featured_at IS NOT NULL / status = 'active'），
--    只收录在线读路径会命中的热集，缩小索引体积与写放大，适配 2C2G 小规格节点。
-- 3. signals.city_id 只存内置城市 id（由应用层用已吸附的网格坐标推出），读路径与任何视图依旧零坐标。
-- 4. admin_daily_metrics 采用 (day, metric, dim) 长格式窄表：新增指标只加行不改表结构，便于 V1.3-5 Agent 按 metric 取数；
--    表内只有匿名聚合计数，不落任何用户 id、IP 或坐标。
-- 5. 由 schema_migrations 保证只执行一次；DDL 写成 IF NOT EXISTS / 先查约束。回填只改「需要映射到非 share 分区」的行，
--    既避免重写全表（STORED 生成列与 GIN 重算），手工重放也不会改写作者主动选择的分区。
-- 6. 部署顺序：先停旧 api 容器再迁移（rec_funnel_daily 主键重建后，旧代码的 ON CONFLICT 目标不再匹配会静默丢漏斗数据）。

-- 1. 帖子内容分区 + 后台加精
ALTER TABLE posts ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'share';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS featured_at timestamptz;

-- 回填：迁移由 schema_migrations 保证整文件只在一个事务里执行一次，故直接 UPDATE；与前端 defaultPostCategory 同口径
UPDATE posts p
   SET category = CASE
     WHEN EXISTS (SELECT 1 FROM media_videos v WHERE v.post_id = p.id) THEN 'video'
     WHEN p.slice IN ('basketball', 'badminton') THEN 'sports'
     WHEN p.slice IN ('coffee', 'meal') THEN 'city-guide'
     ELSE 'share'
   END
 WHERE p.category = 'share'
   AND (
     p.slice IN ('basketball', 'badminton', 'coffee', 'meal')
     OR EXISTS (SELECT 1 FROM media_videos v WHERE v.post_id = p.id)
   );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'posts' AND c.conname = 'posts_category_check'
  ) THEN
    ALTER TABLE posts
      ADD CONSTRAINT posts_category_check
      CHECK (category IN ('video', 'study', 'share', 'city-guide', 'sports', 'meetup'));
  END IF;
END $$;

-- 分区筛选 + 偏好分区召回（pref_category）键集索引
CREATE INDEX IF NOT EXISTS idx_posts_category_latest
  ON posts (category, created_at DESC, id DESC)
  WHERE auto_hidden = false;

-- 引力精选频道：加精时刻倒序键集索引，只收录已加精且未隐藏的帖子
CREATE INDEX IF NOT EXISTS idx_posts_featured
  ON posts (featured_at DESC, id DESC)
  WHERE featured_at IS NOT NULL AND auto_hidden = false;

-- 大屏日汇总按创建时间范围计数（含已隐藏帖，口径为「当日发帖数」）
CREATE INDEX IF NOT EXISTS idx_posts_created_at
  ON posts (created_at);

-- 2. 推荐画像按分区加权（slice_weights 保留不删，便于回滚）
ALTER TABLE user_interest_profiles
  ADD COLUMN IF NOT EXISTS category_weights jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3. R4 漏斗增加分区维度并扩充召回来源
ALTER TABLE rec_funnel_daily ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'none';

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'rec_funnel_daily' AND c.contype = 'c'
      AND (pg_get_constraintdef(c.oid) LIKE '%recall_source%' OR pg_get_constraintdef(c.oid) LIKE '%category%')
  LOOP
    EXECUTE format('ALTER TABLE public.rec_funnel_daily DROP CONSTRAINT %I', rec.conname);
  END LOOP;
  ALTER TABLE rec_funnel_daily
    ADD CONSTRAINT rec_funnel_daily_recall_source_check
    CHECK (recall_source IN ('city_hot', 'pref_slice', 'pref_category', 'social_2hop', 'explore_new', 'fallback', 'global', 'direct'));
  ALTER TABLE rec_funnel_daily
    ADD CONSTRAINT rec_funnel_daily_category_check
    CHECK (category IN ('video', 'study', 'share', 'city-guide', 'sports', 'meetup', 'none'));

  -- 主键纳入 category：小表（按日 × 维度聚合，行数有界），重建主键代价可忽略
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'rec_funnel_daily' AND c.contype = 'p'
      AND pg_get_constraintdef(c.oid) LIKE '%category%'
  ) THEN
    ALTER TABLE rec_funnel_daily DROP CONSTRAINT IF EXISTS rec_funnel_daily_pkey;
    ALTER TABLE rec_funnel_daily
      ADD CONSTRAINT rec_funnel_daily_pkey PRIMARY KEY (day, slice, category, recall_source, personalize_enabled);
  END IF;
END $$;

-- 4. 信号所在城市（只存内置城市 id；城市风向与大屏城市排行用）
ALTER TABLE signals ADD COLUMN IF NOT EXISTS city_id text;

CREATE INDEX IF NOT EXISTS idx_signals_city_active
  ON signals (city_id, slice, created_at DESC)
  WHERE status = 'active' AND city_id IS NOT NULL;

-- 城市风向「前 3h」对比窗口与大屏按日计数都按 created_at 范围扫
CREATE INDEX IF NOT EXISTS idx_signals_created_at
  ON signals (created_at);

-- 5. 大屏其他按日范围计数所需索引
CREATE INDEX IF NOT EXISTS idx_post_conversions_created_at
  ON post_conversions (created_at);

CREATE INDEX IF NOT EXISTS idx_invite_redemptions_redeemed_at
  ON invite_code_redemptions (redeemed_at);

CREATE INDEX IF NOT EXISTS idx_user_auth_identities_created_at
  ON user_auth_identities (created_at);

-- 热榜：近 24h 新同感 / 新评论按时间窗扫描
CREATE INDEX IF NOT EXISTS idx_post_marks_liked_created
  ON post_marks (created_at DESC)
  WHERE kind = 'liked';

CREATE INDEX IF NOT EXISTS idx_post_comments_created_at
  ON post_comments (created_at DESC);

-- 6. 后台数据大屏日聚合（长格式窄表）
CREATE TABLE IF NOT EXISTS admin_daily_metrics (
  day date NOT NULL,
  metric text NOT NULL CHECK (metric ~ '^[a-z][a-z0-9_]{1,47}$'),
  dim text NOT NULL DEFAULT '' CHECK (length(dim) <= 48),
  value bigint NOT NULL CHECK (value >= 0),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (day, metric, dim)
);

CREATE INDEX IF NOT EXISTS idx_admin_daily_metrics_metric_day
  ON admin_daily_metrics (metric, day DESC);
