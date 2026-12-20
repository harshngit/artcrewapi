// Booking chat: one thread per paid booking, between the client and the partner (owner account).
// Messages are sent over REST and delivered live over the WebSocket (realtime/hub.js); the other side gets a push
// when they are not connected. Contact details typed into messages are hidden so deals stay on the platform.
// Photos are private files (chats/{booking_id}/{day}/…) shown through signed links.
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const ChatModel = require('../models/chat.model');
const BookingModel = require('../models/booking.model');
const EnquiryModel = require('../models/enquiry.model');
const StorageService = require('./storage.service');
const Push = require('./push.service');
const Hub = require('../realtime/hub');

const OPEN_STATUSES = ['pending', 'confirmed', 'completed']; // can send
const PAID_STATUSES = [...OPEN_STATUSES, 'cancelled']; // has (or can have) a thread
const ENQUIRY_OPEN_STATUSES = ['open', 'quoted']; // chat before booking: until booked / declined / cancelled / closed / expired
const IMAGE_URL_TTL = 60 * 60;
const HIDDEN = '•••';

const notFound = () => new AppError(404, 'Chat not found', { code: 'NOT_FOUND' });

// ─────────────────────────── Masking ───────────────────────────

const PATTERNS = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, // email
  /\b[A-Z0-9._-]{2,}@[A-Z]{2,}\b/gi, // UPI ID (name@okhdfcbank)
  /(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\/\S*/gi, // WhatsApp links
];
// 10+ digits, possibly split by spaces, dashes, dots or brackets (+91 98765 43210, 98765-43210 ...).
const PHONE_RUN = /\+?\(?\d[\d\s().-]{8,}\d/g;

// Returns { text, masked }.
const mask = (input) => {
  let text = input;
  for (const re of PATTERNS) text = text.replace(re, HIDDEN);
  text = text.replace(PHONE_RUN, (run) => (run.replace(/\D/g, '').length >= 10 ? HIDDEN : run));
  return { text, masked: text !== input };
};

// ─────────────────────────── Shapes ───────────────────────────

const roleOf = (t, userId) => {
  if (t.client_id === userId) return 'client';
  if (t.partner_user_id === userId) return 'partner';
  return null;
};

const serializeMessage = async (m, viewerId) => ({
  id: m.id,
  thread_id: m.thread_id,
  sender_id: m.sender_id,
  is_mine: m.sender_id === viewerId,
  kind: m.kind,
  text: m.body,
  image_url: m.image_key ? await StorageService.privateUrl(m.image_key, contentTypeOf(m.image_key), IMAGE_URL_TTL) : null,
  masked: m.masked,
  created_at: m.created_at,
});

const contentTypeOf = (key) => Object.keys(StorageService.TYPES).find((t) => StorageService.TYPES[t] === key.split('.').pop());

// A thread is about a booking (after payment) or an enquiry (chat before booking).
const isOpen = (t) => (t.booking_id ? OPEN_STATUSES.includes(t.booking_status) : ENQUIRY_OPEN_STATUSES.includes(t.enquiry_status));
// Photos live under chats/{booking or enquiry id}/…
const scopeId = (t) => t.booking_id || t.enquiry_id;

const serializeThread = (t, viewerId) => {
  const role = roleOf(t, viewerId);
  return {
    id: t.id,
    kind: t.booking_id ? 'booking' : 'enquiry',
    booking: t.booking_id ? { id: t.booking_id, code: t.booking_code, status: t.booking_status, dates: t.date_list } : null,
    enquiry: t.enquiry_id
      ? { id: t.enquiry_id, code: t.enquiry_code, status: t.enquiry_status, shoot_type: t.enquiry_shoot_type, dates: t.date_list }
      : null,
    other:
      role === 'client'
        ? { id: t.partner_user_id, partner_id: t.partner_id, name: t.partner_name, avatar: t.partner_avatar, role: 'partner' }
        : { id: t.client_id, name: t.client_name, avatar: t.client_avatar, role: 'client' },
    last_message: t.last_message_at ? { preview: t.last_message_preview, at: t.last_message_at } : null,
    unread_count: t.unread_count ?? 0,
    can_send: isOpen(t),
    image_url_ttl: IMAGE_URL_TTL,
  };
};

// ─────────────────────────── Access ───────────────────────────

const loadThread = async (threadId, user) => {
  const t = await ChatModel.findById(threadId);
  if (!t) throw notFound();
  const role = roleOf(t, user.id);
  if (!role) throw notFound();
  return { t, role };
};

const assertOpen = (t) => {
  if (isOpen(t)) return;
  const message = t.booking_id
    ? 'This chat is closed because the booking was cancelled'
    : t.enquiry_status === 'booked'
      ? 'This enquiry was booked. Continue in the booking chat.'
      : 'This chat is closed because the enquiry is no longer open';
  throw new AppError(409, message, { code: 'CHAT_CLOSED' });
};

// ─────────────────────────── API ───────────────────────────

const list = async (user, { limit, offset }) => {
  const [{ threads, total }, unreadTotal] = await Promise.all([
    ChatModel.listForUser(user.id, { limit, offset }),
    ChatModel.unreadTotal(user.id),
  ]);
  return { threads: threads.map((t) => serializeThread(t, user.id)), total, unread_total: unreadTotal };
};

const getThread = async (user, threadId) => {
  const { t } = await loadThread(threadId, user);
  return serializeThread(t, user.id);
};

// GET /bookings/:id/thread — the booking's chat (created on first open). Opens once the advance is paid.
const threadForBooking = async (user, bookingId) => {
  const b = await BookingModel.findById(bookingId);
  if (!b || (b.client_id !== user.id && b.partner_user_id !== user.id)) throw new AppError(404, 'Booking not found', { code: 'NOT_FOUND' });
  if (!PAID_STATUSES.includes(b.status)) {
    throw new AppError(409, 'Chat opens once the advance is paid', { code: 'CHAT_NOT_AVAILABLE' });
  }
  await ChatModel.ensureForBooking(b.id);
  return serializeThread(await ChatModel.findByBooking(b.id), user.id);
};

// GET /enquiries/:id/thread — chat before booking (created on first open), for the client and the partner.
// Read-only once the enquiry is booked, declined, cancelled, closed or expired (can_send false).
const threadForEnquiry = async (user, enquiryId) => {
  const e = await EnquiryModel.findById(enquiryId);
  if (!e || (e.client_id !== user.id && e.partner_user_id !== user.id)) {
    throw new AppError(404, 'Enquiry not found', { code: 'NOT_FOUND' });
  }
  await ChatModel.ensureForEnquiry(e.id);
  return serializeThread(await ChatModel.findByEnquiry(e.id), user.id);
};

const messages = async (user, threadId, { before, limit }) => {
  await loadThread(threadId, user);
  const rows = await ChatModel.messages(threadId, { before, limit });
  return Promise.all(rows.map((m) => serializeMessage(m, user.id)));
};

const createUpload = async (user, threadId, { contentType, sizeBytes }) => {
  const { t } = await loadThread(threadId, user);
  assertOpen(t);
  return StorageService.createChatUpload({ bookingId: scopeId(t), contentType, sizeBytes });
};

const send = async (user, threadId, { text, imageKey }) => {
  const { t, role } = await loadThread(threadId, user);
  assertOpen(t);

  let row;
  if (imageKey) {
    if (!StorageService.isPrivateKey(imageKey) || !imageKey.startsWith(StorageService.chatPrefix(scopeId(t)))) {
      throw new AppError(422, 'Use the key from POST /threads/{id}/uploads', {
        code: 'VALIDATION_ERROR',
        errors: [{ field: 'image_key', message: 'Not a photo uploaded to this chat' }],
      });
    }
    const head = await StorageService.readHead(imageKey);
    if (!head) {
      throw new AppError(422, 'Photo not uploaded yet', {
        code: 'VALIDATION_ERROR',
        errors: [{ field: 'image_key', message: 'PUT the photo to upload_url first' }],
      });
    }
    try {
      row = await ChatModel.addMessage({ threadId, senderId: user.id, kind: 'image', imageKey, preview: '📷 Photo' });
    } catch (err) {
      if (err.code === '23505') throw new AppError(409, 'This photo was already sent', { code: 'ALREADY_SENT' });
      throw err;
    }
  } else {
    const { text: clean, masked } = mask(text.trim());
    row = await ChatModel.addMessage({ threadId, senderId: user.id, kind: 'text', body: clean, masked, preview: clean.slice(0, 120) });
  }

  // Live delivery to both sides (the sender's other devices too), push to the other side if offline.
  const otherId = role === 'client' ? t.partner_user_id : t.client_id;
  for (const id of [user.id, otherId]) Hub.send(id, { type: 'message', thread_id: t.id, message: await serializeMessage(row, id) });
  if (!Hub.isOnline(otherId)) {
    const senderName = role === 'client' ? String(t.client_name || 'Client').split(' ')[0] : t.partner_name;
    await Push.sendToUsers([otherId], {
      title: senderName,
      body: row.kind === 'image' ? '📷 Photo' : row.body.slice(0, 150),
      data: {
        type: 'chat_message',
        screen: 'chat',
        thread_id: t.id,
        ...(t.booking_id ? { booking_id: t.booking_id } : { enquiry_id: t.enquiry_id }),
      },
    });
  }
  return serializeMessage(row, user.id);
};

const markRead = async (user, threadId) => {
  const { t, role } = await loadThread(threadId, user);
  const readAt = await ChatModel.markRead(threadId, role);
  const otherId = role === 'client' ? t.partner_user_id : t.client_id;
  Hub.send(otherId, { type: 'read', thread_id: t.id, user_id: user.id, read_at: readAt });
  return { thread_id: t.id, read_at: readAt };
};

// Admin / support: a booking's (or an enquiry's) whole chat, for disputes. Audit-logged.
const adminMessages = async (actorId, bookingId, ip, { entity = 'booking' } = {}) => {
  const t = entity === 'enquiry' ? await ChatModel.findByEnquiry(bookingId) : await ChatModel.findByBooking(bookingId);
  if (!t) return { thread: null, messages: [] };
  const rows = await ChatModel.messages(t.id, { limit: 500 });
  await audit({ actorId, action: 'admin.chat_viewed', entity, entityId: bookingId, meta: { thread_id: t.id }, ip });
  return {
    thread: {
      id: t.id,
      booking_id: t.booking_id,
      enquiry_id: t.enquiry_id,
      client: { id: t.client_id, name: t.client_name },
      partner: { id: t.partner_user_id, name: t.partner_name },
    },
    messages: await Promise.all(rows.reverse().map((m) => serializeMessage(m, null))),
  };
};

module.exports = { mask, list, getThread, threadForBooking, threadForEnquiry, messages, createUpload, send, markRead, adminMessages };
