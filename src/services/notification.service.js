// Notifications: stored for the in-app bell, sent live over the WebSocket, and pushed to phones (FCM).
// Called after the change that causes them has committed. Never throws: a notification failure must not undo or
// fail a booking, payment or review.
const env = require('../config/env');
const logger = require('../utils/logger');
const NotificationModel = require('../models/notification.model');
const BookingModel = require('../models/booking.model');
const Push = require('./push.service');
const Hub = require('../realtime/hub');

const serialize = (n) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  data: n.data,
  read: !!n.read_at,
  read_at: n.read_at,
  created_at: n.created_at,
});

const notify = async (userIds, { type, title, body, data = {} }) => {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return [];
  try {
    const rows = await NotificationModel.createMany(ids, { type, title, body, data });
    for (const r of rows) Hub.send(r.user_id, { type: 'notification', notification: serialize(r) });
    // Pushes go out in the background (never reject); tests wait for them so they can assert on Push.sentLog.
    const pushes = rows.map((r) => Push.sendToUsers([r.user_id], { title, body, data: { ...data, type, notification_id: r.id } }));
    if (env.isTest) await Promise.all(pushes);
    return rows;
  } catch (err) {
    logger.error(`[notify] ${type} failed:`, err.message);
    return [];
  }
};

// ─────────────────────────── Booking events ───────────────────────────

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const dateText = (d) =>
  new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
const timeText = (t) =>
  new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const firstName = (name) => String(name || 'Your client').split(' ')[0];

