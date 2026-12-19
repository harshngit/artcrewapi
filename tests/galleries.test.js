// Gallery delivery, face search (mock), selection, share links and the album flow.
const env = require('../src/config/env');
const FaceIndexer = require('../src/jobs/faceIndexer');
const { todayIst, addDays } = require('../src/utils/dates');
const { api, pool, createUser, loginSession } = require('./helpers');

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(60, 1)]);
const day = (n) => addDays(todayIst(), n);
const localPath = (url) => url.replace(env.publicBaseUrl, '');
const types = async (userId) => (await pool.query('SELECT type FROM notifications WHERE user_id = $1', [userId])).rows.map((r) => r.type);

// A confirmed booking with its partner and client sessions.
const confirmedBooking = async () => {
  const { user: pu, partner } = await createUser('vendor_owner', { partner_type: 'freelancer', name: 'Lens Light' });
  const ph = (await loginSession(pu)).headers;
  await api.patch('/partners/me').set(ph).send({ area: 'Model Town', portfolio: photos, day_rate: 20000 }).expect(200);
  await api.put('/partners/me/schedule').set(ph).send({ work_days: ALL_DAYS, open_hour: 9, close_hour: 20 }).expect(200);
  await pool.query("UPDATE partners SET status = 'live', live_at = NOW() WHERE id = $1", [partner.id]);
  const { user: cu } = await createUser('customer', { is_phone_verified: true, name: 'Simran Kaur' });
  const ch = (await loginSession(cu)).headers;
  const hold = await api
    .post('/bookings')
    .set(ch)
    .send({ partner_id: partner.id, dates: [day(12)] });
  await api.post('/payments/mock/pay').set(ch).send({ order_id: hold.body.data.payment.order_id }).expect(200);
  const booking = hold.body.data.booking;
  await api.post(`/bookings/${booking.id}/accept`).set(ph).expect(200);
  return { booking, partner: { user: pu, headers: ph }, client: { user: cu, headers: ch } };
};

// Upload one file into a folder and add it to the gallery.
const addFile = async (ph, gallery, folderId, body = JPEG, contentType = 'image/jpeg') => {
  const t = (
    await api
      .post(`/galleries/${gallery.id}/uploads`)
      .set(ph)
      .send({ folder_id: folderId, files: [{ content_type: contentType, size_bytes: body.length }] })
  ).body.data[0];
  await api.raw().put(localPath(t.upload_url)).set('Content-Type', contentType).send(body).expect(200);
  const added = await api
    .post(`/galleries/${gallery.id}/media`)
    .set(ph)
    .send({ folder_id: folderId, files: [{ key: t.key }] });
  expect(added.status).toBe(201);
  return { key: t.key, media: added.body.data[0] };
};

