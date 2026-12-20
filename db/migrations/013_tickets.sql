-- Support tickets (PRD 2.19): any problem, from any app user, as a conversation with support.
--
-- open ──(staff reply)──▶ waiting_on_user ──(user reply)──▶ open …
--   └─(staff)─▶ in_progress            └─(staff)─▶ resolved ──(7 days, no reply)──▶ closed
-- The user can close it, or reopen it within 7 days of resolving / closing.
-- SLA: the first staff reply is due within a time set by priority (first_response_due_at).
-- Attachments are private: tickets/{author_user_id}/{YYYY-MM-DD}/{uuid}.jpg|pdf

CREATE SEQUENCE ticket_code_seq START 1001;

CREATE TABLE tickets (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                   VARCHAR(16) NOT NULL UNIQUE DEFAULT ('T' || nextval('ticket_code_seq')),
  user_id                UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id             UUID REFERENCES bookings(id) ON DELETE SET NULL,
  category               VARCHAR(20) NOT NULL
                         CHECK (category IN ('booking', 'payment', 'refund', 'account', 'partner_onboarding', 'app_bug', 'other')),
  subject                VARCHAR(150) NOT NULL,
  status                 VARCHAR(16) NOT NULL DEFAULT 'open'
                         CHECK (status IN ('open', 'in_progress', 'waiting_on_user', 'resolved', 'closed')),
  priority               VARCHAR(8) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assigned_to            UUID REFERENCES users(id) ON DELETE SET NULL,
  first_response_due_at  TIMESTAMPTZ NOT NULL,
  first_response_at      TIMESTAMPTZ,
  last_message_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_by        VARCHAR(5) NOT NULL DEFAULT 'user' CHECK (last_message_by IN ('user', 'staff')),
  user_last_read_at      TIMESTAMPTZ,
  resolved_at            TIMESTAMPTZ,
  closed_at              TIMESTAMPTZ,
  satisfaction_rating    SMALLINT CHECK (satisfaction_rating BETWEEN 1 AND 5),
  satisfaction_comment   VARCHAR(500),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_tickets_user ON tickets(user_id, last_message_at DESC);
CREATE INDEX idx_tickets_queue ON tickets(status, priority, first_response_due_at);
CREATE INDEX idx_tickets_assigned ON tickets(assigned_to) WHERE status NOT IN ('resolved', 'closed');
CREATE TRIGGER trg_tickets_updated_at BEFORE UPDATE ON tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ticket_messages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id    UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  author_role  VARCHAR(6) NOT NULL CHECK (author_role IN ('user', 'staff', 'system')),
  body         VARCHAR(4000),
  attachments  JSONB NOT NULL DEFAULT '[]'::jsonb,       -- [{ key, content_type }]
  internal     BOOLEAN NOT NULL DEFAULT FALSE,           -- staff-only note
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (body IS NOT NULL OR jsonb_array_length(attachments) > 0)
);
CREATE INDEX idx_ticket_messages ON ticket_messages(ticket_id, created_at);
