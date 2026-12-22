// Phase 4: partner KYC — private document uploads, submit, admin review.
const fs = require('fs');
const path = require('path');
const env = require('../src/config/env');
const { isAadhaar } = require('../src/validations/kyc.validation');
const { todayIst } = require('../src/utils/dates');
const { api, pool, createUser, loginSession } = require('./helpers');

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(60, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
// A number with a valid Verhoeff check digit.
const AADHAAR = [...Array(10).keys()].map((d) => `23456789012${d}`).find(isAadhaar);
const PAN = 'ABCPS1234F';
const ACCOUNT = '50100123456789';

const localPath = (url) => url.replace(env.publicBaseUrl, '');

const partnerSession = async (status = 'pending_kyc') => {
  const { user, partner } = await createUser('vendor_owner');
  await pool.query('UPDATE partners SET status = $2 WHERE id = $1', [partner.id, status]);
  return { partner, headers: (await loginSession(user)).headers };
};

const staff = async (role) => (await loginSession((await createUser(role)).user)).headers;

// Ticket → PUT → key.
const upload = async (headers, docType, body = PDF, contentType = 'application/pdf') => {
  const t = await api
    .post('/partners/me/kyc/uploads')
    .set(headers)
    .send({ doc_type: docType, content_type: contentType, size_bytes: body.length });
  expect(t.status).toBe(201);
  const put = await api.raw().put(localPath(t.body.data.upload_url)).set('Content-Type', contentType).send(body);
  expect(put.status).toBe(200);
  return t.body.data.key;
};

const uploadAll = async (headers, types = ['aadhaar_front', 'aadhaar_back', 'pan', 'bank_proof']) => {
  const docs = {};
  for (const t of types)
    docs[t] = await upload(headers, t, t.startsWith('aadhaar') ? JPEG : PDF, t.startsWith('aadhaar') ? 'image/jpeg' : 'application/pdf');
  return docs;
};

const details = (documents, extra = {}) => ({
  legal_name: 'Harpreet Singh',
  aadhaar_number: `${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`,
  pan: PAN.toLowerCase(),
  payout_method: 'bank',
  bank_account_name: 'Harpreet Singh',
  bank_account_number: ACCOUNT,
  bank_ifsc: 'hdfc0001234',
  documents,
  ...extra,
});

describe('KYC document uploads', () => {
  test('private folder kyc/{partner}/{doc_type}/{day}/, no public URL, not served by /files', async () => {
    const { partner, headers } = await partnerSession();
    const t = (
      await api
        .post('/partners/me/kyc/uploads')
        .set(headers)
        .send({ doc_type: 'pan', content_type: 'application/pdf', size_bytes: PDF.length })
    ).body.data;
    expect(t.key).toMatch(new RegExp(`^kyc/${partner.id}/pan/${todayIst()}/[0-9a-f-]{36}\\.pdf$`));
    expect(t.file_url).toBeUndefined();

    const put = await api.raw().put(localPath(t.upload_url)).set('Content-Type', 'application/pdf').send(PDF);
    expect(put.status).toBe(200);
    expect(put.body.data.file_url).toBeUndefined();
    expect(fs.existsSync(path.join(env.storage.privateDir, ...t.key.split('/')))).toBe(true);
    expect(fs.existsSync(path.join(env.storage.localDir, ...t.key.split('/')))).toBe(false);
    expect((await api.raw().get(`/files/${t.key}`)).status).toBe(404);
  });

  test('a PDF is not allowed as a public image, and HTML is not a document', async () => {
    const { headers } = await partnerSession();
    const img = (await api.post('/uploads').set(headers).send({ kind: 'portfolio', content_type: 'application/pdf', size_bytes: 10 }))
      .status;
    expect(img).toBe(422);

    const t = (
      await api.post('/partners/me/kyc/uploads').set(headers).send({ doc_type: 'pan', content_type: 'application/pdf', size_bytes: 40 })
    ).body.data;
    const res = await api
      .raw()
      .put(localPath(t.upload_url))
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from('<html>not a document</html>'));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('INVALID_IMAGE');
  });

  test('customers cannot use KYC endpoints', async () => {
    const h = await loginSession((await createUser('customer')).user).then((s) => s.headers);
    expect((await api.get('/partners/me/kyc').set(h)).status).toBe(403);
  });
});