describe('gallery delivery', () => {
  test('create with folders → upload photo + video → publish → client views, downloads; insights', async () => {
    const { booking, partner, client } = await confirmedBooking();
    expect((await api.post(`/bookings/${booking.id}/galleries`).set(client.headers).send({})).status).toBe(403);

    const created = await api
      .post(`/bookings/${booking.id}/galleries`)
      .set(partner.headers)
      .send({ folders: ['Haldi', 'Wedding'], expected_delivery_date: day(40) });
    expect(created.status).toBe(201);
    const g = created.body.data;
    expect(g).toMatchObject({
      status: 'draft',
      folders: [expect.objectContaining({ name: 'Haldi' }), expect.objectContaining({ name: 'Wedding' })],
    });
    expect((await api.post(`/bookings/${booking.id}/galleries`).set(partner.headers).send({})).body.code).toBe('GALLERY_EXISTS');

    const haldi = g.folders[0].id;
    const photo = await addFile(partner.headers, g, haldi);
    expect(photo.key).toMatch(new RegExp(`^galleries/${booking.id}/${haldi}/${todayIst()}/[0-9a-f-]{36}\\.jpg$`));
    expect(photo.media).toMatchObject({ kind: 'image', face_status: 'pending' });
    const video = await addFile(partner.headers, g, haldi, MP4, 'video/mp4');
    expect(video.media).toMatchObject({ kind: 'video', content_type: 'video/mp4', face_status: 'skipped' });

    // Wrong folder key / not uploaded
    const bad = await api
      .post(`/galleries/${g.id}/media`)
      .set(partner.headers)
      .send({ folder_id: g.folders[1].id, files: [{ key: photo.key }] });
    expect(bad.body.code).toBe('INVALID_FILES');

    // Not visible to the client before publish
    expect((await api.get(`/galleries/${g.id}/media`).set(client.headers)).body.code).toBe('GALLERY_NOT_PUBLISHED');
    const pub = await api.post(`/galleries/${g.id}/publish`).set(partner.headers);
    expect(pub.status).toBe(200);
    expect(pub.body.data).toMatchObject({ status: 'published', photo_count: 1, video_count: 1 });
    expect(await types(client.user.id)).toContain('gallery_published');

    const list = await api.get(`/galleries/${g.id}/media?folder_id=${haldi}`).set(client.headers);
    expect(list.body.data).toHaveLength(2);
    const file = await api.raw().get(localPath(list.body.data[0].url));
    expect(file.status).toBe(200);
    expect(list.body.data[0].face_status).toBeUndefined();

    const dl = await api.post(`/galleries/${g.id}/download`).set(client.headers).send({ folder_id: haldi });
    expect(dl.body.data.files.map((f) => f.file_name)).toEqual([`${booking.code}-0001.jpg`, `${booking.code}-0002.mp4`]);
    await api.patch(`/galleries/${g.id}/settings`).set(partner.headers).send({ downloads_allowed: false }).expect(200);
    expect((await api.post(`/galleries/${g.id}/download`).set(client.headers).send({})).status).toBe(403);

    const ins = (await api.get(`/galleries/${g.id}/insights`).set(partner.headers)).body.data;
    expect(ins.events.map((e) => e.event).sort()).toEqual(['download', 'view']);

    await api.delete(`/galleries/${g.id}/media/${video.media.id}`).set(partner.headers).expect(200);
    expect((await api.get(`/galleries/${g.id}`).set(client.headers)).body.data.video_count).toBe(0);
    expect((await api.get(`/galleries/${g.id}`).set((await loginSession((await createUser('customer')).user)).headers)).status).toBe(404);
  });

  test('selection with an album limit, submitted to the partner', async () => {
    const { booking, partner, client } = await confirmedBooking();
    const g = (await api.post(`/bookings/${booking.id}/galleries`).set(partner.headers).send({})).body.data;
    const a = await addFile(partner.headers, g, g.folders[0].id);
    const b = await addFile(partner.headers, g, g.folders[0].id);
    await api.patch(`/galleries/${g.id}/settings`).set(partner.headers).send({ album_pick_limit: 1 }).expect(200);
    await api.post(`/galleries/${g.id}/publish`).set(partner.headers).expect(200);

    expect((await api.post(`/galleries/${g.id}/selections/submit`).set(client.headers)).body.code).toBe('NOTHING_SELECTED');
    const ok = await api
      .put(`/galleries/${g.id}/selections`)
      .set(client.headers)
      .send({ items: [{ media_id: a.media.id, for_album: true, favourite: true }] });
    expect(ok.body.data).toMatchObject({ album: 1, favourites: 1, album_pick_limit: 1 });
    const over = await api
      .put(`/galleries/${g.id}/selections`)
      .set(client.headers)
      .send({ items: [{ media_id: b.media.id, for_album: true }] });
    expect(over.body.code).toBe('ALBUM_LIMIT');
    // Rejecting clears the other flags
    const rej = await api
      .put(`/galleries/${g.id}/selections`)
      .set(client.headers)
      .send({ items: [{ media_id: a.media.id, rejected: true }] });
    expect(rej.body.data).toMatchObject({ album: 0, favourites: 0, rejected: 1 });
    await api
      .put(`/galleries/${g.id}/selections`)
      .set(client.headers)
      .send({ items: [{ media_id: b.media.id, for_album: true }] })
      .expect(200);
    expect((await api.get(`/galleries/${g.id}/media?filter=album`).set(client.headers)).body.data.map((m) => m.id)).toEqual([b.media.id]);

    await api.post(`/galleries/${g.id}/selections/submit`).set(client.headers).expect(200);
    expect(await types(partner.user.id)).toContain('selection_submitted');
    expect(
      (
        await api
          .put(`/galleries/${g.id}/selections`)
          .set(partner.headers)
          .send({ items: [{ media_id: b.media.id, favourite: true }] })
      ).status
    ).toBe(403);
  });
});

