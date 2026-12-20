// Image uploads with pre-signed URLs: the app asks POST /uploads for a URL, PUTs the file straight to it,
// then saves the returned file_url on its profile (cover_url, portfolio, profile_image ...).
//
//   STORAGE_DRIVER=local (default)  files go to UPLOAD_DIR on this server, served at /files/<key>.
//                                    The "pre-signed" URL is PUT /api/v1/uploads/local/<key>?expires=&sig= (HMAC).
//   STORAGE_DRIVER=s3               a real S3 / Cloudflare R2 pre-signed PUT; files served from S3_PUBLIC_BASE_URL (CDN).
// The app code is identical for both.
//
// Keys are folders of ids and IST days, so the bucket can be browsed and cleaned up per user / partner:
//   users/{user_id}/profile/{YYYY-MM-DD}/{uuid}.jpg
//   partners/{partner_id}/{avatar|cover|portfolio}/{YYYY-MM-DD}/{uuid}.jpg
//
// Private files (KYC documents, chat photos) are never public: they get no file_url and are read through short-lived signed
// links only (S3 pre-signed GET, or GET /api/v1/uploads/private/<key>?expires=&sig= with the local driver):
//   kyc/{partner_id}/{doc_type}/{YYYY-MM-DD}/{uuid}.pdf|jpg|...
//   chats/{booking_id}/{YYYY-MM-DD}/{uuid}.jpg
//   galleries/{booking_id}/{folder_id}/{YYYY-MM-DD}/{uuid}.jpg|mp4   delivered photos and videos
//   albums/{booking_id}/{YYYY-MM-DD}/{uuid}.jpg                       album design pages
//   tickets/{author_user_id}/{YYYY-MM-DD}/{uuid}.jpg|pdf              support-ticket attachments
// With S3 they share the bucket; the bucket policy must let the CDN read only users/* and partners/*.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const env = require('../config/env');
const AppError = require('../utils/AppError');
const { todayIst } = require('../utils/dates');

const URL_TTL_SECONDS = 15 * 60;
const KINDS = ['portfolio', 'cover', 'avatar', 'profile', 'reference', 'cms'];
const PARTNER_KINDS = ['portfolio', 'cover', 'avatar'];
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' };
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_RE = new RegExp(
  `^(cms|users/${UUID}/(profile|reference)|partners/${UUID}/(portfolio|cover|avatar))/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(jpg|png|webp|heic)$`
);

