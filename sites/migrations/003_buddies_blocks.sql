-- 引力切片 M3-5：拉黑、举报、「下次还约」意愿与搭子（DATA.md §18.4）。只用站点 DDL 允许的子集：
-- CREATE TABLE app.<t>、ALTER TABLE … ADD COLUMN、普通 CREATE INDEX、PRIMARY KEY / UNIQUE；
-- 列类型仅 boolean/integer/bigint/text/uuid/timestamptz/jsonb；不含触发器、函数、CHECK、默认值、外键、部分索引。
-- 红线：任何表都不存经纬度、原始 IP、访客密钥。
-- 前置：001_init.sql、002_responses_rooms.sql 已执行。顺序：rooms 加列 → blocks → reports → buddy_wishes → buddies（无外键，顺序仅为可读）。

-- 碰过面（met = 两列都为 true）：发消息成功后把发送方那一列置 true。
-- 可空、无默认值：迁移前的旧房间两列为 null，GET /api/rooms/:id 读到消息后以消息为准并补上
ALTER TABLE app.rooms ADD COLUMN initiator_spoke boolean;
ALTER TABLE app.rooms ADD COLUMN responder_spoke boolean;

-- 拉黑：单向记录，过滤时双向生效。按 blocker_id 与 blocked_id 各查一次得到「与我有拉黑关系的人」
CREATE TABLE app.blocks (
  blocker_id text,
  blocked_id text,
  created_at timestamptz,
  UNIQUE (blocker_id, blocked_id)
);

CREATE INDEX blocks_blocked ON app.blocks (blocked_id);

-- 举报：每人对同一目标一条（UNIQUE 保证并发重复举报只成一条）；target_type 为 signal / visitor
CREATE TABLE app.reports (
  id uuid PRIMARY KEY,
  reporter_id text,
  target_type text,
  target_id text,
  reason text,
  created_at timestamptz,
  UNIQUE (reporter_id, target_type, target_id)
);

CREATE INDEX reports_target ON app.reports (target_type, target_id);

-- 「下次还约」意愿：按「谁 → 对谁」一条，与房间多少无关；room_id 只记来源，不出现在任何视图里
CREATE TABLE app.buddy_wishes (
  wisher_id text,
  target_id text,
  room_id uuid,
  created_at timestamptz,
  UNIQUE (wisher_id, target_id)
);

-- 搭子：无序的一对人一条，写入前按字符串排序（a_id < b_id），UNIQUE 保证双方并发互点只成一条
CREATE TABLE app.buddies (
  a_id text,
  b_id text,
  room_id uuid,
  created_at timestamptz,
  UNIQUE (a_id, b_id)
);

CREATE INDEX buddies_b ON app.buddies (b_id);
