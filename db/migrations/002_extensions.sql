-- M0 Foundation: extensions used by later modules.
-- pg_trgm  → fuzzy / similarity search (Discovery module)
-- pgcrypto → gen_random_uuid() on any Postgres version, digest/hmac helpers
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
