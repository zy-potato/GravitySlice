-- V1.2-4b 广场轻量个性化推荐（阶段 1 · R1-R3）与 code-v1.2-4 M-3 独立配额迁移（全表零坐标、零性别年龄）
-- 设计说明（LEARNING §2）：
-- 1. dm_request_quota 独立于 direct_conversations 存在，防止「发送陌生人请求 -> 拉黑物理删会话 -> 解除拉黑」重置 24h 20 人配额；
-- 2. user_interest_profiles 仅存 6 切片衰减权重、#标签衰减权重（Top-30）与粗粒度常驻城市 ID（CITIES 白名单），
--    严禁存储精确坐标、lat_grid/lng_grid、geom、性别、年龄或手机号/邮箱；
-- 3. 局部索引（WHERE auto_hidden = false AND slice IS NOT NULL）与行为表时间索引服务 R1 画像聚合及 R2 四路召回，避免全表扫描。

-- ============================================================================
-- 1. code-v1.2-4 M-3：陌生人私信 24h 去重人数上限独立配额表（不随 block 删除）
-- ============================================================================

CREATE TABLE IF NOT EXISTS dm_request_quota (
  sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_sent_at timestamptz NOT NULL,
  PRIMARY KEY (sender_id, target_id),
  CHECK (sender_id <> target_id)
);

-- 覆盖发件人 24h 滚动窗口计数查询（按 sender_id + last_sent_at DESC 局部扫描最近一天记录）
CREATE INDEX IF NOT EXISTS idx_dm_request_quota_sender_time
  ON dm_request_quota (sender_id, last_sent_at DESC);

-- ============================================================================
-- 2. R1：隐私合规轻量用户兴趣画像表（零坐标、零性别年龄）
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_interest_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  slice_weights jsonb NOT NULL DEFAULT '{}'::jsonb,
  tag_weights jsonb NOT NULL DEFAULT '{}'::jsonb,
  home_city_id text,
  interaction_count integer NOT NULL DEFAULT 0 CHECK (interaction_count >= 0),
  computed_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

-- ============================================================================
-- 3. R1 / R2 画像聚合与四路召回辅助索引
-- ============================================================================

-- R2 偏好切片路召回（pref_slice）与新帖探索路（explore_new）：只索引未隐藏且带切片的帖子
CREATE INDEX IF NOT EXISTS idx_posts_slice_created
  ON posts (slice, created_at DESC, id DESC)
  WHERE auto_hidden = false AND slice IS NOT NULL;

-- R1 负反馈时间窗口聚合与帖子流 NOT EXISTS 过滤加速
CREATE INDEX IF NOT EXISTS idx_post_feedback_user_created
  ON post_feedback (user_id, created_at DESC);

-- R1 30 天内浏览行为提取
CREATE INDEX IF NOT EXISTS idx_post_views_viewer_time
  ON post_views (viewer_id, viewed_at DESC);

-- R1 30 天内转信号行为提取
CREATE INDEX IF NOT EXISTS idx_post_conversions_visitor_time
  ON post_conversions (visitor_id, created_at DESC);
