-- V1.2-3 广场内容、RustFS 图片元信息、两层评论、负反馈、隐私开关与线下局返流表（零坐标列）
-- 设计说明（LEARNING §2）：
-- 1. 帖子表严禁包含任何 lat/lng/geom 字段，地点只保留 city_id / place_id 或公开地点名称 searched_place_*；
-- 2. 使用 (created_at DESC, id DESC) 与 (like_count DESC, created_at DESC, id DESC) 部分复合索引支持键集游标分页，
--    避免深分页 OFFSET 全表扫描及新帖插入导致的页间重复/漂移；
-- 3. post_images 状态机 presigned -> ready -> attached 防止孤儿对象与越权认领。

CREATE TABLE IF NOT EXISTS posts (
  id uuid PRIMARY KEY,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text,
  text text NOT NULL DEFAULT '',
  aspect text NOT NULL CHECK (aspect IN ('3:4', '1:1', '4:3')),
  slice text CHECK (slice IS NULL OR slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming')),
  city_id text,
  place_id text,
  searched_place_name text,
  searched_place_city text,
  place_label text,
  like_count integer NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  comment_count integer NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  signal_count integer NOT NULL DEFAULT 0 CHECK (signal_count >= 0),
  meet_count integer NOT NULL DEFAULT 0 CHECK (meet_count >= 0),
  view_count integer NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  edit_count smallint NOT NULL DEFAULT 0 CHECK (edit_count BETWEEN 0 AND 5),
  edited_at timestamptz,
  -- 达到 POST_AUTO_HIDE_REPORTS(3) 时置 true，对作者以外所有人隐藏；部分索引仅收录未隐藏帖子缩小热集
  auto_hidden boolean NOT NULL DEFAULT false,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL
);

-- 最新流键集游标部分索引：按 (created_at DESC, id DESC) 严格全序扫描，规避 OFFSET 深翻退化
CREATE INDEX IF NOT EXISTS idx_posts_latest
  ON posts (created_at DESC, id DESC)
  WHERE auto_hidden = false;

-- 最热流键集游标部分索引：与「最新」互补，支持同热度按时间与 id 稳定破平
CREATE INDEX IF NOT EXISTS idx_posts_hot
  ON posts (like_count DESC, created_at DESC, id DESC)
  WHERE auto_hidden = false;

-- 同城最新键集索引：同城筛选直接走 city_id 前缀窄扫
CREATE INDEX IF NOT EXISTS idx_posts_city_latest
  ON posts (city_id, created_at DESC, id DESC)
  WHERE auto_hidden = false;

-- 个人主页/作者帖子索引
CREATE INDEX IF NOT EXISTS idx_posts_author_created
  ON posts (author_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS post_images (
  id uuid PRIMARY KEY,
  uploader_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,
  position smallint,
  -- presigned: 已签发直传 URL | ready: 已过 sharp 重解码去 EXIF/GPS 并生成缩略图 | attached: 已绑定帖子对外可读
  status text NOT NULL CHECK (status IN ('presigned', 'ready', 'attached')),
  mime_type text NOT NULL,
  staging_key text NOT NULL,
  object_key text,
  thumb_key text,
  width integer NOT NULL DEFAULT 0,
  height integer NOT NULL DEFAULT 0,
  byte_size integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  confirmed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_post_images_post_pos
  ON post_images (post_id, position ASC)
  WHERE post_id IS NOT NULL;

-- 孤儿媒体部分索引：仅扫描未挂帖子的临时记录（超过 1h 由后续上传/建帖惰性回收 S3 对象与行）
CREATE INDEX IF NOT EXISTS idx_post_images_orphan
  ON post_images (created_at ASC)
  WHERE status IN ('presigned', 'ready');

CREATE TABLE IF NOT EXISTS post_marks (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('liked', 'favorited')),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (post_id, user_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_post_marks_user_kind
  ON post_marks (user_id, kind, created_at DESC);

CREATE TABLE IF NOT EXISTS post_comments (
  id uuid PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- parent_id 为 NULL 表示一级评论；二级回复的级联删除由 ON DELETE CASCADE 在数据库层原子完成
  parent_id uuid REFERENCES post_comments(id) ON DELETE CASCADE,
  -- 被回复的目标评论若被删除，仅置 NULL（回复仍保留在一级评论下）
  reply_to_id uuid REFERENCES post_comments(id) ON DELETE SET NULL,
  text text NOT NULL,
  auto_hidden boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL
);

-- 一级评论键集分页索引：(created_at DESC, id ASC) 与前端契约对齐
CREATE INDEX IF NOT EXISTS idx_post_comments_top
  ON post_comments (post_id, created_at DESC, id ASC)
  WHERE parent_id IS NULL;

-- 组内回复升序索引：展开最早 3 条与 listReplies 分页共用
CREATE INDEX IF NOT EXISTS idx_post_comments_parent
  ON post_comments (parent_id, created_at ASC, id ASC)
  WHERE parent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_post_comments_author
  ON post_comments (author_id, created_at DESC);

-- 转成信号计数表：signal_id 主键天然防同一信号重复计数
CREATE TABLE IF NOT EXISTS post_conversions (
  signal_id uuid PRIMARY KEY REFERENCES signals(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  visitor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_post_conversions_post
  ON post_conversions (post_id);

-- 帖子促成线下碰面计数表（P3 / meetCount）：room_id 主键保证同一接头房间只计 1 次
CREATE TABLE IF NOT EXISTS post_meetups (
  room_id uuid PRIMARY KEY REFERENCES meet_rooms(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  met_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_post_meetups_post
  ON post_meetups (post_id);

-- 24 小时浏览去重表：只记录 (viewer_id, post_id) 最新浏览时刻，绝不对外返回查看者列表
CREATE TABLE IF NOT EXISTS post_views (
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL,
  PRIMARY KEY (viewer_id, post_id)
);

-- P2 负反馈表（不感兴趣 / 减少此类内容）
CREATE TABLE IF NOT EXISTS post_feedback (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('not_interested', 'less_like_this')),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

-- 用户隐私与算法推荐总开关（P2 personalize_enabled 默认开启，关闭后发现流回退全局衰减热度）
CREATE TABLE IF NOT EXISTS user_privacy_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hide_follow_lists boolean NOT NULL DEFAULT false,
  hide_from_nickname_search boolean NOT NULL DEFAULT false,
  personalize_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL
);