describe('KYC submit', () => {
  test('not_submitted → submit → pending with masked numbers; Aadhaar never stored, PAN / account encrypted', async () => {
    const { partner, headers } = await partnerSession();
    expect((await api.get('/partners/me/kyc').set(headers)).body.data).toMatchObject({ status: 'not_submitted', can_submit: true });

    const res = await api
      .post('/partners/me/kyc')
      .set(headers)
      .send(details(await uploadAll(headers)));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'pending',
      can_submit: false,
      details: {
        aadhaar: `XXXX XXXX ${AADHAAR.slice(-4)}`,
        pan: 'XXXXXX234F',
        bank_account: 'XXXXXXXX6789',
        bank_ifsc: 'HDFC0001234',
      },
    });
    expect(res.body.data.documents.map((d) => d.doc_type)).toEqual(['aadhaar_front', 'aadhaar_back', 'pan', 'bank_proof']);

    const { rows } = await pool.query('SELECT row_to_json(k)::text AS j FROM kyc_submissions k WHERE partner_id = $1', [partner.id]);
    expect(rows[0].j).not.toContain(AADHAAR);
    expect(rows[0].j).not.toContain(PAN);
    expect(rows[0].j).not.toContain(ACCOUNT);

    const again = await api
      .post('/partners/me/kyc')
      .set(headers)
      .send(details(await uploadAll(headers)));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('KYC_PENDING');
  });

  test('missing, not uploaded, or someone else’s documents → 422 INVALID_DOCUMENTS', async () => {
    const { headers } = await partnerSession();
    const other = await partnerSession();
    const docs = await uploadAll(headers, ['aadhaar_front', 'aadhaar_back']);
    const theirs = await upload(other.headers, 'pan');
    const notUploaded = (
      await api
        .post('/partners/me/kyc/uploads')
        .set(headers)
        .send({ doc_type: 'bank_proof', content_type: 'application/pdf', size_bytes: 10 })
    ).body.data.key;

    const res = await api
      .post('/partners/me/kyc')
      .set(headers)
      .send(details({ ...docs, pan: theirs, bank_proof: notUploaded }));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('INVALID_DOCUMENTS');
    expect(res.body.errors.map((e) => e.field).sort()).toEqual(['documents.bank_proof', 'documents.pan']);

    // GSTIN needs its certificate
    const gst = await api
      .post('/partners/me/kyc')
      .set(headers)
      .send(details({ ...docs }, { gstin: '03ABCPS1234F1Z5', payout_method: 'upi', upi_id: 'harpreet@okhdfcbank' }));
    expect(gst.body.errors.map((e) => e.field).sort()).toEqual(['documents.gst_certificate', 'documents.pan']);
  });

  test('invalid Aadhaar checksum, PAN or IFSC → 422', async () => {
    const { headers } = await partnerSession();
    const bad = `${AADHAAR.slice(0, 11)}${(Number(AADHAAR[11]) + 1) % 10}`;
    const res = await api
      .post('/partners/me/kyc')
      .set(headers)
      .send(details({}, { aadhaar_number: bad, pan: 'ABC1234', bank_ifsc: 'HDFC1234' }));
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field)).toEqual(expect.arrayContaining(['aadhaar_number', 'pan', 'bank_ifsc']));
  });
});

