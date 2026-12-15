const fs = require('fs');
const path = require('path');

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

// true/false env flag with a default when unset or empty.
const bool = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  return value === 'true';
};

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';
const isTest = nodeEnv === 'test';
const port = int(process.env.PORT, 5000);

const env = {
  nodeEnv,
  isProd,
  isTest,
  port,

  swagger: {
    // Off in production unless explicitly enabled (and then basic-auth protected).
    enabled: bool(process.env.SWAGGER_ENABLED, !isProd),
    servers: list(process.env.SWAGGER_SERVERS),
    user: process.env.SWAGGER_USER || '',
    password: process.env.SWAGGER_PASSWORD || '',
  },

  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    refreshTtlDays: int(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
  },

  bcryptRounds: int(process.env.BCRYPT_ROUNDS, 12),

  auth: {
    otpLoginEnabled: bool(process.env.AUTH_OTP_LOGIN_ENABLED, false),
    socialEnabled: bool(process.env.AUTH_SOCIAL_ENABLED, false),
  },

  otp: {
    secret: process.env.OTP_SECRET,
    expiryMinutes: int(process.env.OTP_EXPIRY_MINUTES, 5),
    maxAttempts: int(process.env.OTP_MAX_ATTEMPTS, 5),
    resendSeconds: int(process.env.OTP_RESEND_SECONDS, 30),
    maxPerHour: int(process.env.OTP_MAX_PER_HOUR, 5),
    // Never honoured in production, whatever the env var says.
    devMode: process.env.OTP_DEV_MODE === 'true' && !isProd,
  },

  reset: {
    // Returns the reset code in the API response. Defaults on outside production; startup fails if on in production.
    devMode: bool(process.env.RESET_CODE_DEV_MODE, !isProd),
    expiryMinutes: int(process.env.RESET_CODE_EXPIRY_MINUTES, 10),
    maxAttempts: int(process.env.RESET_CODE_MAX_ATTEMPTS, 5),
    resendSeconds: int(process.env.RESET_CODE_RESEND_SECONDS, 60),
    maxPerHour: int(process.env.RESET_CODE_MAX_PER_HOUR, 5),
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

// ─────────────────────────── Startup checks ───────────────────────────

const PLACEHOLDER_SECRETS = new Set(['change-me', 'change-me-too', 'changeme', 'secret', 'your-secret']);

// Any value written in .env.example counts as a placeholder, so a copied-but-unedited .env refuses to start.
const examplePlaceholders = () => {
  const file = path.join(__dirname, '..', '..', '.env.example');
  if (!fs.existsSync(file)) return new Set();
  const values = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*[A-Z0-9_]+\s*=\s*(.*)$/))
    .filter(Boolean)
    .map((m) => m[1].trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
  return new Set(values);
};

const assertStrongSecret = (name, value, fromExample) => {
  if (!value) throw new Error(`${name} is not set — copy .env.example to .env and set a random value`);
  if (value.length < 32) throw new Error(`${name} must be at least 32 characters (use: openssl rand -hex 32)`);
  if (PLACEHOLDER_SECRETS.has(value.toLowerCase()) || fromExample.has(value)) {
    throw new Error(`${name} is still a placeholder — replace it with a random value (openssl rand -hex 32)`);
  }
};

const validateEnv = (e) => {
  const fromExample = examplePlaceholders();
  assertStrongSecret('JWT_SECRET', e.jwt.secret, fromExample);
  assertStrongSecret('OTP_SECRET', e.otp.secret, fromExample);

  if (e.isProd && e.reset.devMode) {
    throw new Error('RESET_CODE_DEV_MODE must be false in production');
  }
  if (e.isProd && e.swagger.enabled && (!e.swagger.user || !e.swagger.password)) {
    throw new Error('SWAGGER_ENABLED in production requires SWAGGER_USER and SWAGGER_PASSWORD');
  }
};

validateEnv(env);

module.exports = env;
module.exports.validateEnv = validateEnv;
