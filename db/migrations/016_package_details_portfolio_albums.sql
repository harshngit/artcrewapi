-- Package structure from partners' printed price lists (e.g. Tango Babystories: one brochure per main package):
--   main package (package_groups) → sub packages (packages) → add-ons (for the main package, or one sub package)
-- plus portfolio albums ("Maternity", "New Born" …) so a partner's photos are grouped by category.

-- ── MAIN PACKAGES ── e.g. "Maternity Photography Package 2026-27": what the shoot includes, terms, booking amount.
CREATE TABLE package_groups (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id      UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  name            VARCHAR(120) NOT NULL,
  category        VARCHAR(60),                              -- a categories.slug, e.g. 'maternity'
  description     VARCHAR(1000),
  cover_url       TEXT,
  facilities      JSONB NOT NULL DEFAULT '[]'::jsonb,       -- [{ "name": "Designer maternity gowns", "description": "…", "optional": false }]
  terms           JSONB NOT NULL DEFAULT '[]'::jsonb,       -- [{ "title": "Delivery", "points": ["Within 15 working days"] }]
  booking_amount  INT CHECK (booking_amount >= 0),          -- the partner's own stated booking amount (shown, not charged)
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order      SMALLINT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX idx_package_groups_partner ON package_groups(partner_id, sort_order) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_package_groups_updated_at BEFORE UPDATE ON package_groups
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── SUB PACKAGES ── the existing packages: which main package, category, a badge ("Best seller"), a description.
ALTER TABLE packages
  ADD COLUMN group_id     UUID REFERENCES package_groups(id) ON DELETE SET NULL,
  ADD COLUMN category     VARCHAR(60),
  ADD COLUMN badge        VARCHAR(30),
  ADD COLUMN description  VARCHAR(500);
CREATE INDEX idx_packages_group ON packages(group_id) WHERE deleted_at IS NULL;

-- Combo sub packages ("Journey to Parenthood" = maternity shoot + newborn shoot for one price): a part without a price
-- is included in the package's fixed price. package_prices already sums only priced parts and falls back to fixed_price.
ALTER TABLE package_events ALTER COLUMN price DROP NOT NULL;

-- ── ADD-ONS ── for everything (both NULL, as before), for one main package, or for one sub package.
ALTER TABLE addons
  ADD COLUMN group_id    UUID REFERENCES package_groups(id) ON DELETE CASCADE,
  ADD COLUMN package_id  UUID REFERENCES packages(id) ON DELETE CASCADE,
  ADD CONSTRAINT addons_one_scope CHECK (group_id IS NULL OR package_id IS NULL);
ALTER TABLE addons DROP CONSTRAINT addons_kind_check;
ALTER TABLE addons ADD CONSTRAINT addons_kind_check
  CHECK (kind IN ('lighting', 'props', 'wallpaper', 'makeup', 'reel', 'album', 'travel', 'delivery', 'other'));

-- ── PORTFOLIO ALBUMS ── the album a portfolio photo belongs to (NULL = no album).
ALTER TABLE media ADD COLUMN album VARCHAR(60);
