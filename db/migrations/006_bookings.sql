-- Phase 3: bookings, slot / date holds, payments (Razorpay or mock), refunds, reviews.
-- Money is whole rupees (INT). Dates are IST calendar days.
--
-- Lifecycle: held (unpaid, 10 min) → pending (advance paid, partner decides within 24 h) → confirmed → completed
--            held → expired (not paid in time) · pending / confirmed → cancelled (advance refunded per policy)

CREATE SEQUENCE booking_code_seq START 1001;

CREATE TABLE bookings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                VARCHAR(16) NOT NULL UNIQUE DEFAULT ('AC' || nextval('booking_code_seq')),
  client_id           UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  partner_id          UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  package_id          UUID REFERENCES packages(id) ON DELETE SET NULL,
  kind                VARCHAR(10) NOT NULL CHECK (kind IN ('hourly', 'full_day', 'package', 'day')),
  status              VARCHAR(10) NOT NULL DEFAULT 'held'
                      CHECK (status IN ('held', 'expired', 'pending', 'confirmed', 'completed', 'cancelled')),
  shoot_type          VARCHAR(80),
  dates               DATE[] NOT NULL CHECK (cardinality(dates) > 0),   -- sorted; first = shoot start
  start_hour          SMALLINT CHECK (start_hour BETWEEN 0 AND 23),     -- hourly only
  hours               SMALLINT CHECK (hours BETWEEN 1 AND 24),          -- hourly only
  location            VARCHAR(300),
  notes               VARCHAR(1000),
  -- price snapshot (never recomputed after booking)
  subtotal            INT NOT NULL CHECK (subtotal >= 0),
  addons_total        INT NOT NULL DEFAULT 0 CHECK (addons_total >= 0),
  total               INT NOT NULL CHECK (total >= 0),
  advance             INT NOT NULL CHECK (advance >= 0),
  balance             INT NOT NULL CHECK (balance >= 0),                -- paid to the partner directly
  advance_percent     SMALLINT NOT NULL,
  commission_percent  NUMERIC(5,2) NOT NULL,
  commission          INT NOT NULL CHECK (commission >= 0),
  -- lifecycle
  hold_expires_at     TIMESTAMPTZ,
  paid_at             TIMESTAMPTZ,
  respond_by          TIMESTAMPTZ,                                      -- partner must accept / decline by
  accepted_at         TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  cancelled_at        TIMESTAMPTZ,
  cancelled_by        VARCHAR(10) CHECK (cancelled_by IN ('client', 'partner', 'system', 'admin')),
  cancel_reason       VARCHAR(300),
  refund_amount       INT NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  rescheduled_at      TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_bookings_client  ON bookings(client_id, created_at DESC);
CREATE INDEX idx_bookings_partner ON bookings(partner_id, status);
CREATE INDEX idx_bookings_status  ON bookings(status, hold_expires_at, respond_by);
CREATE TRIGGER trg_bookings_updated_at BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- What was bought, frozen at booking time (package, its events, add-ons, hours, days).
CREATE TABLE booking_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind        VARCHAR(10) NOT NULL CHECK (kind IN ('package', 'event', 'addon', 'hours', 'day')),
  ref_id      UUID,
  name        VARCHAR(160) NOT NULL,
  unit_price  INT NOT NULL CHECK (unit_price >= 0),
  quantity    SMALLINT NOT NULL DEFAULT 1 CHECK (quantity > 0),
  amount      INT NOT NULL CHECK (amount >= 0),
  sort_order  SMALLINT NOT NULL DEFAULT 0
);
CREATE INDEX idx_booking_items_booking ON booking_items(booking_id, sort_order);

-- Locks. A row exists only while its booking holds the time (held, pending, confirmed, completed);
-- it is deleted when the booking expires or is cancelled. The primary keys are what stop double-booking.
CREATE TABLE booking_dates (            -- freelancers / creators: one booking per day
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  booking_id  UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  PRIMARY KEY (partner_id, day)
);
CREATE INDEX idx_booking_dates_booking ON booking_dates(booking_id);

CREATE TABLE booking_slots (            -- studios: one booking per hour (a full day takes every opening hour)
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  hour        SMALLINT NOT NULL CHECK (hour BETWEEN 0 AND 23),
  booking_id  UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  PRIMARY KEY (partner_id, day, hour)
);
CREATE INDEX idx_booking_slots_booking ON booking_slots(booking_id);

-- Money movements. One 'advance' row per order; one 'refund' row per refund.
CREATE TABLE payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id          UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  kind                VARCHAR(8) NOT NULL CHECK (kind IN ('advance', 'refund')),
  gateway             VARCHAR(10) NOT NULL CHECK (gateway IN ('razorpay', 'mock')),
  gateway_order_id    VARCHAR(64),
  gateway_payment_id  VARCHAR(64),
  gateway_refund_id   VARCHAR(64),
  amount              INT NOT NULL CHECK (amount >= 0),
  status              VARCHAR(10) NOT NULL
                      CHECK (status IN ('created', 'paid', 'failed', 'pending', 'processed')),
  method              VARCHAR(20),                       -- upi, card, netbanking, wallet
  failure_reason      VARCHAR(300),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_payments_order  ON payments(gateway_order_id) WHERE kind = 'advance';
CREATE UNIQUE INDEX uq_payments_refund ON payments(gateway_refund_id) WHERE gateway_refund_id IS NOT NULL;
CREATE INDEX idx_payments_booking ON payments(booking_id, kind);
CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Razorpay webhook deliveries already handled (they retry, so every event is applied once).
CREATE TABLE webhook_events (
  id           VARCHAR(80) PRIMARY KEY,
  event        VARCHAR(60) NOT NULL,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One review per completed booking; keeps partners.rating_avg / review_count up to date.
CREATE TABLE reviews (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  client_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text        VARCHAR(1000),
  hidden      BOOLEAN NOT NULL DEFAULT FALSE,          -- moderation (admin)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_reviews_partner ON reviews(partner_id, created_at DESC) WHERE NOT hidden;
