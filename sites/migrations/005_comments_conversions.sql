-- 引力切片 M3.5-4c：站点评论与回复、转信号引用与计数（DATA.md §30）。只用站点 DDL 允许的子集：
-- CREATE TABLE app.<t>、ALTER TABLE app.<t> ADD COLUMN <c> <type>（可空、无默认值）、普通 CREATE INDEX、PRIMARY KEY / UNIQUE；
-- 列类型仅 boolean/integer/bigint/text/uuid/timestamptz/jsonb；不含触发器、函数、CHECK、默认值、外键、部分索引。
-- 红线：任何表都不存经纬度、原始 IP、访客密钥。
-- 前置：001–004 已执行。评论举报沿用 app.reports（target_type 新增取值 'comment'）；评论频控沿用 app.rate_events（bucket 'comment'）。

-- 评论与回复（两层）：parent_id 为 null 是一级评论；否则是所属一级评论的 id；
-- reply_to_id 为「回复某条回复」时被回复的那条的 id（直接回复一级评论时为 null）。
-- auto_hidden：不同举报人达到 3 个后单向置 true
CREATE TABLE app.post_comments (
  id uuid PRIMARY KEY,
  post_id uuid,
  author_id text,
  parent_id uuid,
  reply_to_id uuid,
  text text,
  auto_hidden boolean,
  created_at timestamptz
);

CREATE INDEX post_comments_post_created ON app.post_comments (post_id, created_at);
CREATE INDEX post_comments_parent_created ON app.post_comments (parent_id, created_at);
CREATE INDEX post_comments_author_created ON app.post_comments (author_id, created_at);

-- 转信号转换记录：每条引用原帖的信号至多一条（signal_id 主键保证并发不重复计数）；
-- 信号收起、到期、拉黑均不删记录，删帖时连带删除
CREATE TABLE app.post_conversions (
  signal_id uuid PRIMARY KEY,
  post_id uuid,
  visitor_id text,
  created_at timestamptz
);

CREATE INDEX post_conversions_post ON app.post_conversions (post_id);

-- 帖子缓存列（可空、无默认值）：comment_count 为该帖未删评论总数（用于列表跳过 0 评论帖的查库），
-- signal_count 为 post_conversions 行数缓存（权威值是 post_conversions）
ALTER TABLE app.posts ADD COLUMN comment_count integer;
ALTER TABLE app.posts ADD COLUMN signal_count integer;

-- 信号的原帖引用（可空、无默认值）：读取时按查看者对原帖的可见性折算，删帖、举报隐藏或拉黑后读成 null
ALTER TABLE app.signals ADD COLUMN source_post_id uuid;
