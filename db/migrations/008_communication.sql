-- Phase 5: notifications, booking chat, masked calls, reminders.

-- ── NOTIFICATIONS (the bell in both apps; each one is also pushed through FCM) ──
CREATE TABLE notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        VARCHAR(40) NOT NULL,                 -- booking_request, booking_confirmed, kyc_approved, ...
  title       VARCHAR(120) NOT NULL,
  body        VARCHAR(500) NOT NULL,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,   -- deep link: { screen, booking_id, thread_id, ... }
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);
CREATE INDEX idx_notifications_unread ON notifications(user_id) WHERE read_at IS NULL;

-- ── CHAT: one thread per paid booking, between its client and the partner's owner ──
CREATE TABLE chat_threads (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id            UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  last_message_at       TIMESTAMPTZ,
  last_message_preview  VARCHAR(120),
  client_last_read_at   TIMESTAMPTZ,
  partner_last_read_at  TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE chat_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id   UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  sender_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        VARCHAR(5) NOT NULL CHECK (kind IN ('text', 'image')),
  body        VARCHAR(2000),                        -- text, with phone numbers / emails / UPI IDs hidden
  image_key   TEXT,                                 -- private: chats/{booking_id}/{YYYY-MM-DD}/{uuid}.jpg
  masked      BOOLEAN NOT NULL DEFAULT FALSE,       -- something was hidden from the text
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'text' AND body IS NOT NULL) OR (kind = 'image' AND image_key IS NOT NULL))
);
CREATE INDEX idx_chat_messages_thread ON chat_messages(thread_id, created_at DESC);
CREATE UNIQUE INDEX uq_chat_messages_image ON chat_messages(image_key) WHERE image_key IS NOT NULL;

-- ── MASKED CALLS (Exotel connects both sides through a virtual number) ──
CREATE TABLE call_logs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id        UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  caller_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  callee_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider          VARCHAR(10) NOT NULL,             -- exotel | mock
  provider_call_id  VARCHAR(100),
  status            VARCHAR(20) NOT NULL,             -- connecting | failed
  error             VARCHAR(300),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_call_logs_booking ON call_logs(booking_id, created_at DESC);

-- ── REMINDERS already sent (each kind once per booking) ──
CREATE TABLE booking_reminders (
  booking_id  UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind        VARCHAR(20) NOT NULL,                 -- shoot_tomorrow | shoot_today | respond_soon | review_reminder
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (booking_id, kind)
);
