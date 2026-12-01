-- V1.2-6 异步视频安全转码、私域聊天媒体与「切片精灵」贴纸包（零坐标列）
-- 设计说明（LEARNING §2）：
-- 1. media_videos 统一承载广场帖子（purpose='post'）与聊天（purpose='chat'）短视频，
--    状态机 presigned -> queued -> processing -> ready | failed -> attached；
--    idx_media_videos_post 部分唯一索引在数据库层保证一篇帖子最多挂一条视频。
-- 2. chat_images 与公域 post_images 物理分表隔离，强制绑定 conversation_id 或 room_id，
--    读回路由必须校验会话/房间成员资格与双向未拉黑，绝不通过免鉴权路径泄露私域图片。
-- 3. direct_messages 与 meet_messages 扩展 msg_type / media_id / media_meta / sticker_id，
--    默认 msg_type='text' 保持存量消息零迁移成本；reports 扩展 target_type 支持 'meet_message'。

CREATE TABLE IF NOT EXISTS media_videos (
  id uuid PRIMARY KEY,
  uploader_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('post', 'chat')),
  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES direct_conversations(id) ON DELETE CASCADE,
  room_id uuid REFERENCES meet_rooms(id) ON DELETE CASCADE,
  -- presigned: 等待直传 | queued: 已入 Redis Stream | processing: Worker 转码中 | ready: 清洗完成待认领 | failed: 失败 | attached: 已绑定对外可读
  status text NOT NULL CHECK (status IN ('presigned', 'queued', 'processing', 'ready', 'failed', 'attached')),
  mime_type text NOT NULL,
  staging_key text NOT NULL,
  object_key text,
  poster_key text,
  width integer NOT NULL DEFAULT 0,
  height integer NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  poster_ms integer NOT NULL DEFAULT 0,
  focal_x real NOT NULL DEFAULT 0.5 CHECK (focal_x >= 0 AND focal_x <= 1),
  focal_y real NOT NULL DEFAULT 0.5 CHECK (focal_y >= 0 AND focal_y <= 1),
  byte_size integer NOT NULL DEFAULT 0,
  error_code text,
  error_reason text,
  created_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  ready_at timestamptz
);

-- 一篇帖子至多挂载一条视频（部分唯一索引，未挂帖时不占位）
CREATE UNIQUE INDEX IF NOT EXISTS idx_media_videos_post
  ON media_videos (post_id)
  WHERE post_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_media_videos_conv
  ON media_videos (conversation_id)
  WHERE conversation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_media_videos_room
  ON media_videos (room_id)
  WHERE room_id IS NOT NULL;

-- 孤儿视频部分索引：惰性回收超过 2h 未绑定的临时上传或失败记录
CREATE INDEX IF NOT EXISTS idx_media_videos_orphan
  ON media_videos (created_at ASC)
  WHERE status IN ('presigned', 'queued', 'processing', 'ready', 'failed');

CREATE TABLE IF NOT EXISTS chat_images (
  id uuid PRIMARY KEY,
  uploader_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES direct_conversations(id) ON DELETE CASCADE,
  room_id uuid REFERENCES meet_rooms(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_chat_images_conv
  ON chat_images (conversation_id)
  WHERE conversation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_images_room
  ON chat_images (room_id)
  WHERE room_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_images_orphan
  ON chat_images (created_at ASC)
  WHERE status IN ('presigned', 'ready');

ALTER TABLE direct_messages
  ADD COLUMN IF NOT EXISTS msg_type text NOT NULL DEFAULT 'text' CHECK (msg_type IN ('text', 'image', 'video', 'sticker')),
  ADD COLUMN IF NOT EXISTS media_id uuid,
  ADD COLUMN IF NOT EXISTS media_meta jsonb,
  ADD COLUMN IF NOT EXISTS sticker_id text;

ALTER TABLE meet_messages
  ADD COLUMN IF NOT EXISTS msg_type text NOT NULL DEFAULT 'text' CHECK (msg_type IN ('text', 'image', 'video', 'sticker')),
  ADD COLUMN IF NOT EXISTS media_id uuid,
  ADD COLUMN IF NOT EXISTS media_meta jsonb,
  ADD COLUMN IF NOT EXISTS sticker_id text;

ALTER TABLE reports
  DROP CONSTRAINT IF EXISTS reports_target_type_check;

ALTER TABLE reports
  ADD CONSTRAINT reports_target_type_check
  CHECK (target_type IN ('signal', 'visitor', 'post', 'comment', 'dm_message', 'meet_message'));
