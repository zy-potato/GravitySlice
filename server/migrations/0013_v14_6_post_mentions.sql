-- ============================================================================
-- 0013_v14_6_post_mentions.sql — V1.4-6a 发帖正文 @ 提及（D2）
-- 契约：docs/data/v1.4-6-polish-and-mentions.md §2
--
-- 设计要点（LEARNING §2）：
-- 1. post_mentions 采用联合主键 (post_id, mentioned_user_id) 保证单帖内同一被提及人天然去重，
--    外键 ON DELETE CASCADE 随删帖或用户注销自动级联清理，零孤儿行；
-- 2. idx_post_mentions_user 支撑按被提及人反查近期提及；
-- 3. 帖子提及通知复用 notifications.kind = 'mention' 且 comment_id IS NULL，避免改动现有
--    notifications_kind_check 与免打扰分组结构；部分索引 idx_notifications_post_mention_dedupe
--    仅覆盖帖子提及行，用于在 24h 限时编辑重提时 O(log N) 判重，防止反复删改重加刷屏。
-- ============================================================================

CREATE TABLE IF NOT EXISTS post_mentions (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  mentioned_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (post_id, mentioned_user_id)
);

CREATE INDEX IF NOT EXISTS idx_post_mentions_user
  ON post_mentions (mentioned_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_post_mention_dedupe
  ON notifications (recipient_id, post_id)
  WHERE kind = 'mention' AND comment_id IS NULL AND post_id IS NOT NULL;
