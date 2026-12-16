-- Phase 4: partner KYC. One submission per attempt; a rejected partner submits again (history is kept).
--
-- Stored data:
--   Aadhaar  last 4 digits only (the full number is validated, then dropped — never stored).
--   PAN, bank account number  AES-256-GCM encrypted by the app (KYC_ENCRYPTION_KEY), "v1:<iv>:<tag>:<data>".
--   Documents  private storage keys kyc/{partner_id}/{doc_type}/{YYYY-MM-DD}/{uuid}.{ext}, never public;
--              admins view them through short-lived signed links.
--
-- Approving: partners.verified = true, and a partner waiting in pending_kyc goes live.

CREATE TABLE kyc_submissions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id            UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  status                VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  legal_name            VARCHAR(120) NOT NULL,                 -- as printed on the PAN
  aadhaar_last4         CHAR(4) NOT NULL,
  pan_enc               TEXT NOT NULL,
  pan_last4             CHAR(4) NOT NULL,                      -- for masked display without decrypting
  gstin                 CHAR(15),                              -- public by law, stored as is
  payout_method         VARCHAR(4) NOT NULL CHECK (payout_method IN ('bank', 'upi')),
  bank_account_name     VARCHAR(120),
  bank_account_enc      TEXT,
  bank_account_last4    CHAR(4),
  bank_ifsc             CHAR(11),
  upi_id                VARCHAR(100),
  rejection_reason      VARCHAR(500),
  reviewed_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (payout_method <> 'bank' OR (bank_account_name IS NOT NULL AND bank_account_enc IS NOT NULL AND bank_ifsc IS NOT NULL)),
  CHECK (payout_method <> 'upi' OR upi_id IS NOT NULL)
);
-- At most one open (pending or approved) submission per partner; concurrent submits get a unique violation.
CREATE UNIQUE INDEX uq_kyc_open_per_partner ON kyc_submissions(partner_id) WHERE status IN ('pending', 'approved');
CREATE INDEX idx_kyc_partner ON kyc_submissions(partner_id, created_at DESC);
CREATE INDEX idx_kyc_status ON kyc_submissions(status, created_at);
CREATE TRIGGER trg_kyc_submissions_updated_at BEFORE UPDATE ON kyc_submissions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE kyc_documents (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id  UUID NOT NULL REFERENCES kyc_submissions(id) ON DELETE CASCADE,
  doc_type       VARCHAR(20) NOT NULL
                 CHECK (doc_type IN ('aadhaar_front', 'aadhaar_back', 'pan', 'gst_certificate', 'bank_proof')),
  storage_key    TEXT NOT NULL,
  content_type   VARCHAR(40) NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (submission_id, doc_type)
);
-- An uploaded file belongs to one submission only.
CREATE UNIQUE INDEX uq_kyc_documents_key ON kyc_documents(storage_key);
