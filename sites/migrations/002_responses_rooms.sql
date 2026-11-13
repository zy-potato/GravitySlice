-- 引力切片 M3-4：回应、同意占位、接头房间与消息（DATA.md §17.3）。只用站点 DDL 允许的子集：
-- CREATE TABLE app.<t>、ALTER TABLE … ADD COLUMN、普通 CREATE INDEX、PRIMARY KEY / UNIQUE；
-- 列类型仅 boolean/integer/bigint/text/uuid/timestamptz/jsonb；不含触发器、函数、CHECK、默认值、外键、部分索引。
-- 红线：任何表都不存经纬度、原始 IP、访客密钥。
-- 前置：001_init.sql 已执行。顺序：signals 加列 → responses → accept_slots → rooms → room_messages（无外键，顺序仅为可读）。

-- 列表用的缓存（附近查询、「我的信号」不逐条扫回应表）：可空，null 当 0；
-- 每次回应、同意、婉拒后由函数重数再写，权威值永远是 responses 与 accept_slots
ALTER TABLE app.signals ADD COLUMN response_count integer;
ALTER TABLE app.signals ADD COLUMN accepted_count integer;

-- 回应：每人每信号一条（UNIQUE 保证并发举手只成一条）；status 为 pending / accepted / declined。
-- raise_id：每一轮举手（新建、婉拒后再举手）换一个新值；同意、婉拒的带条件 update 都带上它
CREATE TABLE app.responses (
  id uuid PRIMARY KEY,
  signal_id uuid,
  visitor_id text,
  status text,
  raise_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  UNIQUE (signal_id, visitor_id)
);

CREATE INDEX responses_visitor_created ON app.responses (visitor_id, created_at);

-- 同意占位：slot_no 取 1..need，两个 UNIQUE 保证并发同意不超员、同一回应只占一个位。
-- raise_id 记下占位属于哪一轮举手；删占位一律按 (response_id, raise_id)，删不到之后合法同意的占位
CREATE TABLE app.accept_slots (
  signal_id uuid,
  slot_no integer,
  response_id uuid,
  raise_id uuid,
  UNIQUE (signal_id, slot_no),
  UNIQUE (response_id)
);

-- 接头房间：一条已同意的回应对应一间房（UNIQUE (response_id)）。
-- slice / place_label 是建房时从信号抄的不变值；last_* 是最后一条消息的冗余，发消息后更新
CREATE TABLE app.rooms (
  id uuid PRIMARY KEY,
  signal_id uuid,
  response_id uuid,
  initiator_id text,
  responder_id text,
  slice text,
  place_label text,
  created_at timestamptz,
  last_sender_id text,
  last_text text,
  last_at timestamptz,
  UNIQUE (response_id)
);

CREATE INDEX rooms_initiator ON app.rooms (initiator_id);
CREATE INDEX rooms_responder ON app.rooms (responder_id);
CREATE INDEX rooms_signal ON app.rooms (signal_id);

CREATE TABLE app.room_messages (
  id uuid PRIMARY KEY,
  room_id uuid,
  sender_id text,
  text text,
  created_at timestamptz
);

CREATE INDEX room_messages_room_created ON app.room_messages (room_id, created_at);
