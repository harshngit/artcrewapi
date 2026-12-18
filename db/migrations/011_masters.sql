-- Set 1: master data (categories, cities), home banners, featured partners.

-- ── CATEGORIES (photography categories shown in the apps) ──
-- A partner belongs to a category when one of its specialty / niche / studio-type tags equals the category name or
-- one of its keywords (case-insensitive), so partners need no extra setup.
CREATE TABLE categories (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           VARCHAR(60) NOT NULL UNIQUE,
  name           VARCHAR(80) NOT NULL,
  name_hi        VARCHAR(80),
  name_pa        VARCHAR(80),
  icon_url       TEXT,
  image_url      TEXT,
  partner_types  TEXT[] NOT NULL DEFAULT ARRAY['studio', 'freelancer', 'creator'],
  keywords       TEXT[] NOT NULL DEFAULT '{}',                 -- lowercase; matched against partner tags
  sort_order     SMALLINT NOT NULL DEFAULT 0,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (partner_types <@ ARRAY['studio', 'freelancer', 'creator']::text[] AND cardinality(partner_types) > 0)
);
CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO categories (slug, name, name_hi, name_pa, partner_types, keywords, sort_order) VALUES
  ('wedding', 'Wedding', 'शादी', 'ਵਿਆਹ', '{freelancer,studio}', '{wedding,shaadi,anand karaj,reception,haldi,mehendi,sangeet,engagement}', 1),
  ('pre-wedding', 'Pre-wedding', 'प्री-वेडिंग', 'ਪ੍ਰੀ-ਵੈਡਿੰਗ', '{freelancer,studio}', '{pre-wedding,prewedding,couple}', 2),
  ('maternity', 'Maternity', 'मैटरनिटी', 'ਮੈਟਰਨਿਟੀ', '{freelancer,studio}', '{maternity,pregnancy}', 3),
  ('baby-kids', 'Baby & kids', 'बेबी और किड्स', 'ਬੇਬੀ ਅਤੇ ਕਿਡਜ਼', '{freelancer,studio}', '{baby,kids,newborn,cake smash}', 4),
  ('birthday', 'Birthday', 'जन्मदिन', 'ਜਨਮਦਿਨ', '{freelancer,studio}', '{birthday,party}', 5),
  ('family', 'Family', 'परिवार', 'ਪਰਿਵਾਰ', '{freelancer,studio}', '{family,portrait}', 6),
  ('corporate-events', 'Corporate & events', 'कॉर्पोरेट और इवेंट्स', 'ਕਾਰਪੋਰੇਟ ਅਤੇ ਇਵੈਂਟਸ', '{freelancer,studio}', '{corporate,event,events,conference}', 7),
  ('product', 'Product', 'प्रोडक्ट', 'ਪ੍ਰੋਡਕਟ', '{studio,freelancer,creator}', '{product,ecommerce,catalogue}', 8),
  ('fashion-portfolio', 'Fashion & portfolio', 'फैशन और पोर्टफोलियो', 'ਫੈਸ਼ਨ ਅਤੇ ਪੋਰਟਫੋਲੀਓ', '{studio,freelancer}', '{fashion,portfolio,model}', 9),
  ('food', 'Food', 'फूड', 'ਫੂਡ', '{creator,freelancer,studio}', '{food,restaurant,cafe}', 10),
  ('cinematography', 'Cinematography', 'सिनेमैटोग्राफी', 'ਸਿਨੇਮੈਟੋਗ੍ਰਾਫੀ', '{freelancer}', '{cinematography,video,videography,films}', 11),
  ('reels-content', 'Reels & content', 'रील्स और कंटेंट', 'ਰੀਲਜ਼ ਅਤੇ ਕੰਟੈਂਟ', '{creator}', '{reels,content,influencer,ugc}', 12);

-- ── CITIES: display order (Ludhiana is seeded in 001) ──
ALTER TABLE cities ADD COLUMN sort_order SMALLINT NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX uq_cities_slug ON cities(slug) WHERE deleted_at IS NULL;

-- ── HOME BANNERS ──
CREATE TABLE banners (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       VARCHAR(120) NOT NULL,
  subtitle    VARCHAR(200),
  image_url   TEXT NOT NULL,
  link_type   VARCHAR(10) NOT NULL DEFAULT 'none' CHECK (link_type IN ('none', 'partner', 'category', 'search', 'url')),
  link_value  VARCHAR(500),                                   -- partner id, category slug, search text or https URL
  city_id     UUID REFERENCES cities(id) ON DELETE CASCADE,  -- NULL = every city
  starts_at   TIMESTAMPTZ,
  ends_at     TIMESTAMPTZ,
  sort_order  SMALLINT NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (link_type = 'none' OR link_value IS NOT NULL),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE TRIGGER trg_banners_updated_at BEFORE UPDATE ON banners
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── FEATURED PARTNERS (admin-chosen, shown first on the home feed) ──
ALTER TABLE partners ADD COLUMN featured_until TIMESTAMPTZ;
CREATE INDEX idx_partners_featured ON partners(featured_until) WHERE featured_until IS NOT NULL;
