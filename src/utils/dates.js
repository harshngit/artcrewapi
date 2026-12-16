// Calendar-day helpers. All dates are 'YYYY-MM-DD' strings in IST (Asia/Kolkata, UTC+5:30, no DST).
const IST_OFFSET_MS = 330 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const nowIst = () => new Date(Date.now() + IST_OFFSET_MS); // read with getUTC*()

const todayIst = () => nowIst().toISOString().slice(0, 10);

const currentHourIst = () => nowIst().getUTCHours();

const isValidDate = (s) => {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const addDays = (s, n) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// 1 = Monday … 7 = Sunday (Dart DateTime.weekday).
const isoWeekday = (s) => {
  const day = new Date(`${s}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
};

const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000);

const eachDay = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

module.exports = { todayIst, currentHourIst, isValidDate, addDays, isoWeekday, daysBetween, eachDay };
