// Request validation for partner KYC and admin KYC review.
const { body, param, query } = require('express-validator');
const { DOC_TYPES, DOC_CONTENT_TYPES } = require('../services/storage.service');

const KYC_STATUSES = ['pending', 'approved', 'rejected'];
const PAYOUT_METHODS = ['bank', 'upi'];

// Any 12 digits (no checksum or first-digit check). Spaces / dashes are removed first.
const isAadhaar = (v) => /^\d{12}$/.test(String(v));

const upper = (v) => (typeof v === 'string' ? v.replace(/[\s-]/g, '').toUpperCase() : v);
const digitsOnly = (v) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v);

const bankOnly = (field) => body(field).if(body('payout_method').equals('bank'));

const createUpload = [
  body('doc_type')
    .isIn(DOC_TYPES)
    .withMessage(`doc_type must be one of ${DOC_TYPES.join(', ')}`),
  body('content_type')
    .isIn(Object.keys(DOC_CONTENT_TYPES))
    .withMessage(`content_type must be one of ${Object.keys(DOC_CONTENT_TYPES).join(', ')}`),
  body('size_bytes').isInt({ min: 1 }).withMessage('size_bytes must be the file size in bytes').toInt(),
];

const submit = [
  body('legal_name')
    .isString()
    .withMessage('legal_name is required')
    .bail()
    .trim()
    .isLength({ min: 2, max: 120 })
    .withMessage('legal_name must be your name as on the PAN (2–120 characters)'),
  // Accepted as text or as a JSON number (apps often parse the numeric field into an int).
  body('aadhaar_number')
    .customSanitizer((v) => digitsOnly(typeof v === 'number' ? String(v) : v))
    .custom(isAadhaar)
    .withMessage('aadhaar_number must be 12 digits'),
  body('pan')
    .customSanitizer(upper)
    .matches(/^[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]$/)
    .withMessage('pan must be a valid PAN, e.g. ABCPE1234F'),
  body('gstin')
    .optional({ values: 'falsy' })
    .customSanitizer(upper)
    .matches(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
    .withMessage('gstin must be a valid 15-character GSTIN'),
  body('payout_method')
    .isIn(PAYOUT_METHODS)
    .withMessage(`payout_method must be one of ${PAYOUT_METHODS.join(', ')}`),
  bankOnly('bank_account_name')
    .isString()
    .withMessage('bank_account_name is required for bank payouts')
    .bail()
    .trim()
    .isLength({ min: 2, max: 120 })
    .withMessage('bank_account_name must be 2–120 characters'),
  bankOnly('bank_account_number')
    .customSanitizer(digitsOnly)
    .matches(/^\d{9,18}$/)
    .withMessage('bank_account_number must be 9–18 digits'),
  bankOnly('bank_ifsc')
    .customSanitizer(upper)
    .matches(/^[A-Z]{4}0[A-Z0-9]{6}$/)
    .withMessage('bank_ifsc must be a valid IFSC, e.g. HDFC0001234'),
  body('upi_id')
    .if(body('payout_method').equals('upi'))
    .isString()
    .bail()
    .trim()
    .matches(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/)
    .withMessage('upi_id must be a valid UPI ID, e.g. name@okhdfcbank'),
  body('documents').isObject().withMessage('documents must map each doc_type to its uploaded key'),
  body('documents')
    .custom((docs) => Object.keys(docs).every((k) => DOC_TYPES.includes(k)))
    .withMessage(`documents keys must be from ${DOC_TYPES.join(', ')}`),
  ...DOC_TYPES.map((t) =>
    body(`documents.${t}`).optional().isString().isLength({ max: 300 }).withMessage(`documents.${t} must be an upload key`)
  ),
];

const id = [param('id').isUUID().withMessage('id must be a UUID')];

const adminList = [
  query('status')
    .optional()
    .isIn(KYC_STATUSES)
    .withMessage(`status must be one of ${KYC_STATUSES.join(', ')}`),
  query('q').optional().isString().isLength({ max: 120 }),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
];

const reject = [
  ...id,
  body('reason')
    .isString()
    .withMessage('reason is required: tell the partner what to fix')
    .bail()
    .trim()
    .isLength({ min: 5, max: 500 })
    .withMessage('reason must be 5–500 characters'),
];

module.exports = { KYC_STATUSES, PAYOUT_METHODS, isAadhaar, createUpload, submit, id, adminList, reject };
