const router = require('express').Router();
const ctrl = require('../controllers/kyc.controller');
const v = require('../validations/kyc.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('vendor_owner'));

/**
 * @swagger
 * /partners/me/kyc/uploads:
 *   post:
 *     tags: [KYC]
 *     summary: Get a private upload URL for one KYC document
 *     description: |
 *       1. Call this for each document with its type and size.
 *       2. `PUT` the raw file bytes to `upload_url` with the returned `headers`. No auth header on the PUT.
 *       3. Send the returned `key` in `documents` on **POST /partners/me/kyc**.
 *
 *       PDF, JPEG, PNG, WebP or HEIC, up to 10 MB. The URL expires in 15 minutes. Documents are **private**:
 *       stored at `kyc/{partner_id}/{doc_type}/{YYYY-MM-DD}/{uuid}.pdf`, never public, and there is no `file_url`.
 *       Ask users to upload the **masked Aadhaar** (first 8 digits hidden) from the UIDAI site / mAadhaar.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [doc_type, content_type, size_bytes]
 *             properties:
 *               doc_type: { type: string, enum: [aadhaar_front, aadhaar_back, pan, gst_certificate, bank_proof] }
 *               content_type: { type: string, enum: [application/pdf, image/jpeg, image/png, image/webp, image/heic] }
 *               size_bytes: { type: integer, example: 245760 }
 *           example: { doc_type: pan, content_type: application/pdf, size_bytes: 245760 }
 *     responses:
 *       201:
 *         description: Upload URL
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/KycUploadTicket' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404:
 *         description: PARTNER_NOT_FOUND
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'You have no partner profile yet', code: PARTNER_NOT_FOUND }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/uploads', v.createUpload, validate, ctrl.createUpload);

/**
 * @swagger
 * /partners/me/kyc:
 *   get:
 *     tags: [KYC]
 *     summary: My KYC status
 *     description: |
 *       `status`: `not_submitted`, `pending` (under review), `approved` or `rejected` (see `rejection_reason`;
 *       `can_submit` is true, fix and submit again). Numbers are masked; documents are listed without links.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: KYC status
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/KycOwn' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [KYC]
 *     summary: Submit KYC for review
 *     description: |
 *       Upload each document first (**POST /partners/me/kyc/uploads**), then send the details with the keys.
 *
 *       Required documents: `aadhaar_front`, `aadhaar_back`, `pan`; plus `gst_certificate` when `gstin` is sent and
 *       `bank_proof` (cancelled cheque / statement) for `payout_method: bank`. Each file is checked: it must be your
 *       upload for that type and really a PDF or image.
 *
 *       Only the last 4 Aadhaar digits are stored. PAN and account number are stored encrypted.
 *       After approval the profile gets the verified badge, and a profile waiting for review (`pending_kyc`) goes live.
 *       Allowed when there is no submission yet or the last one was rejected.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [legal_name, aadhaar_number, pan, payout_method, documents]
 *             properties:
 *               legal_name: { type: string, description: 'Name as on the PAN' }
 *               aadhaar_number: { type: string, description: 'Any 12 digits, as text (spaces / dashes allowed) or a number. Only the last 4 are kept.' }
 *               pan: { type: string, example: ABCPE1234F }
 *               gstin: { type: string, nullable: true, example: 03ABCPE1234F1Z5 }
 *               payout_method: { type: string, enum: [bank, upi] }
 *               bank_account_name: { type: string, description: 'payout_method bank' }
 *               bank_account_number: { type: string, description: 'payout_method bank; 9–18 digits' }
 *               bank_ifsc: { type: string, description: 'payout_method bank', example: HDFC0001234 }
 *               upi_id: { type: string, description: 'payout_method upi', example: 'studio@okhdfcbank' }
 *               documents:
 *                 type: object
 *                 description: doc_type → key from POST /partners/me/kyc/uploads
 *                 properties:
 *                   aadhaar_front: { type: string }
 *                   aadhaar_back: { type: string }
 *                   pan: { type: string }
 *                   gst_certificate: { type: string }
 *                   bank_proof: { type: string }
 *           example:
 *             legal_name: Harpreet Singh
 *             aadhaar_number: '2345 6789 0124'
 *             pan: ABCPS1234F
 *             payout_method: bank
 *             bank_account_name: Harpreet Singh
 *             bank_account_number: '50100123456789'
 *             bank_ifsc: HDFC0001234
 *             documents:
 *               aadhaar_front: 'kyc/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/aadhaar_front/2026-12-17/6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f.jpg'
 *               aadhaar_back: 'kyc/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/aadhaar_back/2026-12-17/7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.jpg'
 *               pan: 'kyc/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/pan/2026-12-17/8b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e.pdf'
 *               bank_proof: 'kyc/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/bank_proof/2026-12-17/9c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f.pdf'
 *     responses:
 *       201:
 *         description: Submitted (status pending)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/KycOwn' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: Not a partner, or PARTNER_SUSPENDED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: KYC_PENDING, KYC_ALREADY_APPROVED or DOCUMENT_REUSED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Your KYC is already under review', code: KYC_PENDING }
 *       422:
 *         description: Validation, or INVALID_DOCUMENTS (missing, not uploaded, not yours, or not a PDF / image)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *             example: { success: false, message: 'Some documents are missing or invalid', code: INVALID_DOCUMENTS, errors: [{ field: documents.pan, message: 'Upload your PAN card' }] }
 *       503:
 *         description: KYC_NOT_CONFIGURED (server has no KYC_ENCRYPTION_KEY yet)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', ctrl.getOwn);
router.post('/', v.submit, validate, ctrl.submit);

module.exports = router;
