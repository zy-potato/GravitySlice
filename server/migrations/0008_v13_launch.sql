-- V1.3-1 香港种子内测上线：内测邀请码原子配额、零扇出公告横幅、系统回执通知扩展（docs/data/v1.3-1-launch.md）
--
-- 设计说明（LEARNING §2）：
-- 1. invite_codes 采用单条条件更新 `UPDATE invite_codes SET used_count = used_count + 1 WHERE code = $1 AND disabled = false
--    AND (expires_at IS NULL OR expires_at > $2) AND used_count < max_uses` 并在数据库层加 `CHECK (used_count <= max_uses)` 兜底：
--    PostgreSQL 行锁保证并发注册同一多人码时绝对不会超发，事务回滚自动释放已扣名额；invite_code_redemptions 记录核销用户用于追溯。
-- 2. admin_announcements 走「读时查询单条生效公告 + 前端本机已读缓存」的零扇出模式，避免全库用户写放大；
--    部分索引 idx_admin_announcements_active 仅覆盖 active = true 的记录，将公开读热集压到极小范围。
-- 3. notifications.kind 扩展支持 'system'（举报回执与违规资料重置通知），新增可空列 system_title/system_body；
--    与 achievement 一致严禁向 notification_actors 写入发起人，杜绝通过拉黑探测后台处置人或被举报人状态。

-- 1. 内测邀请码与核销留痕
CREATE TABLE IF NOT EXISTS invite_codes (
  code text PRIMARY KEY,
  label text NOT NULL DEFAULT '',
  max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses >= 1 AND max_uses <= 10000),
  used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  expires_at timestamptz,
  disabled boolean NOT NULL DEFAULT false,
  created_by text NOT NULL DEFAULT 'admin',
  created_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invite_codes_created
  ON invite_codes (created_at DESC, code ASC);

CREATE TABLE IF NOT EXISTS invite_code_redemptions (
  code text NOT NULL REFERENCES invite_codes(code) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redeemed_at timestamptz NOT NULL,
  PRIMARY KEY (code, user_id)
);

CREATE INDEX IF NOT EXISTS idx_invite_redemptions_user
  ON invite_code_redemptions (user_id);

-- 2. 零扇出公告横幅
CREATE TABLE IF NOT EXISTS admin_announcements (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  body text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL DEFAULT 'admin',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

-- 公开接口仅查询当前生效公告，部分索引过滤掉历史已下线公告
CREATE INDEX IF NOT EXISTS idx_admin_announcements_active
  ON admin_announcements (created_at DESC, id ASC)
  WHERE active = true;

-- 3. 扩展 notifications.kind 支持 'system'（举报回执与资料重置通知）
DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  WHERE t.relname = 'notifications'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%kind%';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE notifications DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_kind_check
    CHECK (kind IN ('follow', 'like', 'favorite', 'comment', 'reply', 'mention', 'conversion', 'achievement', 'system'));

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS system_title text,
  ADD COLUMN IF NOT EXISTS system_body text;
