// Normalises phone numbers to E.164. Launch market is India, so any bare 10-digit number is treated as +91
// (no check on the first digit); numbers already carrying a country code are kept as-is.
const normalizePhone = (raw) => {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  const digits = str.replace(/\D/g, '');

  if (str.startsWith('+') && /^\d{8,15}$/.test(digits)) return `+${digits}`;
  if (/^\d{10}$/.test(digits)) return `+91${digits}`;
  if (/^0\d{10}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91\d{10}$/.test(digits)) return `+${digits}`;
  return null;
};

const normalizeEmail = (raw) => {
  if (!raw) return null;
  return String(raw).trim().toLowerCase();
};

module.exports = { normalizePhone, normalizeEmail };