describe('face search (mock) and share links', () => {
  test('consent required; indexed photos are found; selfie must be an image', async () => {
    const { booking, partner, client } = await confirmedBooking();
    const g = (await api.post(`/bookings/${booking.id}/galleries`).set(partner.headers).send({})).body.data;
    const p = await addFile(partner.headers, g, g.folders[0].id);
    await api.post(`/galleries/${g.id}/publish`).set(partner.headers).expect(200);
    await FaceIndexer.run();
    expect((await api.get(`/galleries/${g.id}`).set(partner.headers)).body.data.face_search).toMatchObject({
      available: true,
      indexed: 1,
      pending: 0,
    });

    const search = () => api.post(`/galleries/${g.id}/face-search`).set(client.headers).set('Content-Type', 'image/jpeg').send(JPEG);
    expect((await search()).body.code).toBe('CONSENT_REQUIRED');
    await api.post(`/galleries/${g.id}/face-consent`).set(client.headers).expect(200);
    const found = await search();
    expect(found.status).toBe(200);
    expect(found.body.data).toMatchObject({ matches: 1, media: [expect.objectContaining({ id: p.media.id, similarity: 99 })] });

    const notImage = await api
      .post(`/galleries/${g.id}/face-search`)
      .set(client.headers)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('this is not an image at all'));
    expect(notImage.body.code).toBe('INVALID_IMAGE');

    await api.delete(`/galleries/${g.id}/face-consent`).set(client.headers).expect(200);
    expect((await search()).body.code).toBe('CONSENT_REQUIRED');
  });

  test('share link: browse without login, downloads off by default, face search needs an account, revocable', async () => {
    const { booking, partner, client } = await confirmedBooking();
    const g = (
      await api
        .post(`/bookings/${booking.id}/galleries`)
        .set(partner.headers)
        .send({ folders: ['Wedding'] })
    ).body.data;
    await addFile(partner.headers, g, g.folders[0].id);
    await api.post(`/galleries/${g.id}/publish`).set(partner.headers).expect(200);
    await FaceIndexer.run();

    const link = (await api.post(`/galleries/${g.id}/share-links`).set(client.headers).send({ label: 'Family' })).body.data;
    expect(link).toMatchObject({ label: 'Family', allow_download: false, web_path: `/g/${link.token}` });

    const pub = await api.get(`/public/g/${link.token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.data).toMatchObject({ photo_count: 1, can_download: false, face_search: { available: true, needs_login: true } });
    expect((await api.get(`/public/g/${link.token}/media`)).body.data).toHaveLength(1);
    expect((await api.post(`/public/g/${link.token}/download`).send({})).status).toBe(403);
    expect((await api.post(`/public/g/${link.token}/face-search`).set('Content-Type', 'image/jpeg').send(JPEG)).status).toBe(401);

    const guest = (await loginSession((await createUser('customer')).user)).headers;
    await api.post(`/public/g/${link.token}/face-consent`).set(guest).expect(200);
    const found = await api.post(`/public/g/${link.token}/face-search`).set(guest).set('Content-Type', 'image/jpeg').send(JPEG);
    expect(found.body.data.matches).toBe(1);

    await api.delete(`/galleries/${g.id}/share-links/${link.id}`).set(client.headers).expect(200);
    expect((await api.get(`/public/g/${link.token}`)).body.code).toBe('LINK_INVALID');
    expect((await api.get('/public/g/not-a-real-token-at-all-xxxx')).status).toBe(404);
  });
});

describe('album flow and delivery status', () => {
  test('version → changes requested → version 2 → approved; delivery steps; admin list', async () => {
    const { booking, partner, client } = await confirmedBooking();
    const created = await api.post(`/bookings/${booking.id}/albums`).set(partner.headers).send({ title: 'Wedding album' });
    expect(created.status).toBe(201);
    const album = created.body.data;
    expect(album).toMatchObject({ status: 'draft', current_version: 0, can_submit: true });

    const page = async () => {
      const t = (
        await api
          .post(`/albums/${album.id}/uploads`)
          .set(partner.headers)
          .send({ files: [{ content_type: 'image/jpeg', size_bytes: JPEG.length }] })
      ).body.data[0];
      expect(t.key).toMatch(new RegExp(`^albums/${booking.id}/`));
      await api.raw().put(localPath(t.upload_url)).set('Content-Type', 'image/jpeg').send(JPEG).expect(200);
      return t.key;
    };
    const v1 = await api
      .post(`/albums/${album.id}/versions`)
      .set(partner.headers)
      .send({ pages: [await page(), await page()] });
    expect(v1.status).toBe(201);
    expect(v1.body.data).toMatchObject({ status: 'in_review', current_version: 1 });
    expect(await types(client.user.id)).toContain('album_ready');
    expect(
      (
        await api
          .post(`/albums/${album.id}/versions`)
          .set(partner.headers)
          .send({ pages: [await page()] })
      ).body.code
    ).toBe('INVALID_STATUS');

    const view = (await api.get(`/albums/${album.id}`).set(client.headers)).body.data;
    expect(view).toMatchObject({
      can_review: true,
      versions: [
        expect.objectContaining({ version: 1, pages: [expect.objectContaining({ page: 1 }), expect.objectContaining({ page: 2 })] }),
      ],
    });

    const fb = await api
      .post(`/albums/${album.id}/feedback`)
      .set(client.headers)
      .send({ comments: [{ page: 2, comment: 'Use the photo with Dadi' }, { comment: 'Darker cover please' }] });
    expect(fb.body.data).toMatchObject({
      status: 'changes_requested',
      feedback: expect.arrayContaining([expect.objectContaining({ page: 2, version: 1 })]),
    });
    expect(await types(partner.user.id)).toContain('album_changes_requested');

    await api
      .post(`/albums/${album.id}/versions`)
      .set(partner.headers)
      .send({ pages: [await page()], note: 'Fixed' })
      .expect(201);
    const approved = await api.post(`/albums/${album.id}/approve`).set(client.headers);
    expect(approved.body.data).toMatchObject({ status: 'approved', current_version: 2 });
    expect(await types(partner.user.id)).toContain('album_approved');
    expect((await api.post(`/albums/${album.id}/approve`).set(client.headers)).status).toBe(409);

    const del = (await api.get(`/bookings/${booking.id}/delivery`).set(client.headers)).body.data;
    expect(del.album).toMatchObject({ status: 'approved' });
    expect(del.steps.find((s) => s.key === 'album').done).toBe(true);
    expect(del.gallery).toBeNull();

    // Overdue galleries in the admin list
    const g = (await api.post(`/bookings/${booking.id}/galleries`).set(partner.headers).send({})).body.data;
    await pool.query('UPDATE galleries SET expected_delivery_date = CURRENT_DATE - 3 WHERE id = $1', [g.id]);
    const support = (await loginSession((await createUser('support')).user)).headers;
    const late = await api.get('/admin/galleries?overdue=true&limit=100').set(support);
    expect(late.body.data.find((x) => x.id === g.id)).toMatchObject({ overdue: true, status: 'draft' });
  });
});
