// Every 5 minutes: booking reminders, each sent once per booking (booking_reminders), all in IST.
//   shoot_tomorrow   confirmed, shoot starts tomorrow, from 18:00   → client + partner
//   shoot_today      confirmed, shoot starts today, from 07:00      → client + partner
//   respond_soon     pending, partner's deadline within 2 hours     → partner
//   review_reminder  completed 1–7 days ago, not reviewed          → client
//   tickets          resolved support tickets with no reply for 7 days → closed
//   followup_due     a partner's CRM follow-up on an enquiry is due  → partner
// Moving a booking clears its shoot reminders so they go out again for the new date.
const pool = require('../config/db');
const logger = require('../utils/logger');
const Notify = require('../services/notification.service');
const EnquiryModel = require('../models/enquiry.model');
const TicketService = require('../services/ticket.service');
const { todayIst, currentHourIst, addDays } = require('../utils/dates');

const INTERVAL_MS = 5 * 60 * 1000;
let timer = null;
let running = false;

const RULES = [
  {
    kind: 'shoot_tomorrow',
    when: ({ hour }) => hour >= 18,
    sql: "b.status = 'confirmed' AND b.dates[1] = $2::date",
    params: ({ today }) => [addDays(today, 1)],
  },
  {
    kind: 'shoot_today',
    when: ({ hour }) => hour >= 7,
    sql: "b.status = 'confirmed' AND b.dates[1] = $2::date",
    params: ({ today }) => [today],
  },
  {
    kind: 'respond_soon',
    when: () => true,
    sql: "b.status = 'pending' AND b.respond_by > NOW() AND b.respond_by <= NOW() + INTERVAL '2 hours'",
    params: () => [],
  },
  {
    kind: 'review_reminder',
    when: () => true,
    sql: `b.status = 'completed' AND b.completed_at <= NOW() - INTERVAL '1 day' AND b.completed_at > NOW() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id)`,
    params: () => [],
  },
];

// `now` is injectable for tests: { today: 'YYYY-MM-DD', hour: 0–23 } in IST.
const run = async (now = { today: todayIst(), hour: currentHourIst() }) => {
  let sent = 0;
  for (const rule of RULES) {
    if (!rule.when(now)) continue;
    const { rows } = await pool.query(
      `SELECT b.id FROM bookings b
       WHERE ${rule.sql}
         AND NOT EXISTS (SELECT 1 FROM booking_reminders r WHERE r.booking_id = b.id AND r.kind = $1)
       LIMIT 500`,
      [rule.kind, ...rule.params(now)]
    );
    for (const { id } of rows) {
      // Claim first, so two runs never send the same reminder.
      const claimed = await pool.query(
        'INSERT INTO booking_reminders (booking_id, kind) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING booking_id',
        [id, rule.kind]
      );
      if (!claimed.rowCount) continue;
      await Notify.bookingEvent(rule.kind, id);
      sent += 1;
    }
  }

  // Partners' CRM follow-ups that are due (each claimed once).
  for (const f of await EnquiryModel.claimDueFollowups()) {
    await Notify.notify([f.partner_user_id], {
      type: 'followup_due',
      title: `Follow up on enquiry ${f.code}`,
      body: f.note || 'You asked to be reminded to follow up with this client.',
      data: { screen: 'enquiry', enquiry_id: f.enquiry_id },
    });
    sent += 1;
  }
  // Support tickets marked resolved that the user never answered close after 7 days.
  sent += (await TicketService.autoClose()).length;
  return sent;
};

const tick = async () => {
  if (running) return;
  running = true;
  try {
    const sent = await run();
    if (sent) logger.info(`[reminders] sent ${sent}`);
  } catch (err) {
    logger.error('[reminders] failed:', err.message);
  } finally {
    running = false;
  }
};

const start = () => {
  if (!timer) timer = setInterval(tick, INTERVAL_MS);
  return timer;
};

const stop = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

module.exports = { start, stop, tick, run, RULES };
