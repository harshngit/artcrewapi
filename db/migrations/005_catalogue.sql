-- Phase 2: partner profiles, media, catalogue (packages + events, add-ons), schedule, blocked days,
-- favourites and the editable search vocabulary. Money is whole rupees (INT).

-- ── PARTNER PROFILE ──
ALTER TABLE partners
  ADD COLUMN display_name     VARCHAR(120),
  ADD COLUMN tagline          VARCHAR(160),
  ADD COLUMN bio              TEXT,
  ADD COLUMN area             VARCHAR(120),
  ADD COLUMN address          TEXT,
  ADD COLUMN lat              NUMERIC(9,6) CHECK (lat BETWEEN -90 AND 90),
  ADD COLUMN lng              NUMERIC(9,6) CHECK (lng BETWEEN -180 AND 180),
  ADD COLUMN owner_name       VARCHAR(120),                                   -- studio
  ADD COLUMN handle           VARCHAR(60),                                    -- creator (Instagram, no @)
  ADD COLUMN followers        INT CHECK (followers >= 0),                     -- creator
  ADD COLUMN experience_years SMALLINT CHECK (experience_years BETWEEN 0 AND 80),
  ADD COLUMN day_rate         INT CHECK (day_rate >= 0),
  ADD COLUMN hourly_rate      INT CHECK (hourly_rate >= 0),                   -- studio
  ADD COLUMN min_hours        SMALLINT CHECK (min_hours BETWEEN 1 AND 24),    -- studio
  ADD COLUMN size_sqft        INT CHECK (size_sqft > 0),                      -- studio
  ADD COLUMN sets             SMALLINT CHECK (sets >= 0),                     -- studio
  ADD COLUMN capacity         SMALLINT CHECK (capacity > 0),                  -- studio
  ADD COLUMN verified         BOOLEAN NOT NULL DEFAULT FALSE,                 -- set by admin (KYC approved)
  ADD COLUMN rating_avg       NUMERIC(2,1) NOT NULL DEFAULT 0,                -- maintained by reviews (Phase 3)
  ADD COLUMN review_count     INT NOT NULL DEFAULT 0,
  ADD COLUMN shoots_done      INT NOT NULL DEFAULT 0,
  ADD COLUMN response_time    VARCHAR(40),
  ADD COLUMN submitted_at     TIMESTAMPTZ,
  ADD COLUMN live_at          TIMESTAMPTZ;

UPDATE partners p SET display_name = u.name FROM users u WHERE u.id = p.user_id AND p.display_name IS NULL;

CREATE INDEX idx_partners_live ON partners(type, rating_avg DESC) WHERE status = 'live' AND deleted_at IS NULL;
CREATE UNIQUE INDEX uq_partners_handle ON partners(lower(handle)) WHERE handle IS NOT NULL AND deleted_at IS NULL;

-- ── TAGS (specialties, amenities, ...) ──
CREATE TABLE partner_tags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  kind        VARCHAR(20) NOT NULL
              CHECK (kind IN ('specialty', 'amenity', 'equipment', 'niche', 'studio_type', 'search_keyword')),
  value       VARCHAR(60) NOT NULL,
  sort_order  SMALLINT NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX uq_partner_tags ON partner_tags(partner_id, kind, lower(value));
CREATE INDEX idx_partner_tags_value ON partner_tags(kind, lower(value));

