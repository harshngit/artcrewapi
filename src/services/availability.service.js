// Which days (and, for studios, which hours) a partner can be booked.
// Today it combines the schedule, blocked days and the clock. Bookings (Phase 3) plug in through busyFromBookings().
const AppError = require('../utils/AppError');
const { todayIst, currentHourIst, addDays, isoWeekday, daysBetween, eachDay } = require('../utils/dates');
const PartnerModel = require('../models/partner.model');
const ScheduleModel = require('../models/schedule.model');

const DEFAULT_DAYS = 30;
const MAX_DAYS = 92;

// Phase 3 hook: { 'YYYY-MM-DD': { full_day: bool, hours: [10, 11] } } from held / confirmed bookings.
const busyFromBookings = async (/* partnerId, from, to */) => ({});

const getAvailability = async (partnerId, { from, to }) => {
  const partner = await PartnerModel.findLiveById(partnerId);
  if (!partner) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });

  const today = todayIst();
  const start = from || today;
  const end = to || addDays(start, DEFAULT_DAYS - 1);
  if (end < start)
    throw new AppError(422, '`to` must be on or after `from`', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'to', message: 'Must be on or after from' }],
    });
  if (daysBetween(start, end) >= MAX_DAYS) {
    throw new AppError(422, `Ask for at most ${MAX_DAYS} days at a time`, {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'to', message: `At most ${MAX_DAYS} days` }],
    });
  }

  const [schedule, blocks, busy] = await Promise.all([
    ScheduleModel.getSchedule(partner.id),
    ScheduleModel.listBlocks(partner.id, start, end),
    busyFromBookings(partner.id, start, end),
  ]);
  const blocked = new Map(blocks.map((b) => [b.date, b.reason]));
  const hourly = partner.type === 'studio';
  const nowHour = currentHourIst();

  const days = eachDay(start, end).map((date) => {
    const day = { date, available: false, reason: null, busy_hours: [] };
    if (date < today) return { ...day, reason: 'past' };
    if (!schedule || !schedule.work_days.includes(isoWeekday(date))) return { ...day, reason: 'not_working' };
    if (blocked.has(date)) return { ...day, reason: 'blocked' };

    const b = busy[date] || { full_day: false, hours: [] };
    if (!hourly) return b.full_day || b.hours.length ? { ...day, reason: 'booked' } : { ...day, available: true };

    // Studios: an hour is busy if booked, or already started today.
    const busyHours = new Set(b.hours);
    if (date === today) for (let h = schedule.open_hour; h <= nowHour; h += 1) busyHours.add(h);
    const hours = [];
    for (let h = schedule.open_hour; h < schedule.close_hour; h += 1) if (busyHours.has(h)) hours.push(h);
    const freeHours = schedule.close_hour - schedule.open_hour - hours.length;
    if (b.full_day || freeHours < (partner.min_hours || 1)) return { ...day, reason: 'booked', busy_hours: hours };
    return { ...day, available: true, busy_hours: hours };
  });

  return {
    partner_id: partner.id,
    type: partner.type,
    booking_unit: hourly ? 'hour' : 'day',
    open_hour: schedule ? schedule.open_hour : null,
    close_hour: schedule ? schedule.close_hour : null,
    min_hours: hourly ? partner.min_hours : null,
    from: start,
    to: end,
    days,
  };
};

module.exports = { getAvailability, DEFAULT_DAYS, MAX_DAYS };
