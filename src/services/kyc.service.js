// Partner KYC: documents upload to private storage, the partner submits details + document keys, an admin
// approves (verified badge; a partner waiting in pending_kyc goes live) or rejects with a reason (partner resubmits).
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const FieldCrypto = require('../utils/fieldCrypto');
const KycModel = require('../models/kyc.model');
const PartnerModel = require('../models/partner.model');
const StorageService = require('./storage.service');
const { requireOwnPartner } = require('./partner.service');
const Notify = require('./notification.service');

const DOC_LABELS = {
  aadhaar_front: 'Aadhaar (front)',
  aadhaar_back: 'Aadhaar (back)',
  pan: 'PAN card',
  gst_certificate: 'GST certificate',
  bank_proof: 'Cancelled cheque or bank statement',
};

// Which documents a submission needs: Aadhaar both sides and PAN always; GST certificate with a GSTIN;
// bank proof for bank payouts.
const requiredDocs = (body) => [
  'aadhaar_front',
  'aadhaar_back',
  'pan',
  ...(body.gstin ? ['gst_certificate'] : []),
  ...(body.payout_method === 'bank' ? ['bank_proof'] : []),
];

const last4 = (v) => String(v).slice(-4);
const mask = (tail, length) => (tail ? `${'X'.repeat(Math.max(length - 4, 0))}${tail}` : null);

// ─────────────────────────── Shapes ───────────────────────────

// What the partner sees: masked numbers, no document links.
const partnerView = async (submission) => {
  if (!submission) {
    return {
      status: 'not_submitted',
      can_submit: true,
      rejection_reason: null,
      submitted_at: null,
      reviewed_at: null,
      details: null,
      documents: [],
    };
  }
  const docs = await KycModel.documentsFor(submission.id);
  return {
    status: submission.status,
    can_submit: submission.status === 'rejected',
    rejection_reason: submission.rejection_reason,
    submitted_at: submission.created_at,
    reviewed_at: submission.reviewed_at,
    details: {
      legal_name: submission.legal_name,
      aadhaar: `XXXX XXXX ${submission.aadhaar_last4}`,
      pan: mask(submission.pan_last4, 10),
      gstin: submission.gstin,
      payout_method: submission.payout_method,
      bank_account_name: submission.bank_account_name,
      bank_account: mask(submission.bank_account_last4, 12),
      bank_ifsc: submission.bank_ifsc,
      upi_id: submission.upi_id,
    },
    documents: docs.map((d) => ({
      doc_type: d.doc_type,
      label: DOC_LABELS[d.doc_type],
      content_type: d.content_type,
      uploaded_at: d.created_at,
    })),
  };
};

// What an admin reviewing sees: full PAN / account number and 5-minute links to each document.
const adminView = async (submission) => {
  const [docs, partner] = await Promise.all([KycModel.documentsFor(submission.id), PartnerModel.findById(submission.partner_id)]);
  return {
    id: submission.id,
    status: submission.status,
    partner: partner && {
      id: partner.id,
      display_name: partner.display_name,
      type: partner.type,
      status: partner.status,
      verified: partner.verified,
    },
    legal_name: submission.legal_name,
    aadhaar: `XXXX XXXX ${submission.aadhaar_last4}`,
    pan: FieldCrypto.decrypt(submission.pan_enc),
    gstin: submission.gstin,
    payout_method: submission.payout_method,
    bank_account_name: submission.bank_account_name,
    bank_account_number: FieldCrypto.decrypt(submission.bank_account_enc),
    bank_ifsc: submission.bank_ifsc,
    upi_id: submission.upi_id,
    rejection_reason: submission.rejection_reason,
    submitted_at: submission.created_at,
    reviewed_at: submission.reviewed_at,
    reviewed_by: submission.reviewed_by,
    documents: await Promise.all(
      docs.map(async (d) => ({
        doc_type: d.doc_type,
        label: DOC_LABELS[d.doc_type],
        content_type: d.content_type,
        key: d.storage_key,
        view_url: await StorageService.privateUrl(d.storage_key, d.content_type),
        uploaded_at: d.created_at,
      }))
    ),
    view_expires_in: StorageService.VIEW_TTL_SECONDS,
  };
};

