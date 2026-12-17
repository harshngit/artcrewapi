-- Phase 6: admin — disputes, partner payouts, review moderation details.

-- ── DISPUTES (raised by the client or the partner of a paid booking; handled by support / admin) ──
CREATE SEQUENCE dispute_code_seq START 1001;

CREATE TABLE disputes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            VARCHAR(16) NOT NULL UNIQUE DEFAULT ('D' || nextval('dispute_code_seq')),
  booking_id      UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  raised_by       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  raised_by_role  VARCHAR(8) NOT NULL CHECK (raised_by_role IN ('client', 'partner')),
  category        VARCHAR(20) NOT NULL
                  CHECK (category IN ('no_show', 'late', 'quality', 'deliverables', 'payment', 'behaviour', 'other')),
  description     VARCHAR(2000) NOT NULL,
  status          VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'rejected')),
  resolution      VARCHAR(2000),                     -- shown to both parties when closed
  refund_amount   INT NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  assigned_to     UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at       TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One open dispute per booking per side.
CREATE UNIQUE INDEX uq_disputes_open ON disputes(booking_id, raised_by_role) WHERE status IN ('open', 'in_review');
CREATE INDEX idx_disputes_status ON disputes(status, created_at);
CREATE INDEX idx_disputes_booking ON disputes(booking_id);
CREATE TRIGGER trg_disputes_updated_at BEFORE UPDATE ON disputes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Internal staff notes (never shown to the client or partner).
CREATE TABLE dispute_notes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id  UUID NOT NULL REFERENCES disputes(id) ON DELETE CASCADE,
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  note        VARCHAR(2000) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_dispute_notes ON dispute_notes(dispute_id, created_at);

-- ── PAYOUTS: the platform collects the advance; for completed shoots it owes the partner
--    advance − refunds − commission. A payout records one transfer covering one or more bookings. ──
CREATE TABLE payouts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  amount      INT NOT NULL CHECK (amount >= 0),
  method      VARCHAR(10) NOT NULL CHECK (method IN ('bank', 'upi', 'other')),
  reference   VARCHAR(100) NOT NULL,                 -- UTR / transaction id
  note        VARCHAR(500),
  paid_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payouts_partner ON payouts(partner_id, paid_at DESC);

ALTER TABLE bookings ADD COLUMN payout_id UUID REFERENCES payouts(id) ON DELETE SET NULL;
CREATE INDEX idx_bookings_payout_due ON bookings(partner_id) WHERE status = 'completed' AND payout_id IS NULL;

-- ── REVIEW MODERATION details ──
ALTER TABLE reviews
  ADD COLUMN hidden_reason VARCHAR(300),
  ADD COLUMN hidden_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN hidden_at     TIMESTAMPTZ;