describe('Admin KYC review', () => {
  const submitted = async () => {
    const s = await partnerSession('pending_kyc');
    const res = await api
      .post('/partners/me/kyc')
      .set(s.headers)
      .send(details(await uploadAll(s.headers)));
    const { rows } = await pool.query('SELECT id FROM kyc_submissions WHERE partner_id = $1', [s.partner.id]);
    expect(res.status).toBe(201);
    return { ...s, id: rows[0].id };
  };

  test('queue + detail with full numbers and working 5-minute document links; views are audited', async () => {
    const { id } = await submitted();
    const support = await staff('support');

    const list = await api.get('/admin/kyc?status=pending&limit=100').set(support);
    expect(list.status).toBe(200);
    expect(list.body.data.map((r) => r.id)).toContain(id);

    const detail = await api.get(`/admin/kyc/${id}`).set(support);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ pan: PAN, bank_account_number: ACCOUNT, view_expires_in: 300 });
    const pan = detail.body.data.documents.find((d) => d.doc_type === 'pan');
    const file = await api.raw().get(localPath(pan.view_url));
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toMatch(/application\/pdf/);
    expect(file.headers['cache-control']).toBe('private, no-store');

    const tampered = localPath(pan.view_url).replace(/sig=([0-9a-f])/, (m, c) => `sig=${c === 'a' ? 'b' : 'a'}`);
    expect((await api.raw().get(tampered)).status).toBe(403);

    const { rows } = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'admin.kyc_viewed' AND entity_id = $1", [id]);
    expect(rows.length).toBe(1);
  });

  test('approve: verified + pending_kyc partner goes live; support cannot approve; only once', async () => {
    const { id, partner, headers } = await submitted();
    expect((await api.post(`/admin/kyc/${id}/approve`).set(await staff('support'))).status).toBe(403);

    const admin = await staff('admin');
    const res = await api.post(`/admin/kyc/${id}/approve`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.data.partner).toMatchObject({ status: 'live', verified: true });
    expect((await api.get('/partners/me/kyc').set(headers)).body.data).toMatchObject({ status: 'approved', can_submit: false });

    const again = await api.post(`/admin/kyc/${id}/approve`).set(admin);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('KYC_NOT_PENDING');

    const adminPartner = await api.get(`/admin/partners/${partner.id}`).set(admin);
    expect(adminPartner.body.data.kyc).toEqual({ status: 'approved', submission_id: id });
  });

  test('reject with reason → partner resubmits with fresh uploads (old files cannot be reused)', async () => {
    const { id, headers, partner } = await submitted();
    const admin = await staff('admin');
    expect((await api.post(`/admin/kyc/${id}/reject`).set(admin).send({})).status).toBe(422);

    const res = await api.post(`/admin/kyc/${id}/reject`).set(admin).send({ reason: 'PAN photo is blurry' });
    expect(res.status).toBe(200);
    expect(res.body.data.partner).toMatchObject({ status: 'pending_kyc', verified: false });

    const mine = (await api.get('/partners/me/kyc').set(headers)).body.data;
    expect(mine).toMatchObject({ status: 'rejected', can_submit: true, rejection_reason: 'PAN photo is blurry' });

    const { rows } = await pool.query(
      `SELECT d.doc_type, d.storage_key FROM kyc_documents d JOIN kyc_submissions k ON k.id = d.submission_id WHERE k.partner_id = $1`,
      [partner.id]
    );
    const old = Object.fromEntries(rows.map((r) => [r.doc_type, r.storage_key]));
    const reused = await api.post('/partners/me/kyc').set(headers).send(details(old));
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe('DOCUMENT_REUSED');

    expect(
      (
        await api
          .post('/partners/me/kyc')
          .set(headers)
          .send(details(await uploadAll(headers)))
      ).status
    ).toBe(201);
  });
});

describe('Aadhaar number rules', () => {
  const { validationResult } = require('express-validator');
  const { submit } = require('../src/validations/kyc.validation');
  const check = async (value) => {
    const req = { body: { aadhaar_number: value } };
    for (const rule of submit) await rule.run(req);
    return validationResult(req)
      .array()
      .find((e) => e.path === 'aadhaar_number')?.msg;
  };
  // Valid check digits for a few different numbers (not only the guide's example).
  const valid = (base) => [...Array(10).keys()].map((d) => `${base}${d}`).find(isAadhaar);

  test('any valid number is accepted, as text (with spaces or dashes) or as a JSON number', async () => {
    for (const base of ['23456789012', '98765432101', '50000000000', '71234098765']) {
      const n = valid(base);
      expect(await check(n)).toBeUndefined();
      expect(await check(`${n.slice(0, 4)}-${n.slice(4, 8)}-${n.slice(8)}`)).toBeUndefined();
      expect(await check(Number(n))).toBeUndefined();
    }
  });

  test('each kind of bad number gets its own message', async () => {
    expect(await check('123456789011')).toMatch(/cannot start with 0 or 1/); // valid check digit, but starts with 1
    expect(await check('12345')).toMatch(/must be 12 digits/);
    const n = valid('23456789012');
    expect(await check(n.slice(0, 11) + ((Number(n[11]) + 1) % 10))).toMatch(/check digit/);
  });
});