// ─────────────────────────── Partner ───────────────────────────

const assertNotSuspended = (partner) => {
  if (partner.status === 'suspended') {
    throw new AppError(403, 'Your partner profile is suspended. Please contact support.', { code: 'PARTNER_SUSPENDED' });
  }
};

// A document upload URL inside kyc/{partner_id}/{doc_type}/{day}/.
const createUpload = async (userId, { docType, contentType, sizeBytes }) => {
  const partner = await requireOwnPartner(userId);
  assertNotSuspended(partner);
  return StorageService.createPrivateUpload({ partnerId: partner.id, docType, contentType, sizeBytes });
};

const getOwn = async (userId) => {
  const partner = await requireOwnPartner(userId);
  return partnerView(await KycModel.latestForPartner(partner.id));
};

// Every key must be this partner's upload for that document type, really uploaded, and really a PDF / image.
const checkDocuments = async (partner, body) => {
  const docs = body.documents || {};
  const errors = [];
  const wanted = requiredDocs(body);
  // Extra documents (e.g. a GST certificate without a GSTIN) are kept too.
  const types = [...new Set([...wanted, ...Object.keys(docs).filter((t) => docs[t])])];

  const checked = await Promise.all(
    types.map(async (docType) => {
      const field = `documents.${docType}`;
      const key = docs[docType];
      if (!key) return errors.push({ field, message: `Upload your ${DOC_LABELS[docType]}` });
      if (!StorageService.isPrivateKey(key) || !key.startsWith(StorageService.kycPrefix(partner.id, docType))) {
        return errors.push({
          field,
          message: `Not a ${DOC_LABELS[docType]} you uploaded. Use the key from POST /partners/me/kyc/uploads.`,
        });
      }
      const head = await StorageService.readHead(key);
      if (!head) return errors.push({ field, message: 'File not uploaded yet: PUT it to upload_url first' });
      const contentType = StorageService.detectType(head);
      if (!contentType || !StorageService.DOC_CONTENT_TYPES[contentType]) {
        return errors.push({ field, message: 'The file must be a PDF, JPEG, PNG, WebP or HEIC' });
      }
      return { doc_type: docType, key, content_type: contentType };
    })
  );
  if (errors.length) throw new AppError(422, 'Some documents are missing or invalid', { code: 'INVALID_DOCUMENTS', errors });
  return checked;
};

