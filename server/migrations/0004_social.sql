-- V1.2-4 社交图谱、互动通知、私信梯度、2-gram GIN 中文搜索、足迹成就与 P5/P6 迁移（全表零坐标、零明文凭证）
-- 设计说明（LEARNING §2）：
-- 1. 中文检索选型：本机 postgis:16-3.5 镜像仅含 pg_trgm（默认 3-gram 无法命中 1–2 字中文词）且无 pg_bigm 预编译包，
--    因此采用 PG 16 原生「IMMUTABLE 纯 SQL 函数 + STORED 生成列 + 部分 GIN 倒排索引」提取 2-gram 与 1-gram：
--    长度 >= 2 的检索词只用 2-gram 查 GIN（避免高频单字倒排链膨胀），单字词走 1-gram，再用 strpos 做精确 AND 复核；
--    零额外搜索引擎（ES/Meilisearch）内存开销，强事务一致。
-- 2. 全库统一全局锁序防死锁（40P01）：
--    users(id ASC) -> signals(id ASC) -> signal_responses -> meet_rooms -> meet_room_members
--    -> buddy_wishes -> buddies -> follows -> direct_conversations(id ASC) -> posts(id ASC) -> post_comments(id ASC) -> notifications
-- 3. 防刷与隐私防线：
--    - notification_dedupe 独立记录终生一次触发键，防止通知被裁剪或清空后取消再点刷屏；
--    - conversion/achievement 绝不写 notification_actors，杜绝经拉黑反推转换人；
--    - direct_messages.seq 保证同毫秒消息绝对有序，防止游标翻页漏行或删前读后边界错乱。

-- ============================================================================
-- 1. PG 16 原生中文检索规整与 2-gram + 1-gram 提取函数（IMMUTABLE STRICT PARALLEL SAFE）
-- ============================================================================

