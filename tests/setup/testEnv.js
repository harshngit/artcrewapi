// Shared by globalSetup (parent process) and setupFiles (each test file):
// points the app at TEST_DATABASE_URL and gives it throwaway secrets, before any src/ module loads.
const crypto = require('crypto');
const os = require('os');
const path = require('path');

require('dotenv').config({ quiet: true });

const applyTestEnv = () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set. Add it to .env (see .env.example) — tests never run against DATABASE_URL.');
  }
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!/test/i.test(dbName)) {
    throw new Error(`TEST_DATABASE_URL must point at a database whose name contains "test" (got "${dbName}"): its schema is dropped.`);
  }

  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = url;
  process.env.DB_SSL = process.env.TEST_DB_SSL || 'false';
  // Fresh random secrets each run; tests never need the real ones.
  process.env.JWT_SECRET = process.env.TEST_JWT_SECRET || crypto.randomBytes(32).toString('hex');
  process.env.OTP_SECRET = process.env.TEST_OTP_SECRET || crypto.randomBytes(32).toString('hex');
  process.env.TEST_JWT_SECRET = process.env.JWT_SECRET;
  process.env.TEST_OTP_SECRET = process.env.OTP_SECRET;
  // Deterministic test behaviour regardless of the developer's .env.
  process.env.BCRYPT_ROUNDS = '4';
  process.env.SIGNUP_PHONE_OTP_REQUIRED = 'true';
  process.env.RESET_CODE_DEV_MODE = 'true';
  process.env.OTP_DEV_MODE = 'true';
  process.env.SWAGGER_ENABLED = 'true';
  process.env.PUBLIC_BASE_URL = 'http://test.local';
  process.env.STORAGE_DRIVER = 'local';
  process.env.UPLOAD_DIR = process.env.TEST_UPLOAD_DIR || path.join(os.tmpdir(), 'artcrew-test-uploads');
  process.env.TEST_UPLOAD_DIR = process.env.UPLOAD_DIR;
  process.env.PRIVATE_UPLOAD_DIR = process.env.TEST_PRIVATE_UPLOAD_DIR || path.join(os.tmpdir(), 'artcrew-test-private');
  process.env.TEST_PRIVATE_UPLOAD_DIR = process.env.PRIVATE_UPLOAD_DIR;
  process.env.KYC_ENCRYPTION_KEY = process.env.TEST_KYC_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
  process.env.TEST_KYC_ENCRYPTION_KEY = process.env.KYC_ENCRYPTION_KEY;
  process.env.UPLOAD_MAX_MB = '1';
  process.env.PAYMENTS_MODE = 'mock';
  process.env.RAZORPAY_WEBHOOK_SECRET = 'test-webhook-secret';
  process.env.PUSH_MODE = 'log';
  process.env.CALLS_MODE = 'mock';
  process.env.FACE_MODE = 'mock';
  for (const k of [
    'MSG91_AUTH_KEY',
    'SMTP_HOST',
    'GOOGLE_CLIENT_IDS',
    'APPLE_CLIENT_IDS',
    'CORS_ORIGINS',
    'ADMIN_PASSWORD',
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
  ])
    process.env[k] = '';
  for (const k of ['BOOKING_ADVANCE_PERCENT', 'COMMISSION_PERCENT', 'BOOKING_HOLD_MINUTES', 'BOOKING_RESPONSE_HOURS'])
    delete process.env[k];
};

module.exports = { applyTestEnv };