const submit = async (userId, body, ip) => {
  const partner = await requireOwnPartner(userId);
  assertNotSuspended(partner);
  FieldCrypto.assertConfigured(); // 503 KYC_NOT_CONFIGURED before any file checks

  const latest = await KycModel.latestForPartner(partner.id);
  if (latest?.status === 'pending') throw new AppError(409, 'Your KYC is already under review', { code: 'KYC_PENDING' });
  if (latest?.status === 'approved') {
    throw new AppError(409, 'Your KYC is already approved. Contact support to change your details.', { code: 'KYC_ALREADY_APPROVED' });
  }

  const documents = await checkDocuments(partner, body);
  const isBank = body.payout_method === 'bank';
  const fields = {
    partner_id: partner.id,
    legal_name: body.legal_name,
    aadhaar_last4: last4(body.aadhaar_number), // the full Aadhaar number is never stored
    pan_enc: FieldCrypto.encrypt(body.pan),
    pan_last4: last4(body.pan),
    gstin: body.gstin || null,
    payout_method: body.payout_method,
    bank_account_name: isBank ? body.bank_account_name : null,
    bank_account_enc: isBank ? FieldCrypto.encrypt(body.bank_account_number) : null,
    bank_account_last4: isBank ? last4(body.bank_account_number) : null,
    bank_ifsc: isBank ? body.bank_ifsc : null,
    upi_id: isBank ? null : body.upi_id,
  };

  let submission;
  try {
    submission = await withTransaction(async (db) => {
      const row = await KycModel.create(fields, documents, db);
      await audit(
        {
          actorId: userId,
          action: 'partner.kyc_submitted',
          entity: 'kyc_submission',
          entityId: row.id,
          meta: { partner_id: partner.id, documents: documents.map((d) => d.doc_type) },
          ip,
        },
        db
      );
      return row;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'uq_kyc_open_per_partner') {
      throw new AppError(409, 'Your KYC is already under review', { code: 'KYC_PENDING' });
    }
    if (err.code === '23505' && err.constraint === 'uq_kyc_documents_key') {
      throw new AppError(409, 'A document was already used in an earlier submission. Upload it again.', { code: 'DOCUMENT_REUSED' });
    }
    throw err;
  }
  return partnerView(submission);
};

// ─────────────────────────── Admin ───────────────────────────

const requireSubmission = async (id, db, opts) => {
  const submission = await KycModel.findById(id, db, opts);
  if (!submission) throw new AppError(404, 'KYC submission not found', { code: 'NOT_FOUND' });
  return submission;
};

const assertPending = (submission) => {
  if (submission.status !== 'pending') {
    throw new AppError(409, `This KYC is already ${submission.status}`, { code: 'KYC_NOT_PENDING', status: submission.status });
  }
};

// Viewing documents and full numbers is audit-logged.
const adminDetail = async (id, actorId, ip) => {
  const submission = await requireSubmission(id);
  await audit({
    actorId,
    action: 'admin.kyc_viewed',
    entity: 'kyc_submission',
    entityId: id,
    meta: { partner_id: submission.partner_id },
    ip,
  });
  return adminView(submission);
};

const notifyPartner = async (submission, message) => {
  const partner = await PartnerModel.findById(submission.partner_id);
  if (partner) await Notify.notify([partner.user_id], { ...message, data: { screen: 'kyc' } });
};

const approve = async (id, actorId, ip) => {
  const submission = await withTransaction(async (db) => {
    const current = await requireSubmission(id, db, { forUpdate: true });
    assertPending(current);
    const partner = await PartnerModel.findById(current.partner_id, db);
    const row = await KycModel.review(id, { status: 'approved', reviewerId: actorId }, db);
    const goesLive = partner.status === 'pending_kyc';
    await PartnerModel.setStatus(partner.id, { verified: true, status: goesLive ? 'live' : undefined }, db);
    await audit(
      {
        actorId,
        action: 'admin.kyc_approved',
        entity: 'kyc_submission',
        entityId: id,
        meta: { partner_id: partner.id, partner_status: goesLive ? { from: 'pending_kyc', to: 'live' } : partner.status },
        ip,
      },
      db
    );
    return row;
  });
  await notifyPartner(submission, {
    type: 'kyc_approved',
    title: 'You are verified',
    body: 'Your KYC is approved. Your profile now shows the verified badge.',
  });
  return adminView(submission);
};

const reject = async (id, reason, actorId, ip) => {
  const submission = await withTransaction(async (db) => {
    const current = await requireSubmission(id, db, { forUpdate: true });
    assertPending(current);
    const row = await KycModel.review(id, { status: 'rejected', reviewerId: actorId, reason }, db);
    await audit(
      {
        actorId,
        action: 'admin.kyc_rejected',
        entity: 'kyc_submission',
        entityId: id,
        meta: { partner_id: current.partner_id, reason },
        ip,
      },
      db
    );
    return row;
  });
  await notifyPartner(submission, {
    type: 'kyc_rejected',
    title: 'KYC needs changes',
    body: `Your verification was not approved: ${reason}. Fix it and submit again.`,
  });
  return adminView(submission);
};

module.exports = { DOC_LABELS, requiredDocs, createUpload, getOwn, submit, adminDetail, approve, reject };