CREATE OR REPLACE FUNCTION gs_normalize_search_text(raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT btrim(
    regexp_replace(
      lower(
        regexp_replace(
          raw,
          E'[\\u034F\\u17B4\\u17B5\\u00AD\\u061C\\u115F\\u1160\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\u2800\\u3164\\uFEFF\\uFFA0\\uFE00-\\uFE0F]+',
          '',
          'g'
        )
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

-- 生成索引端 token 数组（2-gram + 非空 1-gram）：
-- 生成列存储时一次计算，查询端对 >=2 字词只提取 2-gram 走 @> GIN 倒排粗筛，避免单字词拖慢倒排链。
CREATE OR REPLACE FUNCTION gs_extract_bigrams(raw text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  WITH norm AS (
    SELECT gs_normalize_search_text(raw) AS s
  ),
  meta AS (
    SELECT s, char_length(s) AS n FROM norm
  ),
  tokens AS (
    SELECT substr(s, i, 2) AS tok
    FROM meta, generate_series(1, GREATEST(n - 1, 0)) AS i
    WHERE n >= 2
      AND substr(s, i, 1) <> ' '
      AND substr(s, i + 1, 1) <> ' '
    UNION
    SELECT substr(s, i, 1) AS tok
    FROM meta, generate_series(1, n) AS i
    WHERE n >= 1
      AND substr(s, i, 1) <> ' '
  )
  SELECT COALESCE(array_agg(DISTINCT tok), ARRAY[]::text[]) FROM tokens;
$$;

-- users 搜索生成列与部分 GIN 索引（仅收录活跃非演示用户，忽略已进入冷静期/演示外部过滤集）
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS name_search_norm text
    GENERATED ALWAYS AS (gs_normalize_search_text(name)) STORED,
  ADD COLUMN IF NOT EXISTS name_search_bigrams text[]
    GENERATED ALWAYS AS (gs_extract_bigrams(name)) STORED;

CREATE INDEX IF NOT EXISTS idx_users_name_bigrams_gin
  ON users USING gin (name_search_bigrams)
  WHERE status IN ('guest', 'active');

-- posts 搜索生成列与部分 GIN 索引（仅收录未自动隐藏的帖子，标题与正文分别留 norm 列用于精确相关性打分）
ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS search_title_norm text
    GENERATED ALWAYS AS (gs_normalize_search_text(COALESCE(title, ''))) STORED,
  ADD COLUMN IF NOT EXISTS search_body_norm text
    GENERATED ALWAYS AS (gs_normalize_search_text(COALESCE(title, '') || E'\n' || text)) STORED,
  ADD COLUMN IF NOT EXISTS search_bigrams text[]
    GENERATED ALWAYS AS (gs_extract_bigrams(COALESCE(title, '') || E'\n' || text)) STORED;

CREATE INDEX IF NOT EXISTS idx_posts_search_bigrams_gin
  ON posts USING gin (search_bigrams)
  WHERE auto_hidden = false;

-- ============================================================================
-- 2. 关注图谱（DATA §33）
-- ============================================================================

CREATE TABLE IF NOT EXISTS follows (
  follower_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);

-- 分别支持「我的关注」与「我的粉丝」键集游标分页 (created_at DESC, peer_id ASC)
CREATE INDEX IF NOT EXISTS idx_follows_follower_created
  ON follows (follower_id, created_at DESC, followee_id ASC);

CREATE INDEX IF NOT EXISTS idx_follows_followee_created
  ON follows (followee_id, created_at DESC, follower_id ASC);

-- ============================================================================
-- 3. 互动通知、独立终生去重表与免打扰设置（DATA §34 + code-v1.1-2 L-1/L-3/L-4/L-8）
-- ============================================================================

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY,
  recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('follow', 'like', 'favorite', 'comment', 'reply', 'mention', 'conversion', 'achievement')),
  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,
  comment_id uuid REFERENCES post_comments(id) ON DELETE CASCADE,
  reply_target_id uuid REFERENCES post_comments(id) ON DELETE SET NULL,
  signal_id uuid REFERENCES signals(id) ON DELETE CASCADE,
  achievement text,
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

-- 列表键集分页与按收件人裁剪主索引
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_updated
  ON notifications (recipient_id, updated_at DESC, id ASC);

-- 同感/收藏未读聚合部分唯一索引：保证同一收件人同一帖同一种动作至多一条未读聚合通知，并发点赞直接冲突合并
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unread_agg
  ON notifications (recipient_id, kind, post_id)
  WHERE kind IN ('like', 'favorite') AND read = false AND post_id IS NOT NULL;

-- 成就通知幂等唯一索引：防止并发碰面/成搭子重复发送同一成就通知
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_achievement_uniq
  ON notifications (recipient_id, achievement)
  WHERE kind = 'achievement' AND achievement IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_post
  ON notifications (post_id)
  WHERE post_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_comment
  ON notifications (comment_id)
  WHERE comment_id IS NOT NULL;

-- 发起人明细表：conversion 与 achievement 严禁写入此表（防经拉黑推断转换人，code-v1.1-2 L-3）
CREATE TABLE IF NOT EXISTS notification_actors (
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  acted_at timestamptz NOT NULL,
  PRIMARY KEY (notification_id, actor_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_actors_order
  ON notification_actors (notification_id, acted_at DESC, actor_id ASC);

CREATE INDEX IF NOT EXISTS idx_notification_actors_actor
  ON notification_actors (actor_id);

-- 独立「终生一次」去重表（code-v1.1-2 L-1）：即使历史通知因 90 天 / 500 条裁剪被删除，取消再点仍不二次提醒
CREATE TABLE IF NOT EXISTS notification_dedupe (
  recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('follow', 'like', 'favorite')),
  -- follow 时填 recipient_id；like / favorite 时填 post_id
  target_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (recipient_id, kind, target_id, actor_id)
);

CREATE TABLE IF NOT EXISTS user_notification_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mute_comments boolean NOT NULL DEFAULT false,
  mute_reactions boolean NOT NULL DEFAULT false,
  mute_follows boolean NOT NULL DEFAULT false,
  mute_conversions boolean NOT NULL DEFAULT false,
  mute_system boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL
);

-- ============================================================================
-- 4. 私信与消息请求梯度（DATA §35 + code-v1.1-3 L-4）
-- ============================================================================

CREATE TABLE IF NOT EXISTS direct_conversations (
  id uuid PRIMARY KEY,
  a_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('request', 'normal')),
  request_initiator_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ignored_by_recipient_at timestamptz,
  deleted_before_a timestamptz,
  deleted_seq_a bigint NOT NULL DEFAULT 0,
  deleted_before_b timestamptz,
  deleted_seq_b bigint NOT NULL DEFAULT 0,
  read_at_a timestamptz,
  read_seq_a bigint NOT NULL DEFAULT 0,
  read_at_b timestamptz,
  read_seq_b bigint NOT NULL DEFAULT 0,
  last_message_id uuid,
  last_sender_id uuid,
  last_text text,
  last_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK (a_id < b_id),
  UNIQUE (a_id, b_id),
  CHECK ((status = 'request' AND request_initiator_id IS NOT NULL) OR status = 'normal')
);

CREATE INDEX IF NOT EXISTS idx_dm_conv_a_updated
  ON direct_conversations (a_id, updated_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_dm_conv_b_updated
  ON direct_conversations (b_id, updated_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS direct_messages (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text text NOT NULL,
  is_request boolean NOT NULL DEFAULT false,
  -- 严格递增序号：解决同一毫秒内连续发信与删除/已读时间戳对比的边界模糊（code-v1.1-3 L-4）
  seq bigserial NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_order
  ON direct_messages (conversation_id, created_at DESC, seq DESC, id ASC);

CREATE TABLE IF NOT EXISTS user_dm_policies (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  policy text NOT NULL CHECK (policy IN ('everyone', 'following', 'none')) DEFAULT 'everyone',
  updated_at timestamptz NOT NULL
);

-- ============================================================================
-- 5. 创作者组局足迹与轻量成就（DATA §38，零地点名、零坐标）
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_meetups (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES meet_rooms(id) ON DELETE CASCADE,
  signal_id uuid NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
  slice text NOT NULL CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming')),
  a_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_post_id uuid REFERENCES posts(id) ON DELETE SET NULL,
  met_at timestamptz NOT NULL,
  CHECK (a_id < b_id),
  UNIQUE (room_id, a_id, b_id)
);

CREATE INDEX IF NOT EXISTS idx_user_meetups_a
  ON user_meetups (a_id, met_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_user_meetups_b
  ON user_meetups (b_id, met_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS user_achievements (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key IN ('first-meet', 'first-buddy', 'new-slice', 'month-3', 'month-5', 'post-meet')),
  unlocked_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- ============================================================================
-- 6. P5（评论点赞 / 作者赞过 / @互关或搭子）与 P6（广场轻量 #自由话题标签）
-- ============================================================================

ALTER TABLE post_comments
  ADD COLUMN IF NOT EXISTS like_count integer NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  ADD COLUMN IF NOT EXISTS author_liked boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS post_comment_likes (
  comment_id uuid NOT NULL REFERENCES post_comments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

CREATE TABLE IF NOT EXISTS comment_mentions (
  comment_id uuid NOT NULL REFERENCES post_comments(id) ON DELETE CASCADE,
  mentioned_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (comment_id, mentioned_user_id)
);

CREATE INDEX IF NOT EXISTS idx_comment_mentions_user
  ON comment_mentions (mentioned_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS post_tags (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag text NOT NULL,
  position smallint NOT NULL CHECK (position >= 0 AND position < 5),
  PRIMARY KEY (post_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_post_tags_lower
  ON post_tags (lower(tag), post_id);
