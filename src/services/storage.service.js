// Image uploads with pre-signed URLs: the app asks POST /uploads for a URL, PUTs the file straight to it,
// then saves the returned file_url on its profile (cover_url, portfolio, profile_image ...).
//
//   STORAGE_DRIVER=local (default)  files go to UPLOAD_DIR on this server, served at /files/<key>.
//                                    The "pre-signed" URL is PUT /api/v1/uploads/local/<key>?expires=&sig= (HMAC).
//   STORAGE_DRIVER=s3               a real S3 / Cloudflare R2 pre-signed PUT; files served from S3_PUBLIC_BASE_URL (CDN).
// The app code is identical for both.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const env = require('../config/env');
const AppError = require('../utils/AppError');

const URL_TTL_SECONDS = 15 * 60;
const KINDS = ['portfolio', 'cover', 'avatar', 'profile'];
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' };
const KEY_RE = /^(portfolio|cover|avatar|profile)-[0-9a-f-]{36}\.(jpg|png|webp|heic)$/;

const sign = (key, contentType, expires) =>
  crypto.createHmac('sha256', env.jwt.secret).update(`upload:${key}:${contentType}:${expires}`).digest('hex');

let s3 = null;
const s3Client = () => {
  if (!s3) {
    const { S3Client } = require('@aws-sdk/client-s3');
    const c = env.storage.s3;
    s3 = new S3Client({
      region: c.region,
      endpoint: c.endpoint,
      forcePathStyle: !!c.endpoint,
      credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
      // Newer SDKs otherwise put a CRC32 of the EMPTY presign-time body (x-amz-checksum-crc32=AAAAAA==) into
      // pre-signed PUT URLs, which S3 may compare against the real upload. Only add checksums when S3 requires them.
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  }
  return s3;
};

const createUpload = async ({ kind, contentType, sizeBytes }) => {
  if (sizeBytes > env.storage.maxUploadBytes) {
    throw new AppError(422, `Images can be at most ${Math.round(env.storage.maxUploadBytes / 1024 / 1024)} MB`, {
      code: 'FILE_TOO_LARGE',
      errors: [{ field: 'size_bytes', message: 'File is too large' }],
    });
  }
  const key = `${kind}-${crypto.randomUUID()}.${TYPES[contentType]}`;
  const expires = Math.floor(Date.now() / 1000) + URL_TTL_SECONDS;

  let uploadUrl;
  let fileUrl;
  if (env.storage.driver === 's3') {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
    uploadUrl = await getSignedUrl(
      s3Client(),
      new PutObjectCommand({ Bucket: env.storage.s3.bucket, Key: key, ContentType: contentType, ContentLength: sizeBytes }),
      { expiresIn: URL_TTL_SECONDS }
    );
    fileUrl = `${env.storage.s3.publicBaseUrl}/${key}`;
  } else {
    uploadUrl = `${env.publicBaseUrl}/api/v1/uploads/local/${key}?expires=${expires}&sig=${sign(key, contentType, expires)}`;
    fileUrl = `${env.publicBaseUrl}/files/${key}`;
  }

  return {
    upload_url: uploadUrl,
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    key,
    file_url: fileUrl,
    expires_in: URL_TTL_SECONDS,
  };
};

const LABELS = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/heic': 'HEIC' };

// The real image type from the file's first bytes (its signature), or null when it is none of the allowed types.
// Only real images are stored and served, whatever the file name or declared type says.
const detectType = (buf) => {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'image/heic';
  return null;
};

// 422 INVALID_IMAGE naming what the file really is, e.g. "Declared image/png but the file is a JPEG",
// so a client that guesses the type from the file name (see image_picker's re-encoded "scaled_x.png") is obvious.
const typeMismatch = (declared, detected) =>
  new AppError(
    422,
    detected
      ? `Declared ${declared} but the file is a ${LABELS[detected]}. Send content_type ${detected}.`
      : `Declared ${declared} but the file is not a JPEG, PNG, WebP or HEIC image`,
    { code: 'INVALID_IMAGE', declared_type: declared, detected_type: detected }
  );

// Handles PUT /uploads/local/:key (local driver only). Throws AppError on any problem.
const saveLocal = async ({ key, expires, sig, contentType, body }) => {
  const invalid = () => new AppError(403, 'Upload link is invalid or has expired. Ask for a new one.', { code: 'INVALID_UPLOAD_URL' });
  if (env.storage.driver !== 'local') throw new AppError(404, 'Not found', { code: 'NOT_FOUND' });
  if (!KEY_RE.test(key) || !/^\d+$/.test(String(expires)) || typeof sig !== 'string') throw invalid();
  if (Number(expires) < Math.floor(Date.now() / 1000)) throw invalid();

  const expected = Buffer.from(sign(key, contentType || '', expires), 'hex');
  const given = Buffer.from(sig, 'hex');
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw invalid();

  if (!Buffer.isBuffer(body) || !body.length) throw new AppError(400, 'Empty upload', { code: 'BAD_REQUEST' });
  if (body.length > env.storage.maxUploadBytes) throw new AppError(413, 'File is too large', { code: 'FILE_TOO_LARGE' });
  const detected = detectType(body);
  if (detected !== contentType) throw typeMismatch(contentType, detected);

  await fs.mkdir(env.storage.localDir, { recursive: true });
  try {
    await fs.writeFile(path.join(env.storage.localDir, key), body, { flag: 'wx' }); // never overwrite
  } catch (err) {
    if (err.code === 'EEXIST') throw new AppError(409, 'This upload link was already used', { code: 'ALREADY_UPLOADED' });
    throw err;
  }
  return { key, file_url: `${env.publicBaseUrl}/files/${key}`, size_bytes: body.length };
};

module.exports = { createUpload, saveLocal, detectType, KINDS, TYPES, URL_TTL_SECONDS };
