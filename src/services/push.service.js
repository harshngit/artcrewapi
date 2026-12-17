// Push notifications through Firebase Cloud Messaging (HTTP v1 API), called directly: a service-account JWT is
// exchanged for a 1-hour OAuth token, then one request per device token.
//   PUSH_MODE=fcm  real pushes · log  printed only (development) · off  nothing
// Never throws: a push is best effort and never breaks the action that caused it. Device tokens that FCM reports
// as gone (app uninstalled, token rotated) are deleted.
const fs = require('fs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const pool = require('../config/db');
const logger = require('../utils/logger');

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

// Tests read what would have been sent (PUSH_MODE=log).
const sentLog = [];

let account = null;
const serviceAccount = () => {
  if (!account) {
    account = JSON.parse(fs.readFileSync(env.push.serviceAccountFile, 'utf8'));
    if (!account.project_id || !account.client_email || !account.private_key) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_FILE is not a Firebase service-account key');
    }
  }
  return account;
};

let cached = { token: null, exp: 0 };
const accessToken = async () => {
  if (cached.token && cached.exp - 60 > Date.now() / 1000) return cached.token;
  const sa = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign({ iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }, sa.private_key, {
    algorithm: 'RS256',
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`FCM auth failed: ${body.error_description || body.error || res.status}`);
  cached = { token: body.access_token, exp: now + body.expires_in };
  return cached.token;
};

// FCM data values must be strings.
const stringData = (data) => Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, v == null ? '' : String(v)]));

const sendOne = async (token, { title, body, data }) => {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${serviceAccount().project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        notification: { title, body },
        data: stringData(data),
        android: { priority: 'high', notification: { sound: 'default' } },
        apns: { payload: { aps: { sound: 'default' } } },
      },
    }),
  });
  if (res.ok) return 'sent';
  const err = (await res.json().catch(() => ({}))).error || {};
  const code = (err.details || []).map((d) => d.errorCode).find(Boolean) || err.status;
  // The token no longer belongs to an installed app.
  if (res.status === 404 || code === 'UNREGISTERED' || (code === 'INVALID_ARGUMENT' && /token/i.test(err.message || ''))) return 'gone';
  throw new Error(`FCM ${res.status} ${code || ''}: ${err.message || ''}`);
};

// Sends one push to every device of the given users. Resolves when done; never rejects.
const sendToUsers = async (userIds, message) => {
  if (env.push.mode === 'off' || !userIds.length) return;
  try {
    const { rows } = await pool.query('SELECT id, user_id, fcm_token FROM devices WHERE user_id = ANY($1::uuid[])', [userIds]);
    if (env.push.mode === 'log') {
      for (const r of rows) sentLog.push({ user_id: r.user_id, token: r.fcm_token, ...message });
      if (rows.length) logger.info(`[push] (log) "${message.title}" → ${rows.length} device(s)`);
      return;
    }
    await Promise.all(
      rows.map(async (r) => {
        try {
          if ((await sendOne(r.fcm_token, message)) === 'gone') await pool.query('DELETE FROM devices WHERE id = $1', [r.id]);
        } catch (err) {
          logger.error('[push] send failed:', err.message);
        }
      })
    );
  } catch (err) {
    logger.error('[push] failed:', err.message);
  }
};

module.exports = { sendToUsers, sentLog };