-- ── MEDIA (public images; KYC files live elsewhere, Phase 4) ──
CREATE TABLE media (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  kind        VARCHAR(12) NOT NULL CHECK (kind IN ('cover', 'avatar', 'portfolio')),
  url         TEXT NOT NULL,
  sort_order  SMALLINT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_media_partner ON media(partner_id, kind, sort_order);

-- ── PACKAGES + EVENTS ("parts" in the API: Haldi, Mehendi, ...) ──
CREATE TABLE packages (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id    UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  name          VARCHAR(120) NOT NULL,
  occasion      VARCHAR(80),
  fixed_price   INT CHECK (fixed_price >= 0),            -- ignored when the package has events
  duration      VARCHAR(60),
  deliverables  JSONB NOT NULL DEFAULT '[]'::jsonb,       -- [{ "count": 150, "label": "edited photos" }]
  inclusions    JSONB NOT NULL DEFAULT '[]'::jsonb,       -- ["Drone", "Same-day teaser"]
  bonuses       JSONB NOT NULL DEFAULT '[]'::jsonb,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order    SMALLINT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at    TIMESTAMPTZ
);
CREATE INDEX idx_packages_partner ON packages(partner_id, sort_order) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_packages_updated_at BEFORE UPDATE ON packages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE package_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id    UUID NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  name          VARCHAR(80) NOT NULL,
  price         INT NOT NULL CHECK (price >= 0),
  duration      VARCHAR(60),
  deliverables  JSONB NOT NULL DEFAULT '[]'::jsonb,
  inclusions    JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order    SMALLINT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_package_events_package ON package_events(package_id, sort_order);

-- A package with events costs the sum of its events; otherwise its fixed price.
CREATE VIEW package_prices AS
SELECT k.id AS package_id,
       COALESCE((SELECT SUM(e.price) FROM package_events e WHERE e.package_id = k.id), k.fixed_price, 0)::INT AS price
FROM packages k;

-- ── ADD-ONS (charged once per booking) ──
CREATE TABLE addons (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id   UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  name         VARCHAR(120) NOT NULL,
  description  VARCHAR(500),
  price        INT NOT NULL CHECK (price >= 0),
  kind         VARCHAR(12) NOT NULL DEFAULT 'other' CHECK (kind IN ('lighting', 'props', 'wallpaper', 'other')),
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order   SMALLINT NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at   TIMESTAMPTZ
);
CREATE INDEX idx_addons_partner ON addons(partner_id, sort_order) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_addons_updated_at BEFORE UPDATE ON addons
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── SCHEDULE + DAYS OFF ── work_days: 1 = Monday … 7 = Sunday (same as Dart DateTime.weekday)
CREATE TABLE schedules (
  partner_id  UUID PRIMARY KEY REFERENCES partners(id) ON DELETE CASCADE,
  work_days   SMALLINT[] NOT NULL CHECK (cardinality(work_days) > 0 AND work_days <@ ARRAY[1,2,3,4,5,6,7]::SMALLINT[]),
  open_hour   SMALLINT NOT NULL CHECK (open_hour BETWEEN 0 AND 23),
  close_hour  SMALLINT NOT NULL CHECK (close_hour BETWEEN 1 AND 24),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (close_hour > open_hour)
);
CREATE TRIGGER trg_schedules_updated_at BEFORE UPDATE ON schedules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE blocked_days (
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  reason      VARCHAR(160),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (partner_id, day)
);

-- ── FAVOURITES ──
CREATE TABLE favourites (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  partner_id  UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, partner_id)
);
CREATE INDEX idx_favourites_partner ON favourites(partner_id);

-- ── SEARCH VOCABULARY (ops-editable; read by GET /search, cached for a minute) ──
--   synonym   : term + variants expand each other ("mehendi" ⇄ "mehndi", "henna")
--   stopword  : ignored ("near", "best", "ludhiana")
--   type_word : picks which result group comes first; never filters (type_group = studio | freelancer | creator)
CREATE TABLE search_terms (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        VARCHAR(10) NOT NULL CHECK (kind IN ('synonym', 'stopword', 'type_word')),
  term        VARCHAR(60) NOT NULL,
  variants    TEXT[] NOT NULL DEFAULT '{}',
  type_group  VARCHAR(12) CHECK (type_group IN ('studio', 'freelancer', 'creator')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'type_word') = (type_group IS NOT NULL))
);
CREATE UNIQUE INDEX uq_search_terms ON search_terms(kind, lower(term));

INSERT INTO search_terms (kind, term, variants) VALUES
  ('synonym', 'kids',       ARRAY['kid', 'child', 'children', 'toddler', 'baby', 'cake smash']),
  ('synonym', 'mehendi',    ARRAY['mehndi', 'henna']),
  ('synonym', 'wedding',    ARRAY['shaadi', 'shadi', 'anand karaj', 'reception', 'marriage']),
  ('synonym', 'birthday',   ARRAY['bday', 'party']),
  ('synonym', 'product',    ARRAY['catalogue', 'catalog', 'ecommerce', 'e-commerce']),
  ('synonym', 'pre-wedding', ARRAY['prewedding', 'pre wedding']),
  ('synonym', 'maternity',  ARRAY['pregnancy', 'baby bump']),
  ('synonym', 'reels',      ARRAY['reel', 'shorts']);

INSERT INTO search_terms (kind, term)
SELECT 'stopword', w FROM unnest(ARRAY[
  'near', 'me', 'best', 'top', 'good', 'shoot', 'shoots', 'photo', 'photos', 'package', 'packages',
  'book', 'booking', 'ludhiana', 'in', 'for', 'a', 'an', 'the', 'and', 'of', 'with', 'to', 'at', 'on', 'my'
]) AS w;

INSERT INTO search_terms (kind, term, type_group) VALUES
  ('type_word', 'studio',       'studio'),
  ('type_word', 'photographer', 'freelancer'),
  ('type_word', 'freelancer',   'freelancer'),
  ('type_word', 'videographer', 'freelancer'),
  ('type_word', 'cameraman',    'freelancer'),
  ('type_word', 'creator',      'creator'),
  ('type_word', 'influencer',   'creator'),
  ('type_word', 'blogger',      'creator'),
  ('type_word', 'vlogger',      'creator');
