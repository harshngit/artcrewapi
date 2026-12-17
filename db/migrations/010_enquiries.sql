-- PRD 2.7: enquiries, quotations and the partner CRM.
--
-- Flow: client sends an enquiry (to up to 5 partners: one row each, same group_id) → a partner sends a quotation
-- (revisable; old versions kept) → the client accepts → a held booking + payment order, exactly like instant booking.
-- Paying confirms the booking at once (the partner already agreed to the price) and closes the client's other
-- enquiries of the same group.

CREATE SEQUENCE enquiry_code_seq START 1001;
CREATE SEQUENCE quotation_code_seq START 1001;

CREATE TABLE enquiries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code              VARCHAR(16) NOT NULL UNIQUE DEFAULT ('E' || nextval('enquiry_code_seq')),
  group_id          UUID NOT NULL,                       -- one per "send to these partners"
  client_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  partner_id        UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  -- open → quoted → booked; or declined (partner), cancelled (client), closed (booked another partner)
  status            VARCHAR(10) NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'quoted', 'booked', 'declined', 'cancelled', 'closed')),
  crm_status        VARCHAR(10) NOT NULL DEFAULT 'new'
                    CHECK (crm_status IN ('new', 'contacted', 'follow_up', 'converted', 'lost')),
  shoot_type        VARCHAR(80) NOT NULL,
  dates             DATE[] NOT NULL CHECK (cardinality(dates) BETWEEN 1 AND 10),
  start_hour        SMALLINT CHECK (start_hour BETWEEN 0 AND 23),
  hours             SMALLINT CHECK (hours BETWEEN 1 AND 24),
  location          VARCHAR(300),
  area              VARCHAR(120),
  guests            INT CHECK (guests > 0),
  budget_min        INT CHECK (budget_min >= 0),
  budget_max        INT CHECK (budget_max >= 0),
  details           VARCHAR(2000) NOT NULL,
  reference_images  TEXT[] NOT NULL DEFAULT '{}',
  decline_reason    VARCHAR(300),
  closed_reason     VARCHAR(300),
  booking_id        UUID REFERENCES bookings(id) ON DELETE SET NULL,
  last_activity_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (budget_max IS NULL OR budget_min IS NULL OR budget_max >= budget_min)
);
-- One active enquiry per client and partner.
CREATE UNIQUE INDEX uq_enquiries_active ON enquiries(client_id, partner_id) WHERE status IN ('open', 'quoted');
CREATE INDEX idx_enquiries_partner ON enquiries(partner_id, last_activity_at DESC);
CREATE INDEX idx_enquiries_client ON enquiries(client_id, created_at DESC);
CREATE INDEX idx_enquiries_group ON enquiries(group_id);
CREATE TRIGGER trg_enquiries_updated_at BEFORE UPDATE ON enquiries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Partner-private CRM notes and follow-up reminders.
CREATE TABLE enquiry_notes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id  UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  note        VARCHAR(2000) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_enquiry_notes ON enquiry_notes(enquiry_id, created_at);

CREATE TABLE enquiry_followups (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id   UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  due_at       TIMESTAMPTZ NOT NULL,
  note         VARCHAR(300),
  done_at      TIMESTAMPTZ,
  notified_at  TIMESTAMPTZ,                              -- reminder push sent (jobs/reminders.js)
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_followups_due ON enquiry_followups(due_at) WHERE done_at IS NULL AND notified_at IS NULL;
CREATE INDEX idx_followups_enquiry ON enquiry_followups(enquiry_id);

-- Quotations: one active per enquiry; a revision edits it in place and keeps the old version in quotation_revisions.
CREATE TABLE quotations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code              VARCHAR(16) NOT NULL UNIQUE DEFAULT ('Q' || nextval('quotation_code_seq')),
  enquiry_id        UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  partner_id        UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  client_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status            VARCHAR(10) NOT NULL DEFAULT 'sent'
                    CHECK (status IN ('sent', 'accepted', 'rejected', 'withdrawn')),   -- 'expired' is computed
  revision          SMALLINT NOT NULL DEFAULT 1,
  title             VARCHAR(120) NOT NULL,
  dates             DATE[] NOT NULL CHECK (cardinality(dates) BETWEEN 1 AND 10),
  start_hour        SMALLINT CHECK (start_hour BETWEEN 0 AND 23),
  hours             SMALLINT CHECK (hours BETWEEN 1 AND 24),
  items             JSONB NOT NULL,                      -- [{ name, description, quantity, unit_price, amount }]
  subtotal          INT NOT NULL CHECK (subtotal >= 0),
  discount          INT NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total             INT NOT NULL CHECK (total > 0),
  advance_percent   SMALLINT NOT NULL CHECK (advance_percent BETWEEN 1 AND 100),
  advance           INT NOT NULL CHECK (advance > 0),
  balance           INT NOT NULL CHECK (balance >= 0),
  valid_until       DATE NOT NULL,
  terms             VARCHAR(2000),
  reject_reason     VARCHAR(300),
  booking_id        UUID REFERENCES bookings(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_quotations_active ON quotations(enquiry_id) WHERE status IN ('sent', 'accepted');
CREATE INDEX idx_quotations_client ON quotations(client_id, created_at DESC);
CREATE TRIGGER trg_quotations_updated_at BEFORE UPDATE ON quotations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE quotation_revisions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id  UUID NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  revision      SMALLINT NOT NULL,
  snapshot      JSONB NOT NULL,                          -- the quotation as it was before the revision
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (quotation_id, revision)
);

-- Bookings created from an accepted quotation.
ALTER TABLE bookings ADD COLUMN quotation_id UUID REFERENCES quotations(id) ON DELETE SET NULL;
ALTER TABLE bookings DROP CONSTRAINT bookings_kind_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_kind_check CHECK (kind IN ('hourly', 'full_day', 'package', 'day', 'quote'));
ALTER TABLE booking_items DROP CONSTRAINT booking_items_kind_check;
ALTER TABLE booking_items ADD CONSTRAINT booking_items_kind_check
  CHECK (kind IN ('package', 'event', 'addon', 'hours', 'day', 'quote'));
