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
// SMS can only be sent once an SMS provider (MSG91) is configured.
const smsConfigured = !!(process.env.MSG91_AUTH_KEY && process.env.MSG91_OTP_TEMPLATE_ID);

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

  // Absolute URL of this server as clients reach it (no trailing slash). Used for locally stored file URLs.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),

  sms: { configured: smsConfigured },

  auth: {
    // Whether POST /auth/register requires a verification_token from POST /auth/otp/verify.
    // Default: on exactly when SMS is configured. With no SMS provider, sign-up is email/phone + password and the
    // phone stays unverified. Login (email or phone + password) works either way.
    signupPhoneOtpRequired: bool(process.env.SIGNUP_PHONE_OTP_REQUIRED, smsConfigured),
  },

  storage: {
    driver: process.env.STORAGE_DRIVER || 'local', // local | s3
    localDir: path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads')),
    // Private files (KYC documents) with STORAGE_DRIVER=local. Never served by /files; only through signed links.
    privateDir: path.resolve(process.env.PRIVATE_UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads-private')),
    maxUploadBytes: int(process.env.UPLOAD_MAX_MB, 10) * 1024 * 1024,
    // Delivered gallery files: full-resolution photos and videos.
    galleryMaxImageBytes: int(process.env.GALLERY_MAX_IMAGE_MB, 50) * 1024 * 1024,
    galleryMaxVideoBytes: int(process.env.GALLERY_MAX_VIDEO_MB, 2048) * 1024 * 1024,
    s3: {
      bucket: process.env.S3_BUCKET,
      region: process.env.S3_REGION || 'auto',
      endpoint: process.env.S3_ENDPOINT || undefined, // set for Cloudflare R2 / MinIO
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
      publicBaseUrl: (process.env.S3_PUBLIC_BASE_URL || '').replace(/\/+$/, ''), // CDN / public bucket URL
    },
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

  // Payment gateway for booking advances.
  //   razorpay → real Razorpay orders (needs RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET)
  //   mock     → no money moves; POST /payments/mock/pay completes a payment (for testing the app before keys exist)
  //   off      → bookings cannot be paid (503)
  // Default: razorpay when keys are set; otherwise mock in development, off in production (set PAYMENTS_MODE=mock
  // explicitly to test on a production server).
  payments: {
    mode:
      process.env.PAYMENTS_MODE || (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? 'razorpay' : isProd ? 'off' : 'mock'),
    razorpay: {
      keyId: process.env.RAZORPAY_KEY_ID || '',
      keySecret: process.env.RAZORPAY_KEY_SECRET || '',
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
    },
    businessName: process.env.PAYMENTS_BUSINESS_NAME || 'Art Crew',
    businessAddress: process.env.BUSINESS_ADDRESS || '',
    businessGstin: process.env.BUSINESS_GSTIN || '',
    businessEmail: process.env.BUSINESS_EMAIL || '',
  },

  booking: {
    advancePercent: int(process.env.BOOKING_ADVANCE_PERCENT, 30),
    commissionPercent: Number(process.env.COMMISSION_PERCENT || 10),
    holdMinutes: int(process.env.BOOKING_HOLD_MINUTES, 10),
    responseHours: int(process.env.BOOKING_RESPONSE_HOURS, 24),
    maxDaysAhead: int(process.env.BOOKING_MAX_DAYS_AHEAD, 365),
    // Client cancels after paying: 100% back ≥ fullDays before the shoot, partialPercent ≥ partialHours, else nothing.
    refund: {
      fullDays: int(process.env.CANCEL_REFUND_FULL_DAYS, 7),
      partialHours: int(process.env.CANCEL_REFUND_PARTIAL_HOURS, 48),
      partialPercent: int(process.env.CANCEL_REFUND_PARTIAL_PERCENT, 50),
    },
  },

  // Encrypts PAN and bank account numbers in the database: 64 hex characters (openssl rand -hex 32).
  // KEEP A BACKUP — if this key is lost, stored PAN / account numbers cannot be read again.
  // Unset: the app still runs, but KYC submissions are refused (503 KYC_NOT_CONFIGURED).
  kyc: { encryptionKey: process.env.KYC_ENCRYPTION_KEY || '' },

  // Push notifications (Firebase Cloud Messaging, HTTP v1).
  //   fcm → real pushes (needs FIREBASE_SERVICE_ACCOUNT_FILE: the service-account JSON downloaded from Firebase)
  //   log → printed to the log only (development) · off → nothing
  // In-app notifications (GET /notifications) work in every mode.
  push: {
    mode: process.env.PUSH_MODE || (process.env.FIREBASE_SERVICE_ACCOUNT_FILE ? 'fcm' : isProd ? 'off' : 'log'),
    serviceAccountFile: process.env.FIREBASE_SERVICE_ACCOUNT_FILE || '',
  },

  // Face search in galleries ("find my photos" from a selfie).
  //   rekognition → AWS Rekognition (same AWS keys as S3; region S3_REGION or FACE_REGION)
  //   mock → pretends every indexed photo matches (testing) · off → face search unavailable (503)
  face: {
    mode: process.env.FACE_MODE || (isProd ? 'off' : 'mock'),
    region: process.env.FACE_REGION || process.env.S3_REGION || 'ap-south-1',
    matchThreshold: Number(process.env.FACE_MATCH_THRESHOLD || 90), // % similarity
    galleryDays: int(process.env.GALLERY_DEFAULT_DAYS, 365), // a published gallery stays online this long by default
  },

  // Masked calls between client and partner.
  //   exotel → real calls through an ExoPhone · mock → pretends to connect (testing) · off → 503
  calls: {
    mode: process.env.CALLS_MODE || (process.env.EXOTEL_SID && process.env.EXOTEL_API_KEY ? 'exotel' : isProd ? 'off' : 'mock'),
    exotel: {
      sid: process.env.EXOTEL_SID || '',
      apiKey: process.env.EXOTEL_API_KEY || '',
      apiToken: process.env.EXOTEL_API_TOKEN || '',
      callerId: process.env.EXOTEL_CALLER_ID || '', // the ExoPhone both sides see
      subdomain: process.env.EXOTEL_SUBDOMAIN || 'api.exotel.com', // api.in.exotel.com for the Mumbai cluster
    },
    maxMinutes: int(process.env.CALL_MAX_MINUTES, 30),
  },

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
  if (e.payments) {
    if (!['razorpay', 'mock', 'off'].includes(e.payments.mode)) throw new Error("PAYMENTS_MODE must be 'razorpay', 'mock' or 'off'");
    if (e.payments.mode === 'razorpay' && (!e.payments.razorpay.keyId || !e.payments.razorpay.keySecret)) {
      throw new Error('PAYMENTS_MODE=razorpay needs RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
    }
  }
  if (e.kyc && e.kyc.encryptionKey && !/^[0-9a-f]{64}$/i.test(e.kyc.encryptionKey)) {
    throw new Error('KYC_ENCRYPTION_KEY must be 64 hex characters (openssl rand -hex 32)');
  }
  if (e.push) {
    if (!['fcm', 'log', 'off'].includes(e.push.mode)) throw new Error("PUSH_MODE must be 'fcm', 'log' or 'off'");
    if (e.push.mode === 'fcm' && !e.push.serviceAccountFile) throw new Error('PUSH_MODE=fcm needs FIREBASE_SERVICE_ACCOUNT_FILE');
  }
  if (e.face) {
    if (!['rekognition', 'mock', 'off'].includes(e.face.mode)) throw new Error("FACE_MODE must be 'rekognition', 'mock' or 'off'");
    if (e.face.mode === 'rekognition' && !(e.storage.s3.accessKeyId && e.storage.s3.secretAccessKey)) {
      throw new Error('FACE_MODE=rekognition needs the AWS keys (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY)');
    }
  }
  if (e.calls) {
    if (!['exotel', 'mock', 'off'].includes(e.calls.mode)) throw new Error("CALLS_MODE must be 'exotel', 'mock' or 'off'");
    const x = e.calls.exotel;
    if (e.calls.mode === 'exotel' && !(x.sid && x.apiKey && x.apiToken && x.callerId)) {
      throw new Error('CALLS_MODE=exotel needs EXOTEL_SID, EXOTEL_API_KEY, EXOTEL_API_TOKEN and EXOTEL_CALLER_ID');
    }
  }
  if (e.storage && !['local', 's3'].includes(e.storage.driver)) {
    throw new Error("STORAGE_DRIVER must be 'local' or 's3'");
  }
  if (e.storage && e.storage.driver === 's3') {
    const s3 = e.storage.s3;
    const vars = {
      bucket: 'S3_BUCKET',
      accessKeyId: 'S3_ACCESS_KEY_ID',
      secretAccessKey: 'S3_SECRET_ACCESS_KEY',
      publicBaseUrl: 'S3_PUBLIC_BASE_URL',
    };
    const missing = Object.keys(vars).filter((k) => !s3[k]);
    if (missing.length) throw new Error(`STORAGE_DRIVER=s3 needs ${missing.map((k) => vars[k]).join(', ')}`);
  }
};

validateEnv(env);

module.exports = env;
module.exports.validateEnv = validateEnv;
