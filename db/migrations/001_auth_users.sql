-- 2.1 Auth & User module
-- users, otp_requests, sessions, devices, user_addresses, user_preferences
-- (+ cities master, needed for users.city_id; + audit_logs, shared by all modules)

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

-- ── CITIES (master; full CRUD lives in the Masters module) ──
CREATE TABLE cities (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL,
  slug        VARCHAR(100) NOT NULL,
  state       VARCHAR(100),
  code        VARCHAR(5)   NOT NULL,              -- used in booking codes, e.g. LDH
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  deleted_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX uq_cities_slug ON cities(slug) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_cities_updated_at BEFORE UPDATE ON cities
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO cities (name, slug, state, code) VALUES ('Ludhiana', 'ludhiana', 'Punjab', 'LDH');

-- ── USERS ──
CREATE TABLE users (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name               VARCHAR(120),
  phone              VARCHAR(16),                 -- E.164, e.g. +919876543210
  email              VARCHAR(160),                -- stored lower-cased
  password_hash      TEXT,                        -- only for admin / support / finance staff
  role               VARCHAR(20)  NOT NULL DEFAULT 'customer'
                     CHECK (role IN ('customer', 'vendor_owner', 'vendor_member', 'admin', 'support', 'finance')),
  status             VARCHAR(20)  NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active', 'blocked', 'deleted')),
  profile_image      TEXT,
  language           VARCHAR(5)   NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'hi', 'pa')),
  city_id            UUID REFERENCES cities(id) ON DELETE SET NULL,
  is_phone_verified  BOOLEAN      NOT NULL DEFAULT FALSE,
  is_email_verified  BOOLEAN      NOT NULL DEFAULT FALSE,
  google_id          VARCHAR(255),
  apple_id           VARCHAR(255),
  auth_provider      VARCHAR(20)  NOT NULL DEFAULT 'phone'
                     CHECK (auth_provider IN ('phone', 'email', 'google', 'apple', 'password')),
  last_login_at      TIMESTAMPTZ,
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  deleted_at         TIMESTAMPTZ,
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
-- Uniqueness only among live accounts, so a deleted account's phone/email can sign up again.
CREATE UNIQUE INDEX uq_users_phone     ON users(phone)     WHERE deleted_at IS NULL AND phone IS NOT NULL;
CREATE UNIQUE INDEX uq_users_email     ON users(email)     WHERE deleted_at IS NULL AND email IS NOT NULL;
CREATE UNIQUE INDEX uq_users_google_id ON users(google_id) WHERE deleted_at IS NULL AND google_id IS NOT NULL;
CREATE UNIQUE INDEX uq_users_apple_id  ON users(apple_id)  WHERE deleted_at IS NULL AND apple_id IS NOT NULL;
CREATE INDEX idx_users_role    ON users(role);
CREATE INDEX idx_users_status  ON users(status);
CREATE INDEX idx_users_city    ON users(city_id);
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── OTP REQUESTS ──
CREATE TABLE otp_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier   VARCHAR(160) NOT NULL,             -- normalised phone or email
  channel      VARCHAR(10)  NOT NULL CHECK (channel IN ('sms', 'email')),
  purpose      VARCHAR(20)  NOT NULL DEFAULT 'login',
  otp_hash     TEXT         NOT NULL,             -- HMAC, never the raw code
  attempts     INT          NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ  NOT NULL,
  consumed_at  TIMESTAMPTZ,
  ip_address   INET,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_otp_identifier_created ON otp_requests(identifier, created_at DESC);

-- ── SESSIONS (one per logged-in device; holds the rotating refresh token) ──
CREATE TABLE sessions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash   TEXT NOT NULL,
  previous_token_hash  TEXT,                       -- last rotated-out token, for reuse detection
  app                  VARCHAR(20) NOT NULL CHECK (app IN ('customer', 'vendor', 'admin')),
  platform             VARCHAR(10) CHECK (platform IN ('android', 'ios', 'web')),
  device_name          VARCHAR(120),
  user_agent           TEXT,
  ip_address           INET,
  expires_at           TIMESTAMPTZ NOT NULL,
  last_used_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at           TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_sessions_refresh  ON sessions(refresh_token_hash);
CREATE INDEX idx_sessions_previous       ON sessions(previous_token_hash) WHERE previous_token_hash IS NOT NULL;
CREATE INDEX idx_sessions_user           ON sessions(user_id) WHERE revoked_at IS NULL;

-- ── DEVICES (FCM push tokens) ──
CREATE TABLE devices (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id   UUID REFERENCES sessions(id) ON DELETE SET NULL,
  fcm_token    TEXT NOT NULL,
  platform     VARCHAR(10) NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  app          VARCHAR(20) NOT NULL CHECK (app IN ('customer', 'vendor', 'admin')),
  device_name  VARCHAR(120),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_devices_token ON devices(fcm_token);
CREATE INDEX idx_devices_user        ON devices(user_id);
CREATE TRIGGER trg_devices_updated_at BEFORE UPDATE ON devices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── USER ADDRESSES (saved locations) ──
CREATE TABLE user_addresses (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label       VARCHAR(50),                         -- Home, Venue, Office...
  line1       VARCHAR(255) NOT NULL,
  line2       VARCHAR(255),
  landmark    VARCHAR(150),
  area        VARCHAR(120),
  city_id     UUID REFERENCES cities(id) ON DELETE SET NULL,
  city_name   VARCHAR(100),
  state       VARCHAR(100),
  pincode     VARCHAR(10),
  lat         NUMERIC(9,6),
  lng         NUMERIC(9,6),
  is_default  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at  TIMESTAMPTZ
);
CREATE INDEX idx_user_addresses_user ON user_addresses(user_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX uq_user_addresses_default ON user_addresses(user_id)
  WHERE is_default AND deleted_at IS NULL;
CREATE TRIGGER trg_user_addresses_updated_at BEFORE UPDATE ON user_addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── USER PREFERENCES ──
CREATE TABLE user_preferences (
  user_id                UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  categories             JSONB NOT NULL DEFAULT '[]'::jsonb,   -- category ids / slugs
  styles                 JSONB NOT NULL DEFAULT '[]'::jsonb,
  budget_min             NUMERIC(12,2),
  budget_max             NUMERIC(12,2),
  notification_settings  JSONB NOT NULL DEFAULT '{"push": true, "sms": true, "email": true, "whatsapp": false}'::jsonb,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_user_preferences_updated_at BEFORE UPDATE ON user_preferences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── AUDIT LOGS (shared by every module) ──
CREATE TABLE audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  action      VARCHAR(100) NOT NULL,
  entity      VARCHAR(60),
  entity_id   UUID,
  meta        JSONB,
  ip_address  INET,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_entity  ON audit_logs(entity, entity_id);
CREATE INDEX idx_audit_actor   ON audit_logs(actor_id);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
