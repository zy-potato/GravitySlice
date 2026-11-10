-- 引力切片 M2-3 初始建表。只用站点 DDL 允许的子集：
-- CREATE TABLE app.<t>、普通 CREATE INDEX、PRIMARY KEY / UNIQUE；
-- 列类型仅 boolean/integer/bigint/text/uuid/timestamptz/jsonb；不含触发器、函数、CHECK、默认值、外键、部分索引。
-- 红线：任何表都不存经纬度、原始 IP、访客密钥明文。
-- 建表顺序：visitors → signals → signal_slots → rate_events → settings（互相不依赖，无外键，顺序仅为可读）。

CREATE TABLE app.visitors (
  id text PRIMARY KEY,
  key_hash text,
  name text,
  avatar_seed text,
  age_confirmed_at timestamptz,
  created_at timestamptz
);

-- lat_grid / lng_grid 是 200m 网格的整数格号（round(度 / 格宽)），不是经纬度
CREATE TABLE app.signals (
  id uuid PRIMARY KEY,
  visitor_id text,
  slice text,
  note text,
  place_label text,
  need integer,
  ttl_minutes integer,
  lat_grid integer,
  lng_grid integer,
  status text,
  created_at timestamptz,
  expires_at timestamptz,
  ended_at timestamptz
);

CREATE INDEX signals_slice_status_lat ON app.signals (slice, status, lat_grid);
CREATE INDEX signals_visitor_status ON app.signals (visitor_id, status);

-- 发信号占位表：两个 UNIQUE 保证每人每切片至多 1 条、总共至多 3 个占位（slot_no 1–3）
CREATE TABLE app.signal_slots (
  visitor_id text,
  slice text,
  slot_no integer,
  signal_id uuid,
  expires_at timestamptz,
  UNIQUE (visitor_id, slice),
  UNIQUE (visitor_id, slot_no)
);

-- 频控事件：key 为 'v:<访客 id>' / 'ip:<加盐哈希前 16 位>' / 'all'，cell 为加盐哈希前 16 位，均不可还原
CREATE TABLE app.rate_events (
  id uuid PRIMARY KEY,
  bucket text,
  key text,
  cell text,
  at timestamptz
);

CREATE INDEX rate_events_bucket_key_at ON app.rate_events (bucket, key, at);

-- ip_salt 等运行期配置（第一次用到时由函数写入，不随清理删除）
CREATE TABLE app.settings (
  key text PRIMARY KEY,
  value text
);
