-- Set 5: partner replies + reports on reviews, chat before booking (on an enquiry), shortlists shared with family.

-- ── REVIEWS: the partner's public reply, and reports for moderation ──
ALTER TABLE reviews
  ADD COLUMN reply            VARCHAR(1000),
  ADD COLUMN reply_at         TIMESTAMPTZ,
  ADD COLUMN reply_edited_at  TIMESTAMPTZ;

CREATE TABLE review_reports (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id    UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  reporter_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason       VARCHAR(16) NOT NULL CHECK (reason IN ('fake', 'abusive', 'spam', 'personal_info', 'other')),
  note         VARCHAR(500),
  -- open → dismissed (review kept) or hidden (review hidden by staff)
  status       VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'hidden')),
  resolved_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (review_id, reporter_id)
);
CREATE INDEX idx_review_reports_open ON review_reports(review_id) WHERE status = 'open';

-- ── CHAT BEFORE BOOKING: a thread belongs to a booking OR an enquiry ──
ALTER TABLE chat_threads ALTER COLUMN booking_id DROP NOT NULL;
ALTER TABLE chat_threads ADD COLUMN enquiry_id UUID UNIQUE REFERENCES enquiries(id) ON DELETE CASCADE;
ALTER TABLE chat_threads ADD CONSTRAINT chat_threads_one_parent CHECK (num_nonnulls(booking_id, enquiry_id) = 1);

-- ── SHORTLISTS: named lists of partners; a share code lets family view and vote without an account ──
CREATE TABLE shortlists (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        VARCHAR(80) NOT NULL,
  event_date  DATE,
  category    VARCHAR(60),
  share_code  VARCHAR(16) UNIQUE,
  shared_at   TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_shortlists_user ON shortlists(user_id, updated_at DESC);
CREATE TRIGGER trg_shortlists_updated_at BEFORE UPDATE ON shortlists
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE shortlist_items (
  shortlist_id  UUID NOT NULL REFERENCES shortlists(id) ON DELETE CASCADE,
  partner_id    UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  note          VARCHAR(300),
  added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (shortlist_id, partner_id)
);

-- One vote per family member (identified by a random key their browser keeps) per partner; voting again changes it.
CREATE TABLE shortlist_votes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shortlist_id  UUID NOT NULL,
  partner_id    UUID NOT NULL,
  voter_key     VARCHAR(64) NOT NULL,
  voter_name    VARCHAR(60) NOT NULL,
  vote          SMALLINT NOT NULL CHECK (vote IN (-1, 1)),
  comment       VARCHAR(300),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shortlist_id, partner_id, voter_key),
  FOREIGN KEY (shortlist_id, partner_id) REFERENCES shortlist_items(shortlist_id, partner_id) ON DELETE CASCADE
);
CREATE TRIGGER trg_shortlist_votes_updated_at BEFORE UPDATE ON shortlist_votes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
