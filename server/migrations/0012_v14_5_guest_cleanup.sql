-- V1.4-5：取消游客访问 — D2 存量游客 30 天到期清理索引（docs/data/v1.4-5-no-guest.md §3.2）
--
-- 设计说明（LEARNING §2）：
-- 1. 采用极窄部分索引（WHERE is_registered = false AND is_demo = false AND status = 'guest'）：
--    随着存量游客逐步并入或满 30 天被清理，该索引自动收敛为接近 0 字节，对正式用户写入与查询零写放大、零体积负担。
-- 2. 按 updated_at ASC 建序：清理任务每次只取最老的有限批次（LIMIT 100），避免全表扫 users 或持长事务锁表。
-- 3. 迁移幂等（IF NOT EXISTS），不修改任何现有列或约束，停/不停机均可安全执行且零回滚风险。

CREATE INDEX IF NOT EXISTS idx_users_guest_cleanup
  ON users (updated_at ASC)
  WHERE is_registered = false AND is_demo = false AND status = 'guest';
