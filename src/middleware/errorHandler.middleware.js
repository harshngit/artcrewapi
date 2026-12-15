const AppError = require('../utils/AppError');
const env = require('../config/env');

const notFound = (req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ success: false, message: err.message, ...(err.extra || {}) });
  }

  // Malformed JSON body
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON body' });
  }

  // Postgres constraint errors that slipped past validation
  if (err.code === '23505') {
    return res.status(409).json({ success: false, message: 'A record with this value already exists' });
  }
  if (err.code === '23503') {
    return res.status(422).json({ success: false, message: 'Referenced record does not exist' });
  }
  if (err.code === '22P02') {
    return res.status(400).json({ success: false, message: 'Invalid identifier format' });
  }

  console.error('❌ Unhandled error:', err);
  return res.status(500).json({
    success: false,
    message: 'Internal server error',
    ...(env.isProd ? {} : { error: err.message }),
  });
};

module.exports = { notFound, errorHandler };
