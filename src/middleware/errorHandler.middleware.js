const AppError = require('../utils/AppError');
const env = require('../config/env');

const notFound = (req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}`, code: 'NOT_FOUND' });
};

// Unique indexes whose violation means a specific, user-facing conflict (e.g. a concurrent signup race).
const UNIQUE_CONFLICTS = {
  uq_users_email: { code: 'EMAIL_TAKEN', message: 'This email is already registered' },
  uq_users_phone: { code: 'PHONE_TAKEN', message: 'This phone number is already registered' },
  uq_partners_handle: { code: 'HANDLE_TAKEN', message: 'This Instagram handle is already used by another partner' },
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ success: false, message: err.message, code: err.code, ...(err.extra || {}) });
  }

  // Malformed JSON body
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON body', code: 'BAD_REQUEST' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'Request body is too large', code: 'FILE_TOO_LARGE' });
  }

  // Postgres constraint errors that slipped past validation
  if (err.code === '23505') {
    const known = UNIQUE_CONFLICTS[err.constraint];
    if (known) return res.status(409).json({ success: false, ...known, message: known.message });
    return res.status(409).json({ success: false, message: 'A record with this value already exists', code: 'CONFLICT' });
  }
  if (err.code === '23503') {
    return res.status(422).json({ success: false, message: 'Referenced record does not exist', code: 'VALIDATION_ERROR' });
  }
  if (err.code === '22P02') {
    return res.status(400).json({ success: false, message: 'Invalid identifier format', code: 'BAD_REQUEST' });
  }

  console.error('❌ Unhandled error:', err);
  return res.status(500).json({
    success: false,
    message: 'Internal server error',
    code: 'SERVER_ERROR',
    ...(env.isProd ? {} : { error: err.message }),
  });
};

module.exports = { notFound, errorHandler };
