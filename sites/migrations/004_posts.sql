-- 引力切片 M3.5-4b：广场帖子、图片（分块存库）、同感与收藏（DATA.md §29）。只用站点 DDL 允许的子集：
-- CREATE TABLE app.<t>、普通 CREATE INDEX、PRIMARY KEY / UNIQUE；
-- 列类型仅 boolean/integer/bigint/text/uuid/timestamptz/jsonb；不含触发器、函数、CHECK、默认值、外键、部分索引。
-- 红线：任何表都不存经纬度、原始 IP、访客密钥；帖子地点只有内置城市与地点的 id、高德搜到的地点名与城市名。
-- 前置：001–003 已执行。帖子举报沿用 app.reports（target_type 新增取值 'post'，不改表）；每日发帖额度沿用 app.rate_events（bucket 'post'）。
-- 顺序：posts → post_images → post_image_chunks → post_marks（无外键，顺序仅为可读）。

-- 帖子。images 是 [{ ref, width, height }]，ref 只有 '/api/post-images/<uuid>' 与内置演示图路径两种；
-- 宽高是服务端从图片文件头读出的值。
-- place_name / place_city 是高德搜到的地点（只存名字与城市）；city_id 是内置城市 id（按城市名匹配，匹配不上为 null）。
-- like_count：同感人数的缓存，列表与「最热」排序用；每次同感变化后由函数重数再写，权威值永远是 post_marks。
-- auto_hidden：不同举报人达到 3 个后置 true，只会从 false/null 变 true（单向，无事务下不会丢）
CREATE TABLE app.posts (
  id uuid PRIMARY KEY,
  author_id text,
  title text,
  text text,
  images jsonb,
  slice text,
  city_id text,
  place_id text,
  place_name text,
  place_city text,
  aspect text,
  like_count integer,
  auto_hidden boolean,
  created_at timestamptz
);

CREATE INDEX posts_created ON app.posts (created_at);
CREATE INDEX posts_like_created ON app.posts (like_count, created_at);
CREATE INDEX posts_city_created ON app.posts (city_id, created_at);
CREATE INDEX posts_slice_created ON app.posts (slice, created_at);
CREATE INDEX posts_author_created ON app.posts (author_id, created_at);

-- 图片元数据。status：pending（分块写入中）→ ready（写完，等发帖认领）→ claimed（发帖认领中）→ attached（帖子已建）；
-- 删帖时先置 deleting 再删；probe 是 dev 探针写的行（uploader_id 以 'probe-' 开头）。
-- bytes 是原始字节数，全站图片总量按它累加；chunk_bytes 是写入时每块的原始字节数（常量以后改了也能读旧图）
CREATE TABLE app.post_images (
  id uuid PRIMARY KEY,
  uploader_id text,
  content_type text,
  width integer,
  height integer,
  bytes integer,
  chunk_bytes integer,
  chunk_count integer,
  status text,
  post_id uuid,
  created_at timestamptz,
  claimed_at timestamptz
);

CREATE INDEX post_images_status_created ON app.post_images (status, created_at);
CREATE INDEX post_images_post ON app.post_images (post_id);
CREATE INDEX post_images_uploader ON app.post_images (uploader_id, created_at);

-- 图片分块：data 是一块原始字节的 base64；seq 从 0 起
CREATE TABLE app.post_image_chunks (
  image_id uuid,
  seq integer,
  data text,
  UNIQUE (image_id, seq)
);

-- 同感与收藏：kind 为 liked / favorited，每人每帖每类一条（UNIQUE 保证并发重复点只成一条）。
-- 只有查看者本人的行会进视图（liked、favorited）；任何视图都不返回谁点过、谁收藏过
CREATE TABLE app.post_marks (
  post_id uuid,
  visitor_id text,
  kind text,
  created_at timestamptz,
  UNIQUE (post_id, visitor_id, kind)
);

CREATE INDEX post_marks_visitor_created ON app.post_marks (visitor_id, created_at);
CREATE INDEX post_marks_post_kind ON app.post_marks (post_id, kind);
