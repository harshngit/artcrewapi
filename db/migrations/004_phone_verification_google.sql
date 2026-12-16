-- Phase 1: phone verified by OTP at sign-up, Google sign-in, profile area.
--
-- Sign-up phone OTPs reuse otp_requests with purpose = 'verify_phone'.
-- Google accounts reuse users.google_id (added in 001).

ALTER TABLE users ADD COLUMN area VARCHAR(120);               -- locality shown in the app ("Model Town")
ALTER TABLE users ADD COLUMN phone_verified_at TIMESTAMPTZ;   -- when the current phone was OTP-verified

UPDATE users SET phone_verified_at = updated_at WHERE is_phone_verified AND phone_verified_at IS NULL;
