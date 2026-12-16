// One-time move of images uploaded before the folder layout ("portfolio-<uuid>.jpg" at the bucket root) into
//   users/{user_id}/profile/{YYYY-MM-DD}/<uuid>.jpg
//   partners/{partner_id}/{portfolio|cover|avatar}/{YYYY-MM-DD}/<uuid>.jpg
// and updates the saved URLs (media.url, users.profile_image). The day is when the row was saved (IST).
// Files still on this server (/files, from before the switch to S3) are moved into the current STORAGE_DRIVER.
//
//   node scripts/organize-storage.js                 dry run: prints what would move
//   node scripts/organize-storage.js --apply         copy + update the database
//   node scripts/organize-storage.js --apply --delete-old   also remove the old flat files
//
// Safe to run again: rows already in the folder layout are skipped.
const fs = require('fs/promises');
const path = require('path');

const env = require('../src/config/env');
const pool = require('../src/config/db');
const StorageService = require('../src/services/storage.service');

const APPLY = process.argv.includes('--apply');
const DELETE_OLD = process.argv.includes('--delete-old');
const LEGACY_RE = /^(portfolio|cover|avatar|profile)-([0-9a-f-]{36})\.(jpg|png|webp|heic)$/;
const IST_OFFSET_MS = 330 * 60 * 1000;
const CONTENT_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };

const istDay = (ts) => new Date(new Date(ts).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const isLocalUrl = (url) => url.startsWith(`${env.publicBaseUrl}/files/`);
const localFile = (key) => path.join(env.storage.localDir, ...key.split('/'));
const newUrl = (key) => (env.storage.driver === 's3' ? `${env.storage.s3.publicBaseUrl}/${key}` : `${env.publicBaseUrl}/files/${key}`);

let s3;
const s3Client = () => {
  if (!s3) {
    const { S3Client } = require('@aws-sdk/client-s3');
    const c = env.storage.s3;
    s3 = new S3Client({
      region: c.region,
      endpoint: c.endpoint,
      forcePathStyle: !!c.endpoint,
      credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
    });
  }
  return s3;
};

// Copies the old object to the new key in the current storage. Returns false when the source is missing.
const copy = async ({ oldUrl, oldKey, key }) => {
  const S3 = require('@aws-sdk/client-s3');
  const bucket = env.storage.s3.bucket;
  const contentType = CONTENT_TYPES[key.split('.').pop()];

  if (isLocalUrl(oldUrl)) {
    let body;
    try {
      body = await fs.readFile(localFile(oldKey));
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
    if (env.storage.driver === 's3') {
      await s3Client().send(new S3.PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    } else {
      await fs.mkdir(path.dirname(localFile(key)), { recursive: true });
      await fs.writeFile(localFile(key), body);
    }
    return true;
  }

  // Source is the bucket (only possible with the s3 driver)
  try {
    await s3Client().send(new S3.CopyObjectCommand({ Bucket: bucket, Key: key, CopySource: `${bucket}/${encodeURIComponent(oldKey)}` }));
  } catch (err) {
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) return false;
    throw err;
  }
  return true;
};

const removeOld = async ({ oldUrl, oldKey }) => {
  if (isLocalUrl(oldUrl)) return fs.rm(localFile(oldKey), { force: true });
  const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
  return s3Client().send(new DeleteObjectCommand({ Bucket: env.storage.s3.bucket, Key: oldKey }));
};

// Every saved image URL that still uses a flat key, with where it should go.
const findLegacy = async () => {
  const { rows: media } = await pool.query('SELECT id, partner_id, kind, url, created_at FROM media');
  const { rows: users } = await pool.query('SELECT id, profile_image AS url, updated_at FROM users WHERE profile_image IS NOT NULL');

  const plan = [];
  const add = (row, folder, ts, table) => {
    const oldKey = StorageService.keyFromUrl(row.url);
    const m = oldKey && LEGACY_RE.exec(oldKey);
    if (!m) return; // outside URL, or already in the folder layout
    plan.push({ table, id: row.id, oldUrl: row.url, oldKey, key: `${folder}/${istDay(ts)}/${m[2]}.${m[3]}` });
  };
  for (const r of media) add(r, `partners/${r.partner_id}/${r.kind}`, r.created_at, 'media');
  for (const r of users) add(r, `users/${r.id}/profile`, r.updated_at, 'users');
  return plan;
};

const main = async () => {
  if (env.storage.driver === 's3' && !env.storage.s3.publicBaseUrl) throw new Error('S3_PUBLIC_BASE_URL is not set');
  const plan = await findLegacy();
  console.log(`${plan.length} image(s) to move${APPLY ? '' : ' (dry run — add --apply to move them)'}`);

  // The same old file can be saved on several rows (e.g. cover reused); copy it once per new key.
  const done = new Map();
  let moved = 0;
  let missing = 0;
  for (const item of plan) {
    console.log(`${item.oldKey}  →  ${item.key}`);
    if (!APPLY) continue;

    if (!done.has(item.key)) done.set(item.key, await copy(item));
    if (!done.get(item.key)) {
      missing += 1;
      console.warn(`  ! source file not found, left as is: ${item.oldUrl}`);
      continue;
    }
    const sql = item.table === 'media' ? 'UPDATE media SET url = $1 WHERE id = $2' : 'UPDATE users SET profile_image = $1 WHERE id = $2';
    await pool.query(sql, [newUrl(item.key), item.id]);
    moved += 1;
  }

  if (APPLY && DELETE_OLD) {
    const movedOld = new Map(plan.filter((p) => done.get(p.key)).map((p) => [p.oldKey, p]));
    for (const item of movedOld.values()) await removeOld(item);
    console.log(`Deleted ${movedOld.size} old file(s)`);
  }
  if (APPLY) console.log(`Moved ${moved}, missing ${missing}`);
};

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
