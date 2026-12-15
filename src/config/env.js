require('dotenv').config({ quiet: true });

const list = (value) =>
  (value || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

const int = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
};

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: int(process.env.PORT, 5000),

  apiBaseUrl: (process.env.API_BASE_URL || `http://localhost:${int(process.env.PORT, 5000)}`).replace(/\/+$/, ''),
  apiProdUrl: (process.env.API_PROD_URL || '').replace(/\/+$/, ''),
  swaggerEnabled: process.env.SWAGGER_ENABLED
    ? process.env.SWAGGER_ENABLED === 'true'
    : process.env.NODE_ENV !== 'production',

  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    refreshTtlDays: int(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
  },

  otp: {
    secret: process.env.OTP_SECRET || process.env.JWT_SECRET,
    expiryMinutes: int(process.env.OTP_EXPIRY_MINUTES, 5),
    maxAttempts: int(process.env.OTP_MAX_ATTEMPTS, 5),
    resendSeconds: int(process.env.OTP_RESEND_SECONDS, 30),
    maxPerHour: int(process.env.OTP_MAX_PER_HOUR, 5),
    // Never honoured in production, whatever the env var says.
    devMode: process.env.OTP_DEV_MODE === 'true' && process.env.NODE_ENV !== 'production',
  },

  msg91: {
    authKey: process.env.MSG91_AUTH_KEY,
    otpTemplateId: process.env.MSG91_OTP_TEMPLATE_ID,
  },

  smtp: {
    host: process.env.SMTP_HOST,
    port: int(process.env.SMTP_PORT, 587),
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.MAIL_FROM || 'ArtCrew <no-reply@artcrew.in>',
  },

  google: { clientIds: list(process.env.GOOGLE_CLIENT_IDS) },
  apple: { clientIds: list(process.env.APPLE_CLIENT_IDS) },

  corsOrigins: list(process.env.CORS_ORIGINS),
};

if (!env.jwt.secret) {
  throw new Error('JWT_SECRET is not set — copy .env.example to .env and fill it in');
}

module.exports = env;
