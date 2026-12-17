// Masked calls: the caller's phone rings first (from the platform's ExoPhone); when they pick up, Exotel dials the
// other side and connects them. Both see only the ExoPhone, never each other's number.
//   CALLS_MODE=exotel  real calls · mock  pretends to connect (testing) · off  503 CALLS_NOT_CONFIGURED
const env = require('../config/env');
const pool = require('../config/db');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const BookingModel = require('../models/booking.model');

const CALLABLE_STATUSES = ['pending', 'confirmed'];
const COOLDOWN_SECONDS = 60;

const exotelConnect = async ({ from, to }) => {
  const x = env.calls.exotel;
  const res = await fetch(`https://${x.subdomain}/v1/Accounts/${x.sid}/Calls/connect.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${x.apiKey}:${x.apiToken}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      From: from,
      To: to,
      CallerId: x.callerId,
      TimeLimit: String(env.calls.maxMinutes * 60),
      TimeOut: '30',
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.RestException?.Message || `Exotel ${res.status}`);
  return body?.Call?.Sid || null;
};

// POST /bookings/:id/call
const connect = async (user, bookingId) => {
  if (env.calls.mode === 'off') {
    throw new AppError(503, 'Calling is not available yet. Use chat instead.', { code: 'CALLS_NOT_CONFIGURED' });
  }
  const b = await BookingModel.findById(bookingId);
  const role = b && (b.client_id === user.id ? 'client' : b.partner_user_id === user.id ? 'partner' : null);
  // Partners never see unpaid bookings.
  if (!role || (role === 'partner' && ['held', 'expired'].includes(b.status)))
    throw new AppError(404, 'Booking not found', { code: 'NOT_FOUND' });
  if (!CALLABLE_STATUSES.includes(b.status)) {
    throw new AppError(409, 'Calls are available for upcoming bookings only', { code: 'CALL_NOT_AVAILABLE' });
  }

  const { rows: people } = await pool.query('SELECT id, phone FROM users WHERE id = ANY($1::uuid[])', [[b.client_id, b.partner_user_id]]);
  const phoneOf = (id) => people.find((p) => p.id === id)?.phone;
  const calleeId = role === 'client' ? b.partner_user_id : b.client_id;
  const from = phoneOf(user.id);
  const to = phoneOf(calleeId);
  if (!from) throw new AppError(422, 'Add your phone number first (POST /me/phone)', { code: 'PHONE_REQUIRED' });
  if (!to) throw new AppError(409, 'The other side has no phone number. Use chat instead.', { code: 'CALL_NOT_AVAILABLE' });

  const { rows: recent } = await pool.query(
    `SELECT 1 FROM call_logs WHERE booking_id = $1 AND caller_id = $2 AND created_at > NOW() - make_interval(secs => $3)`,
    [b.id, user.id, COOLDOWN_SECONDS]
  );
  if (recent.length) {
    throw new AppError(429, 'A call was just placed. Wait a minute before trying again.', {
      code: 'CALL_TOO_SOON',
      retry_after: COOLDOWN_SECONDS,
    });
  }

  let callId = null;
  let status = 'connecting';
  let error = null;
  if (env.calls.mode === 'mock') {
    callId = `mock_call_${Date.now()}`;
  } else {
    try {
      callId = await exotelConnect({ from, to });
    } catch (err) {
      status = 'failed';
      error = String(err.message).slice(0, 300);
      logger.error('[calls] exotel failed:', error);
    }
  }
  await pool.query(
    `INSERT INTO call_logs (booking_id, caller_id, callee_id, provider, provider_call_id, status, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [b.id, user.id, calleeId, env.calls.mode, callId, status, error]
  );
  if (status === 'failed') throw new AppError(502, 'Could not place the call. Please try again.', { code: 'CALL_FAILED' });

  return {
    status,
    caller_id: env.calls.mode === 'exotel' ? env.calls.exotel.callerId : null,
    message: 'Your phone will ring in a few seconds. Pick up to be connected.',
    max_minutes: env.calls.maxMinutes,
  };
};

module.exports = { connect };
