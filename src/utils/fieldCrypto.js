// AES-256-GCM for single sensitive DB fields (PAN, bank account number). Stored as "v1:<iv>:<tag>:<data>" (base64).
// GCM also authenticates: a tampered value fails to decrypt instead of returning garbage.
const crypto = require('crypto');
const env = require('../config/env');
const AppError = require('./AppError');

const isConfigured = () => !!env.kyc.encryptionKey;

const assertConfigured = () => {
  if (!isConfigured()) {
    throw new AppError(503, 'KYC is not available yet. Please try again later.', { code: 'KYC_NOT_CONFIGURED' });
  }
};

const key = () => {
  assertConfigured();
  return Buffer.from(env.kyc.encryptionKey, 'hex');
};

const encrypt = (plain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
};

const decrypt = (stored) => {
  if (!stored) return null;
  const [version, iv, tag, data] = stored.split(':');
  if (version !== 'v1') throw new Error(`Unknown encrypted field version: ${version}`);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
};

module.exports = { encrypt, decrypt, isConfigured, assertConfigured };
