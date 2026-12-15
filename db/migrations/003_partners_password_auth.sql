-- M1 Simple password auth + minimal partners table.
--
-- Passwords for every role: there was never a DB constraint limiting password_hash to staff
-- (that rule lived only in the model); this documents the new meaning.
COMMENT ON COLUMN users.password_hash IS 'bcrypt hash; any role may have one (app users sign in with email/phone + password)';
-- App users (customer, vendor_owner) must have BOTH email and phone: enforced in the service layer,
-- so staff and legacy OTP/social accounts keep the flexible CHECK (phone IS NOT NULL OR email IS NOT NULL).

-- Password reset codes reuse otp_requests with purpose = 'password_reset'.
CREATE INDEX IF NOT EXISTS idx_otp_identifier_purpose_created ON otp_requests(identifier, purpose, created_at DESC);

-- ── PARTNERS (extended with profile / KYC fields in the Partners module) ──
CREATE TYPE partner_type AS ENUM ('studio', 'freelancer', 'creator');
CREATE TYPE partner_status AS ENUM ('draft', 'pending_kyc', 'live', 'suspended');

CREATE TABLE partners (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  type        partner_type   NOT NULL,
  status      partner_status NOT NULL DEFAULT 'draft',
  city_id     UUID REFERENCES cities(id) ON DELETE SET NULL,   -- service defaults it to Ludhiana
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at  TIMESTAMPTZ
);
CREATE INDEX idx_partners_type_status ON partners(type, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_partners_city        ON partners(city_id);
CREATE TRIGGER trg_partners_updated_at BEFORE UPDATE ON partners
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
