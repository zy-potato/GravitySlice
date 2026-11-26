-- V1.2-1 账号体系、不可改专属引力号与审计日志（DATA §41.2）

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  is_registered boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('guest', 'active', 'pending_deletion')),
  slice_id text UNIQUE CHECK (slice_id IS NULL OR slice_id ~ '^(XL|GS)[0-9]{8}$'),
  name text NOT NULL,
  avatar_seed text NOT NULL,
  avatar_url text,
  bio text NOT NULL DEFAULT '',
  age_confirmed_at timestamptz,
  is_demo boolean NOT NULL DEFAULT false,
  password_hash text,
  password_updated_at timestamptz,
  nickname_changed_at jsonb NOT NULL DEFAULT '[]'::jsonb,
  deletion_requested_at timestamptz,
  deletion_scheduled_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_deletion_scheduled
  ON users (deletion_scheduled_at)
  WHERE status = 'pending_deletion' AND deletion_scheduled_at IS NOT NULL;

CREATE OR REPLACE FUNCTION prevent_users_slice_id_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.slice_id IS NOT NULL AND NEW.slice_id IS DISTINCT FROM OLD.slice_id THEN
    IF current_setting('app.allow_admin_slice_id', true) IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'slice_id is immutable' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_slice_id_immutable ON users;
CREATE TRIGGER trg_users_slice_id_immutable
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION prevent_users_slice_id_mutation();

CREATE TABLE IF NOT EXISTS user_auth_identities (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('phone', 'email', 'wechat_mp', 'wechat_app', 'apple')),
  identifier_hash text NOT NULL,
  masked_identifier text NOT NULL,
  identifier_enc text NOT NULL,
  verified_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  UNIQUE (provider, identifier_hash),
  UNIQUE (user_id, provider)
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id uuid PRIMARY KEY,
  action text NOT NULL,
  target_user_id uuid NOT NULL,
  slice_id text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target
  ON admin_audit_logs (target_user_id, created_at DESC);
