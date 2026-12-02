-- V1.3-3：扩展第 7 个信号切片 'other'（「其他」）
-- 覆盖全库全部 5 张包含 slice CHECK 约束的表：
--   signals / meet_rooms / posts / user_meetups / rec_funnel_daily
-- 采用按 pg_constraint 动态查找旧 CHECK 约束名后幂等重建，避免依赖 PostgreSQL 自动命名差异。

DO $$
DECLARE
  rec record;
BEGIN
  -- 1) signals.slice (NOT NULL)
  FOR rec IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'signals'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%slice%'
  LOOP
    EXECUTE format('ALTER TABLE public.signals DROP CONSTRAINT %I', rec.conname);
  END LOOP;
  ALTER TABLE public.signals
    ADD CONSTRAINT signals_slice_check
    CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other'));

  -- 2) meet_rooms.slice (NOT NULL)
  FOR rec IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'meet_rooms'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%slice%'
  LOOP
    EXECUTE format('ALTER TABLE public.meet_rooms DROP CONSTRAINT %I', rec.conname);
  END LOOP;
  ALTER TABLE public.meet_rooms
    ADD CONSTRAINT meet_rooms_slice_check
    CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other'));

  -- 3) posts.slice (NULLABLE)
  FOR rec IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'posts'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%slice%'
  LOOP
    EXECUTE format('ALTER TABLE public.posts DROP CONSTRAINT %I', rec.conname);
  END LOOP;
  ALTER TABLE public.posts
    ADD CONSTRAINT posts_slice_check
    CHECK (slice IS NULL OR slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other'));

  -- 4) user_meetups.slice (NOT NULL)
  FOR rec IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'user_meetups'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%slice%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_meetups DROP CONSTRAINT %I', rec.conname);
  END LOOP;
  ALTER TABLE public.user_meetups
    ADD CONSTRAINT user_meetups_slice_check
    CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other'));

  -- 5) rec_funnel_daily.slice (NOT NULL, 含 'none')
  FOR rec IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'rec_funnel_daily'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%slice%'
  LOOP
    EXECUTE format('ALTER TABLE public.rec_funnel_daily DROP CONSTRAINT %I', rec.conname);
  END LOOP;
  ALTER TABLE public.rec_funnel_daily
    ADD CONSTRAINT rec_funnel_daily_slice_check
    CHECK (slice IN ('fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other', 'none'));
END
$$;
