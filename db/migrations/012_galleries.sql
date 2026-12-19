-- Gallery delivery, face search and the album flow (PRD 2.14, 2.15, 2.16 face search).
--
-- Files are PRIVATE (signed links only):
--   galleries/{booking_id}/{folder_id}/{YYYY-MM-DD}/{uuid}.jpg|mp4   photos and videos
--   albums/{booking_id}/{YYYY-MM-DD}/{uuid}.jpg                       album design pages
-- Face search: each gallery has its own face collection (AWS Rekognition). Selfies are never stored. A user must
-- consent per gallery first; the collection is deleted when the gallery expires.

CREATE TABLE galleries (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id              UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  partner_id              UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  client_id               UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                   VARCHAR(120) NOT NULL,
  status                  VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at            TIMESTAMPTZ,
  expected_delivery_date  DATE,
  expires_at              TIMESTAMPTZ,                       -- set on publish (default 1 year)
  downloads_allowed       BOOLEAN NOT NULL DEFAULT TRUE,
  client_can_share        BOOLEAN NOT NULL DEFAULT TRUE,
  face_search_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  album_pick_limit        INT CHECK (album_pick_limit > 0),  -- how many photos the client may mark for the album
  cover_media_id          UUID,
  selection_submitted_at  TIMESTAMPTZ,
  faces_deleted_at        TIMESTAMPTZ,                       -- face collection removed (expiry)
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_galleries_partner ON galleries(partner_id, created_at DESC);
CREATE INDEX idx_galleries_expiry ON galleries(expires_at) WHERE faces_deleted_at IS NULL;
CREATE TRIGGER trg_galleries_updated_at BEFORE UPDATE ON galleries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE gallery_folders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gallery_id  UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  name        VARCHAR(80) NOT NULL,
  sort_order  SMALLINT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_gallery_folder_name ON gallery_folders(gallery_id, lower(name));

CREATE TABLE gallery_media (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gallery_id    UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  folder_id     UUID NOT NULL REFERENCES gallery_folders(id) ON DELETE CASCADE,
  storage_key   TEXT NOT NULL UNIQUE,
  kind          VARCHAR(5) NOT NULL CHECK (kind IN ('image', 'video')),
  content_type  VARCHAR(40) NOT NULL,
  size_bytes    BIGINT,
  sort_order    INT NOT NULL DEFAULT 0,
  -- face indexing (images only): pending → indexed / no_faces / failed; videos and face-off galleries: skipped
  face_status   VARCHAR(10) NOT NULL DEFAULT 'skipped' CHECK (face_status IN ('pending', 'indexed', 'no_faces', 'failed', 'skipped')),
  faces_count   SMALLINT NOT NULL DEFAULT 0,
  face_error    VARCHAR(300),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_gallery_media_folder ON gallery_media(gallery_id, folder_id, sort_order, created_at);
CREATE INDEX idx_gallery_media_face_pending ON gallery_media(created_at) WHERE face_status = 'pending';

-- Face ids per photo (to remove a photo's faces from the collection when it is deleted).
CREATE TABLE gallery_faces (
  face_id     VARCHAR(64) PRIMARY KEY,
  media_id    UUID NOT NULL REFERENCES gallery_media(id) ON DELETE CASCADE,
  gallery_id  UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE
);
CREATE INDEX idx_gallery_faces_media ON gallery_faces(media_id);

-- Explicit opt-in before a user's selfie is searched against a gallery (DPDP).
CREATE TABLE face_consents (
  gallery_id    UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consented_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address    INET,
  PRIMARY KEY (gallery_id, user_id)
);

-- Private links for family / guests (no login needed to browse).
CREATE TABLE gallery_share_links (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gallery_id      UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  token_hash      CHAR(64) NOT NULL UNIQUE,                -- SHA-256 of the token in the URL
  label           VARCHAR(80),
  allow_download  BOOLEAN NOT NULL DEFAULT FALSE,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  expires_at      TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ,
  views           INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_share_links_gallery ON gallery_share_links(gallery_id);

-- The client's picks (one client per gallery).
CREATE TABLE photo_selections (
  media_id    UUID PRIMARY KEY REFERENCES gallery_media(id) ON DELETE CASCADE,
  gallery_id  UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  favourite   BOOLEAN NOT NULL DEFAULT FALSE,
  for_album   BOOLEAN NOT NULL DEFAULT FALSE,
  rejected    BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NOT (rejected AND (favourite OR for_album)))
);
CREATE INDEX idx_selections_gallery ON photo_selections(gallery_id);

-- Views and downloads (gallery insights).
CREATE TABLE gallery_events (
  id             BIGSERIAL PRIMARY KEY,
  gallery_id     UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  event          VARCHAR(10) NOT NULL CHECK (event IN ('view', 'download', 'face_search')),
  user_id        UUID REFERENCES users(id) ON DELETE SET NULL,
  share_link_id  UUID REFERENCES gallery_share_links(id) ON DELETE SET NULL,
  media_count    INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_gallery_events ON gallery_events(gallery_id, event, created_at DESC);

-- ── ALBUMS: the partner submits design versions; the client comments per page, requests changes, approves ──
CREATE TABLE albums (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id       UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  partner_id       UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  client_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title            VARCHAR(120) NOT NULL,
  status           VARCHAR(18) NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'in_review', 'changes_requested', 'approved')),
  current_version  SMALLINT NOT NULL DEFAULT 0,
  approved_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_albums_updated_at BEFORE UPDATE ON albums
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE album_versions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id    UUID NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  version     SMALLINT NOT NULL,
  pages       JSONB NOT NULL,                              -- [{ page, key, content_type }]
  note        VARCHAR(1000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (album_id, version)
);

CREATE TABLE album_feedback (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id    UUID NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  version     SMALLINT NOT NULL,
  page        SMALLINT,                                    -- NULL = about the whole album
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  comment     VARCHAR(1000) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_album_feedback ON album_feedback(album_id, version, page);
