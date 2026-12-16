// Every minute: expire unpaid holds and auto-decline (with refund) requests partners did not answer in time.
// Correctness never depends on this timer: availability ignores expired holds and new bookings free them
// themselves. Runs in the API process (single PM2 instance); one run at a time.
const logger = require('../utils/logger');
const BookingService = require('../services/booking.service');

const INTERVAL_MS = 60 * 1000;
let timer = null;
let running = false;

const tick = async () => {
  if (running) return;
  running = true;
  try {
    const { expired, declined } = await BookingService.sweep();
    if (expired || declined) logger.info(`[bookings] expired ${expired} hold(s), auto-declined ${declined} request(s)`);
  } catch (err) {
    logger.error('[bookings] sweep failed:', err.message);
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

module.exports = { start, stop, tick };
