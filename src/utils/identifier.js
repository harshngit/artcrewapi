// Normalises phone numbers to E.164. Launch market is India, so bare 10-digit
// numbers are treated as +91; numbers already carrying a country code are kept as-is.
const normalizePhone = (raw) => {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  const digits = str.replace(/\D/g, '');

  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  if (str.startsWith('+') && /^\d{8,15}$/.test(digits)) return `+${digits}`;
  return null;
};

const normalizeEmail = (raw) => {
  if (!raw) return null;
  return String(raw).trim().toLowerCase();
};

module.exports = { normalizePhone, normalizeEmail };