const DOC_TYPES = ['aadhaar_front', 'aadhaar_back', 'pan', 'gst_certificate', 'bank_proof'];
const DOC_CONTENT_TYPES = { ...TYPES, 'application/pdf': 'pdf' };
const KYC_KEY_RE = new RegExp(`^kyc/${UUID}/(${DOC_TYPES.join('|')})/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(jpg|png|webp|heic|pdf)$`);
const CHAT_KEY_RE = new RegExp(`^chats/${UUID}/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(jpg|png|webp|heic)$`);
const GALLERY_TYPES = { ...TYPES, 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
const GALLERY_KEY_RE = new RegExp(`^galleries/${UUID}/${UUID}/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(jpg|png|webp|heic|mp4|mov)$`);
const ALBUM_KEY_RE = new RegExp(`^albums/${UUID}/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(jpg|png|webp)$`);
const TICKET_KEY_RE = new RegExp(`^tickets/${UUID}/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(jpg|png|webp|heic|pdf)$`);
const VIEW_TTL_SECONDS = 5 * 60;

const userPrefix = (userId) => `users/${userId}/`;
const partnerPrefix = (partnerId) => `partners/${partnerId}/`;
const kycPrefix = (partnerId, docType) => `kyc/${partnerId}/${docType}/`;
const chatPrefix = (bookingId) => `chats/${bookingId}/`;
const galleryPrefix = (bookingId, folderId) => `galleries/${bookingId}/${folderId}/`;
const albumPrefix = (bookingId) => `albums/${bookingId}/`;
const ticketPrefix = (userId) => `tickets/${userId}/`;
const isPrivateKey = (key) => [KYC_KEY_RE, CHAT_KEY_RE, GALLERY_KEY_RE, ALBUM_KEY_RE, TICKET_KEY_RE].some((re) => re.test(key));
// What a private key may contain: documents can be PDFs, galleries also take videos, the rest images only.
const allowedTypes = (key) => {
  if (KYC_KEY_RE.test(key) || TICKET_KEY_RE.test(key)) return DOC_CONTENT_TYPES;
  if (GALLERY_KEY_RE.test(key)) return GALLERY_TYPES;
  return TYPES;
};
const isVideo = (contentType) => String(contentType).startsWith('video/');
// Gallery photos (full resolution) and videos may be larger than profile images.
const maxBytesFor = (key, contentType) => {
  if (GALLERY_KEY_RE.test(key)) return isVideo(contentType) ? env.storage.galleryMaxVideoBytes : env.storage.galleryMaxImageBytes;
  if (ALBUM_KEY_RE.test(key)) return env.storage.galleryMaxImageBytes;
  return env.storage.maxUploadBytes;
};

// kind 'profile' → the user's folder; partner images → the partner's folder (partnerId required).
const buildKey = ({ kind, userId, partnerId, contentType }) => {
  let folder = `${partnerPrefix(partnerId)}${kind}`;
  if (['profile', 'reference'].includes(kind)) folder = `${userPrefix(userId)}${kind}`;
  if (kind === 'cms') folder = 'cms'; // admin images: category icons, banners
  return `${folder}/${todayIst()}/${crypto.randomUUID()}.${TYPES[contentType]}`;
};

// purpose 'upload' signs a PUT (key + content type), 'view' signs a private GET.
const sign = (key, contentType, expires, purpose = 'upload') =>
  crypto.createHmac('sha256', env.jwt.secret).update(`${purpose}:${key}:${contentType}:${expires}`).digest('hex');

const sigMatches = (expectedHex, given) => {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(given, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const localPath = (key) => path.join(isPrivateKey(key) ? env.storage.privateDir : env.storage.localDir, ...key.split('/'));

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

const assertSize = (sizeBytes, what, max = env.storage.maxUploadBytes) => {
  if (sizeBytes > max) {
    throw new AppError(422, `${what} can be at most ${Math.round(max / 1024 / 1024)} MB`, {
      code: 'FILE_TOO_LARGE',
      errors: [{ field: 'size_bytes', message: 'File is too large' }],
    });
  }
};

// The pre-signed PUT for a key, for either driver.
const presignPut = async ({ key, contentType, sizeBytes }) => {
  if (env.storage.driver === 's3') {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
    return getSignedUrl(
      s3Client(),
      new PutObjectCommand({ Bucket: env.storage.s3.bucket, Key: key, ContentType: contentType, ContentLength: sizeBytes }),
      { expiresIn: URL_TTL_SECONDS }
    );
  }
  const expires = Math.floor(Date.now() / 1000) + URL_TTL_SECONDS;
  return `${env.publicBaseUrl}/api/v1/uploads/local/${key}?expires=${expires}&sig=${sign(key, contentType, expires)}`;
};

// partnerId: the uploader's own partner id; required for partner image kinds (the controller looks it up).
const createUpload = async ({ kind, contentType, sizeBytes, userId, partnerId = null }) => {
  assertSize(sizeBytes, 'Images');
  const key = buildKey({ kind, userId, partnerId, contentType });
  const fileUrl = env.storage.driver === 's3' ? `${env.storage.s3.publicBaseUrl}/${key}` : `${env.publicBaseUrl}/files/${key}`;
  return {
    upload_url: await presignPut({ key, contentType, sizeBytes }),
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    key,
    file_url: fileUrl,
    expires_in: URL_TTL_SECONDS,
  };
};

// A KYC document upload. Returns only the key (no public URL); the app sends the key with POST /partners/me/kyc.
// A chat photo upload: private, viewed by the booking's two parties through signed links.
const createChatUpload = async ({ bookingId, contentType, sizeBytes }) => {
  assertSize(sizeBytes, 'Images');
  const key = `${chatPrefix(bookingId)}${todayIst()}/${crypto.randomUUID()}.${TYPES[contentType]}`;
  return {
    upload_url: await presignPut({ key, contentType, sizeBytes }),
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    key,
    expires_in: URL_TTL_SECONDS,
  };
};

const ticket = async (key, contentType, sizeBytes) => ({
  upload_url: await presignPut({ key, contentType, sizeBytes }),
  method: 'PUT',
  headers: { 'Content-Type': contentType },
  key,
  expires_in: URL_TTL_SECONDS,
});

// A gallery photo / video upload (private), into the gallery folder.
const createGalleryUpload = async ({ bookingId, folderId, contentType, sizeBytes }) => {
  const video = isVideo(contentType);
  assertSize(sizeBytes, video ? 'Videos' : 'Photos', video ? env.storage.galleryMaxVideoBytes : env.storage.galleryMaxImageBytes);
  return ticket(
    `${galleryPrefix(bookingId, folderId)}${todayIst()}/${crypto.randomUUID()}.${GALLERY_TYPES[contentType]}`,
    contentType,
    sizeBytes
  );
};

// A support-ticket attachment (screenshot or PDF), private, in the author's folder.
const createTicketUpload = async ({ userId, contentType, sizeBytes }) => {
  assertSize(sizeBytes, 'Attachments');
  return ticket(`${ticketPrefix(userId)}${todayIst()}/${crypto.randomUUID()}.${DOC_CONTENT_TYPES[contentType]}`, contentType, sizeBytes);
};

// An album design page (private).
const createAlbumUpload = async ({ bookingId, contentType, sizeBytes }) => {
  assertSize(sizeBytes, 'Album pages', env.storage.galleryMaxImageBytes);
  return ticket(`${albumPrefix(bookingId)}${todayIst()}/${crypto.randomUUID()}.${TYPES[contentType]}`, contentType, sizeBytes);
};

// The whole object (face indexing with the local driver). Null when missing.
const readObject = async (key) => {
  if (env.storage.driver === 's3') {
    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    try {
      const res = await s3Client().send(new GetObjectCommand({ Bucket: env.storage.s3.bucket, Key: key }));
      return Buffer.from(await res.Body.transformToByteArray());
    } catch (err) {
      if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }
  try {
    return await fs.readFile(localPath(key));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
};

// Removes a stored object (deleted gallery photos). A missing object is fine.
const deleteObject = async (key) => {
  if (env.storage.driver === 's3') {
    const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
    await s3Client().send(new DeleteObjectCommand({ Bucket: env.storage.s3.bucket, Key: key }));
    return;
  }
  await fs.rm(localPath(key), { force: true });
};

const createPrivateUpload = async ({ partnerId, docType, contentType, sizeBytes }) => {
  assertSize(sizeBytes, 'Documents');
  const key = `${kycPrefix(partnerId, docType)}${todayIst()}/${crypto.randomUUID()}.${DOC_CONTENT_TYPES[contentType]}`;
  return {
    upload_url: await presignPut({ key, contentType, sizeBytes }),
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    key,
    expires_in: URL_TTL_SECONDS,
  };
};

// First bytes of a stored object (to check what it really is), or null when it does not exist.
const readHead = async (key, bytes = 16) => {
  if (env.storage.driver === 's3') {
    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    try {
      const res = await s3Client().send(new GetObjectCommand({ Bucket: env.storage.s3.bucket, Key: key, Range: `bytes=0-${bytes - 1}` }));
      return Buffer.from(await res.Body.transformToByteArray());
    } catch (err) {
      if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }
  let fh;
  try {
    fh = await fs.open(localPath(key), 'r');
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  } finally {
    await fh?.close();
  }
};

// A short-lived link to view one private file. `download`: a file name to save as (attachment) instead of inline.
const privateUrl = async (key, contentType, ttl = VIEW_TTL_SECONDS, { download = null } = {}) => {
  if (env.storage.driver === 's3') {
    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
    return getSignedUrl(
      s3Client(),
      new GetObjectCommand({
        Bucket: env.storage.s3.bucket,
        Key: key,
        ResponseContentType: contentType,
        ResponseContentDisposition: download ? `attachment; filename="${download.replace(/[^\w.-]/g, '_')}"` : 'inline',
        ResponseCacheControl: 'private, no-store',
      }),
      { expiresIn: ttl }
    );
  }
  const expires = Math.floor(Date.now() / 1000) + ttl;
  return `${env.publicBaseUrl}/api/v1/uploads/private/${key}?expires=${expires}&sig=${sign(key, '', expires, 'view')}`;
};

// Handles GET /uploads/private/<key> (local driver only): checks the signed link, returns the file path and type.
const openPrivateLocal = async ({ key, expires, sig }) => {
  const invalid = () => new AppError(403, 'This link is invalid or has expired', { code: 'INVALID_FILE_URL' });
  if (env.storage.driver !== 'local') throw new AppError(404, 'Not found', { code: 'NOT_FOUND' });
  if (!isPrivateKey(key) || !/^\d+$/.test(String(expires)) || Number(expires) < Math.floor(Date.now() / 1000)) throw invalid();
  if (!sigMatches(sign(key, '', expires, 'view'), sig)) throw invalid();
  const ext = key.split('.').pop();
  const all = { ...DOC_CONTENT_TYPES, ...GALLERY_TYPES };
  const contentType = Object.keys(all).find((t) => all[t] === ext);
  return { file: localPath(key), contentType };
};

const LABELS = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/heic': 'HEIC',
  'application/pdf': 'PDF',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
};
// ISO-BMFF files start with a 'ftyp' box; its brand (bytes 8–12) tells HEIF images from QuickTime and MP4 video.
const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heim', 'heis'];

// The real file type from its first bytes (its signature), or null when it is none of the allowed types.
// Only real images (and PDFs, for documents) are stored and served, whatever the file name or declared type says.
const detectType = (buf) => {
  if (buf.length < 12) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('latin1');
    if (HEIC_BRANDS.includes(brand)) return 'image/heic';
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }
  return null;
};

// 422 INVALID_IMAGE naming what the file really is, e.g. "Declared image/png but the file is a JPEG",
// so a client that guesses the type from the file name (see image_picker's re-encoded "scaled_x.png") is obvious.
// `allowed`: the content types this upload may be (images; plus PDF for documents).
const typeMismatch = (declared, found, allowed = TYPES) => {
  const detected = found && allowed[found] ? found : null;
  const names = Object.keys(allowed).map((t) => LABELS[t]);
  return new AppError(
    422,
    detected
      ? `Declared ${declared} but the file is a ${LABELS[detected]}. Send content_type ${detected}.`
      : `Declared ${declared} but the file is not a ${names.slice(0, -1).join(', ')} or ${names.at(-1)} file`,
    { code: 'INVALID_IMAGE', declared_type: declared, detected_type: detected }
  );
};

// Handles PUT /uploads/local/<key> (local driver only). Throws AppError on any problem.
const saveLocal = async ({ key, expires, sig, contentType, body }) => {
  const invalid = () => new AppError(403, 'Upload link is invalid or has expired. Ask for a new one.', { code: 'INVALID_UPLOAD_URL' });
  if (env.storage.driver !== 'local') throw new AppError(404, 'Not found', { code: 'NOT_FOUND' });
  const isPrivate = isPrivateKey(key);
  if (!(isPrivate || KEY_RE.test(key)) || !/^\d+$/.test(String(expires))) throw invalid();
  if (Number(expires) < Math.floor(Date.now() / 1000)) throw invalid();
  if (!sigMatches(sign(key, contentType || '', expires), sig)) throw invalid();

  if (!Buffer.isBuffer(body) || !body.length) throw new AppError(400, 'Empty upload', { code: 'BAD_REQUEST' });
  if (body.length > maxBytesFor(key, contentType)) throw new AppError(413, 'File is too large', { code: 'FILE_TOO_LARGE' });
  const detected = detectType(body);
  if (detected !== contentType) throw typeMismatch(contentType, detected, isPrivate ? allowedTypes(key) : TYPES);

  const file = localPath(key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.writeFile(file, body, { flag: 'wx' }); // never overwrite
  } catch (err) {
    if (err.code === 'EEXIST') throw new AppError(409, 'This upload link was already used', { code: 'ALREADY_UPLOADED' });
    throw err;
  }
  return { key, ...(isPrivate ? {} : { file_url: `${env.publicBaseUrl}/files/${key}` }), size_bytes: body.length };
};

// ─────────────────────────── Ownership of saved URLs ───────────────────────────

// Where our files are served from: the CDN in front of S3, and /files on this server (local driver, or files
// uploaded before the switch to S3).
const storageBases = () =>
  [env.storage.s3.publicBaseUrl, `${env.publicBaseUrl}/files`].filter(Boolean).map((b) => {
    const u = new URL(b);
    return { origin: u.origin, path: u.pathname.replace(/\/$/, '') };
  });

// The object key when the URL points at our storage, otherwise null (an outside URL such as a Google photo).
// URL parsing normalises "a/../b", so a key cannot climb out of a folder.
const keyFromUrl = (url) => {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const base = storageBases().find((b) => b.origin === u.origin && u.pathname.startsWith(`${b.path}/`));
  return base ? decodeURIComponent(u.pathname.slice(base.path.length + 1)) : null;
};

// Rejects URLs of our storage that are outside `prefix` (someone else's folder), so nobody can show another
// user's or partner's photos as their own. URLs in `keep` (already saved on the record) always pass.
const assertOwnUrls = (urls, prefix, { field, indexed = false, keep = [] }) => {
  const errors = [];
  urls.forEach((url, i) => {
    if (!url || keep.includes(url)) return;
    const key = keyFromUrl(url);
    if (key !== null && !key.startsWith(prefix)) {
      errors.push({ field: indexed ? `${field}[${i}]` : field, message: 'This image was not uploaded by you' });
    }
  });
  if (errors.length) throw new AppError(422, 'Use images you uploaded yourself (POST /uploads)', { code: 'FOREIGN_IMAGE', errors });
};

module.exports = {
  createUpload,
  createPrivateUpload,
  saveLocal,
  readHead,
  privateUrl,
  openPrivateLocal,
  detectType,
  typeMismatch,
  kycPrefix,
  chatPrefix,
  createChatUpload,
  createGalleryUpload,
  createAlbumUpload,
  createTicketUpload,
  ticketPrefix,
  readObject,
  deleteObject,
  galleryPrefix,
  albumPrefix,
  isVideo,
  GALLERY_TYPES,
  isPrivateKey,
  DOC_TYPES,
  DOC_CONTENT_TYPES,
  VIEW_TTL_SECONDS,
  keyFromUrl,
  assertOwnUrls,
  userPrefix,
  partnerPrefix,
  KINDS,
  PARTNER_KINDS,
  TYPES,
  KEY_RE,
  URL_TTL_SECONDS,
};