// event → [{ to: 'client' | 'partner', type, title, body }]
const BOOKING_TEMPLATES = {
  paid: (b) => [
    {
      to: 'partner',
      type: 'booking_request',
      title: 'New booking request',
      body: `${firstName(b.client_name)} wants to book you for ${dateText(b.date_list[0])}. Respond by ${timeText(b.respond_by)}.`,
    },
    {
      to: 'client',
      type: 'booking_paid',
      title: 'Booking request sent',
      body: `Advance of ${rupees(b.advance)} paid. ${b.partner_name} has ${env.booking.responseHours} hours to confirm.`,
    },
  ],
  quote_paid: (b) => [
    {
      to: 'partner',
      type: 'booking_confirmed',
      title: 'Quotation accepted',
      body: `${firstName(b.client_name)} accepted your quotation and paid ${rupees(b.advance)}. Booking ${b.code} on ${dateText(b.date_list[0])} is confirmed.`,
    },
    {
      to: 'client',
      type: 'booking_confirmed',
      title: 'Booking confirmed',
      body: `${b.partner_name} is booked for ${dateText(b.date_list[0])}. Advance of ${rupees(b.advance)} paid.`,
    },
  ],
  slot_lost: (b) => [
    {
      to: 'client',
      type: 'booking_cancelled',
      title: 'Slot no longer available',
      body: `Someone else booked ${b.partner_name} for ${dateText(b.date_list[0])} first. Your ${rupees(b.advance)} is being refunded.`,
    },
  ],
  accepted: (b) => [
    {
      to: 'client',
      type: 'booking_confirmed',
      title: 'Booking confirmed',
      body: `${b.partner_name} confirmed your shoot on ${dateText(b.date_list[0])}.`,
    },
  ],
  declined: (b) => [
    {
      to: 'client',
      type: 'booking_declined',
      title: 'Booking declined',
      body: `${b.partner_name} can't take your booking on ${dateText(b.date_list[0])}. Your ${rupees(b.advance)} is being refunded.`,
    },
  ],
  auto_declined: (b) => [
    {
      to: 'client',
      type: 'booking_declined',
      title: 'Booking not confirmed',
      body: `${b.partner_name} didn't respond in time. Your ${rupees(b.advance)} is being refunded.`,
    },
    {
      to: 'partner',
      type: 'booking_expired',
      title: 'Request expired',
      body: `You didn't respond to ${firstName(b.client_name)}'s request for ${dateText(b.date_list[0])} in time, so it was cancelled.`,
    },
  ],
  cancelled_by_client: (b) => [
    {
      to: 'partner',
      type: 'booking_cancelled',
      title: 'Booking cancelled',
      body: `${firstName(b.client_name)} cancelled the shoot on ${dateText(b.date_list[0])}.`,
    },
  ],
  cancelled_by_partner: (b) => [
    {
      to: 'client',
      type: 'booking_cancelled',
      title: 'Booking cancelled',
      body: `${b.partner_name} cancelled your shoot on ${dateText(b.date_list[0])}. Your ${rupees(b.refund_amount)} is being refunded.`,
    },
  ],
  rescheduled: (b) => [
    {
      to: 'partner',
      type: 'booking_rescheduled',
      title: 'Booking moved',
      body: `${firstName(b.client_name)} moved booking ${b.code} to ${dateText(b.date_list[0])}.`,
    },
  ],
  completed: (b) => [
    {
      to: 'client',
      type: 'review_request',
      title: 'How was your shoot?',
      body: `Rate ${b.partner_name} and help others choose.`,
    },
  ],
  reviewed: (b, { rating }) => [
    {
      to: 'partner',
      type: 'review_received',
      title: 'New review',
      body: `${firstName(b.client_name)} rated you ${rating}★ for booking ${b.code}.`,
    },
  ],
  refund_processed: (b, { amount }) => [
    {
      to: 'client',
      type: 'refund_processed',
      title: 'Refund processed',
      body: `${rupees(amount)} for booking ${b.code} is on its way. It usually reaches your account in 5–7 working days.`,
    },
  ],
  cancelled_by_admin: (b) => [
    {
      to: 'client',
      type: 'booking_cancelled',
      title: 'Booking cancelled',
      body: `Art Crew cancelled booking ${b.code} (${dateText(b.date_list[0])}). Any refund due is on its way.`,
    },
    {
      to: 'partner',
      type: 'booking_cancelled',
      title: 'Booking cancelled',
      body: `Art Crew cancelled booking ${b.code} with ${firstName(b.client_name)} (${dateText(b.date_list[0])}).`,
    },
  ],
  refund_initiated: (b, { amount }) => [
    {
      to: 'client',
      type: 'refund_initiated',
      title: 'Refund started',
      body: `We've started a refund of ${rupees(amount)} for booking ${b.code}.`,
    },
  ],
  // Reminders (jobs/reminders.js)
  shoot_tomorrow: (b) =>
    ['client', 'partner'].map((to) => ({
      to,
      type: 'shoot_reminder',
      title: 'Shoot tomorrow',
      body: `${to === 'client' ? `Your shoot with ${b.partner_name}` : `Your shoot with ${firstName(b.client_name)}`} is tomorrow (${dateText(b.date_list[0])}).`,
    })),
  shoot_today: (b) =>
    ['client', 'partner'].map((to) => ({
      to,
      type: 'shoot_reminder',
      title: 'Shoot today',
      body: `${to === 'client' ? `Your shoot with ${b.partner_name}` : `Your shoot with ${firstName(b.client_name)}`} is today${b.start_hour != null ? ` at ${b.start_hour}:00` : ''}.`,
    })),
  respond_soon: (b) => [
    {
      to: 'partner',
      type: 'booking_request',
      title: 'Respond soon',
      body: `${firstName(b.client_name)}'s request expires at ${timeText(b.respond_by)}. Accept or decline before then.`,
    },
  ],
  review_reminder: (b) => [
    {
      to: 'client',
      type: 'review_request',
      title: 'Rate your shoot',
      body: `You haven't rated ${b.partner_name} yet. It takes 10 seconds.`,
    },
  ],
};

// Sends the notifications for one booking event. `extra` carries event details (rating, refund amount).
const bookingEvent = async (event, bookingId, extra = {}) => {
  try {
    const b = await BookingModel.findById(bookingId);
    if (!b) return;
    for (const t of BOOKING_TEMPLATES[event](b, extra)) {
      await notify([t.to === 'client' ? b.client_id : b.partner_user_id], {
        type: t.type,
        title: t.title,
        body: t.body,
        data: { screen: 'booking', booking_id: b.id, booking_code: b.code },
      });
    }
  } catch (err) {
    logger.error(`[notify] booking ${event} failed:`, err.message);
  }
};

// ─────────────────────────── Reading ───────────────────────────

const list = async (userId, { unreadOnly, limit, offset }) => {
  const [{ notifications, total }, unread] = await Promise.all([
    NotificationModel.list(userId, { unreadOnly, limit, offset }),
    NotificationModel.unreadCount(userId),
  ]);
  return { notifications: notifications.map(serialize), total, unread };
};

module.exports = { notify, bookingEvent, list, serialize, BOOKING_TEMPLATES };
