-- V1.2-2 信号、回应、接头房间（S1 多人共享房 / S2 撤回与退出 / S3 续时）、举报、拉黑与搭子（docs/data/v1.2-2-signals.md）

CREATE TABLE IF NOT EXISTS signals (
  id uuid PRIMARY KEY,
  visitor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slice text NOT NULL CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming')),
  -- 入库前已在应用层吸附到 ~200m 网格，DB 与视图层绝不存精确 GPS 坐标
  lat_grid double precision NOT NULL,
  lng_grid double precision NOT NULL,
  -- WGS-84 geography(Point, 4326)：ST_DWithin 可直接按米计算球面距离，无需手动投影换算
  geom geography(Point, 4326) NOT NULL,
  place_label text NOT NULL,
  note text NOT NULL DEFAULT '',
  need smallint NOT NULL CHECK (need BETWEEN 1 AND 9),
  ttl_minutes smallint NOT NULL CHECK (ttl_minutes IN (15, 30, 60, 120)),
  status text NOT NULL CHECK (status IN ('active', 'collapsed', 'expired', 'removed')),
  is_demo boolean NOT NULL DEFAULT false,
  source_post_id uuid,
  -- S3 续时：每条信号至多续时 1 次，数据库层面卡死上限
  extended_count smallint NOT NULL DEFAULT 0 CHECK (extended_count BETWEEN 0 AND 1),
  extended_at timestamptz,
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  created_at timestamptz NOT NULL
);

-- 仅活跃信号进部分 GiST 空间索引，确保 ST_DWithin 查询高速命中
CREATE INDEX IF NOT EXISTS idx_signals_geom_gist
  ON signals USING GIST (geom)
  WHERE status = 'active';

-- 部分唯一索引：一人一切片至多 1 条活跃信号（替代无事务占位表）
CREATE UNIQUE INDEX IF NOT EXISTS idx_signals_active_user_slice
  ON signals (visitor_id, slice)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_signals_active_slice_expires
  ON signals (slice, expires_at)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_signals_visitor_created
  ON signals (visitor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS signal_responses (
  id uuid PRIMARY KEY,
  signal_id uuid NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
  responder_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn', 'left')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (signal_id, responder_id)
);

CREATE INDEX IF NOT EXISTS idx_signal_responses_sig_status
  ON signal_responses (signal_id, status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_signal_responses_responder
  ON signal_responses (responder_id, created_at DESC);

CREATE TABLE IF NOT EXISTS meet_rooms (
  id uuid PRIMARY KEY,
  signal_id uuid NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
  initiator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  responder_id uuid REFERENCES users(id) ON DELETE CASCADE,
  is_group boolean NOT NULL DEFAULT false,
  slice text NOT NULL CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming')),
  place_label text NOT NULL,
  last_sender_id uuid REFERENCES users(id) ON DELETE SET NULL,
  last_text text,
  last_at timestamptz,
  created_at timestamptz NOT NULL,
  CHECK ((is_group = true AND responder_id IS NULL) OR (is_group = false AND responder_id IS NOT NULL))
);

-- S1：多人局（need > 1）每条信号唯一一间共享房（数据库层防并发重复建房）
CREATE UNIQUE INDEX IF NOT EXISTS idx_meet_rooms_group_signal
  ON meet_rooms (signal_id)
  WHERE is_group = true;

-- 1v1 局（need = 1）每个 (信号, 回应者) 唯一一间独立房
CREATE UNIQUE INDEX IF NOT EXISTS idx_meet_rooms_pair_signal_responder
  ON meet_rooms (signal_id, responder_id)
  WHERE is_group = false;

CREATE TABLE IF NOT EXISTS meet_room_members (
  room_id uuid NOT NULL REFERENCES meet_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('initiator', 'responder')),
  status text NOT NULL CHECK (status IN ('active', 'left', 'removed_by_block')),
  spoke boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL,
  left_at timestamptz,
  PRIMARY KEY (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_meet_room_members_user_active
  ON meet_room_members (user_id, status);

CREATE TABLE IF NOT EXISTS meet_messages (
  id uuid PRIMARY KEY,
  -- 单调递增序列号：解决同一毫秒并发发送消息时 created_at 相等导致的排序抖动
  seq bigserial NOT NULL,
  room_id uuid NOT NULL REFERENCES meet_rooms(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_meet_messages_room_created
  ON meet_messages (room_id, created_at ASC, seq ASC);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_blocks_blocked
  ON blocks (blocked_id);

CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY,
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('signal', 'visitor', 'post', 'comment', 'dm_message')),
  target_id uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL,
  UNIQUE (reporter_id, target_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_reports_target
  ON reports (target_type, target_id);

CREATE TABLE IF NOT EXISTS buddy_wishes (
  wisher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id uuid REFERENCES meet_rooms(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (wisher_id, target_id),
  CHECK (wisher_id <> target_id)
);

-- 无向搭子关系表：强制 a_id < b_id 规范化存储，防止互换顺序重复插行，同时为事务加锁提供全序
CREATE TABLE IF NOT EXISTS buddies (
  a_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id uuid REFERENCES meet_rooms(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (a_id, b_id),
  CHECK (a_id < b_id)
);

CREATE INDEX IF NOT EXISTS idx_buddies_b
  ON buddies (b_id);
