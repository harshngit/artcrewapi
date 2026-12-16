// Phase 2: GET /search behaviour and pre-signed image uploads.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const env = require('../src/config/env');
const SearchService = require('../src/services/search.service');
const { todayIst } = require('../src/utils/dates');
const { api, pool, createUser, loginSession } = require('./helpers');

const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const word = () => `zq${crypto.randomBytes(4).toString('hex')}`;

const livePartner = async (type, profile, packages = []) => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: type });
  const { headers } = await loginSession(user);
  await api
    .patch('/partners/me')
    .set(headers)
    .send({ area: 'Model Town', portfolio: photos, ...profile })
    .expect(200);
  for (const k of packages) await api.post('/partners/me/packages').set(headers).send(k).expect(201);
  await pool.query("UPDATE partners SET status = 'live', live_at = NOW() WHERE id = $1", [partner.id]);
  return partner;
};

const search = (q, extra = '') => api.get(`/search?q=${encodeURIComponent(q)}${extra}`);

describe('GET /search', () => {
  test('synonyms: "mehndi" finds a partner whose package says "Mehendi"; stop and type words do not filter', async () => {
    const tag = word();
    const p = await livePartner('freelancer', { display_name: `Clicks ${tag}` }, [{ name: 'Mehendi special', price: 9000 }]);

    const res = await search(`best ${tag} mehndi photographer near me`);
    expect(res.status).toBe(200);
    expect(res.body.data.terms).toEqual([tag, 'mehndi']);
    expect(res.body.data.group_order[0]).toBe('freelancers');
    expect(res.body.data.freelancers.map((c) => c.id)).toEqual([p.id]);
    expect(res.body.data.packages[0]).toMatchObject({ name: 'Mehendi special', display_price: 9000, matched_part: null });
  });

  test('every term must match', async () => {
    const tag = word();
    await livePartner('creator', { display_name: `Eats ${tag}`, handle: `h_${tag}`, niches: ['Food'] });
    expect((await search(`${tag} food`)).body.data.creators).toHaveLength(1);
    expect((await search(`${tag} wedding`)).body.data.creators).toHaveLength(0);
  });

  test('an event inside a package is returned with its own price', async () => {
    const tag = word();
    await livePartner('freelancer', { display_name: `Lens ${tag}`, specialties: ['Wedding'] }, [
      {
        name: 'Wedding Functions',
        parts: [
          { name: 'Haldi', price: 15000 },
          { name: 'Reception', price: 30000 },
        ],
      },
    ]);
    const hit = (await search(`${tag} haldi`)).body.data.packages[0];
    expect(hit).toMatchObject({ name: 'Wedding Functions', price: 45000, display_price: 15000 });
    expect(hit.matched_part).toMatchObject({ name: 'Haldi', price: 15000 });
    expect(hit.partner.name).toBe(`Lens ${tag}`);
  });

  test('multi-word synonyms ("anand karaj" ⇄ wedding) and plural type words', async () => {
    const tag = word();
    const p = await livePartner('studio', { display_name: `Studio ${tag}`, studio_types: ['Wedding'] });
    const res = await search(`${tag} anand karaj studios`);
    expect(res.body.data.terms).toEqual(['anand karaj', tag]);
    expect(res.body.data.group_order[0]).toBe('studios');
    expect(res.body.data.studios.map((c) => c.id)).toEqual([p.id]);
  });

  test('name / tagline / specialty matches rank above bio matches', async () => {
    const tag = word();
    const inBio = await livePartner('freelancer', { display_name: `A ${word()}`, bio: `We also do ${tag} shoots` });
    const inName = await livePartner('freelancer', { display_name: `B ${word()}`, specialties: [tag] });
    const ids = (await search(tag)).body.data.freelancers.map((c) => c.id);
    expect(ids).toEqual([inName.id, inBio.id]);
  });

  test('small typos are tolerated for longer words', async () => {
    const tag = `zqmaternity${crypto.randomBytes(2).toString('hex')}`;
    const p = await livePartner('freelancer', { specialties: [tag] });
    const typo = `${tag.slice(0, 5)}x${tag.slice(6)}`; // "zqmaternity…" → "zqmatxrnity…": no longer a substring
    expect((await search(typo)).body.data.freelancers.map((c) => c.id)).toContain(p.id);
  });

  test('lat/lng adds distance_km', async () => {
    const tag = word();
    await livePartner('creator', { display_name: `Near ${tag}`, handle: `h_${tag}`, lat: 30.9, lng: 75.85 });
    const card = (await search(tag, '&lat=30.9&lng=75.85')).body.data.creators[0];
    expect(card.distance_km).toBe(0);
  });

  test('vocabulary edits apply after the cache is cleared', async () => {
    const tag = word();
    const p = await livePartner('freelancer', { specialties: [`${tag}x`] });
    await pool.query("INSERT INTO search_terms (kind, term, variants) VALUES ('synonym', $1, $2)", [`${tag}y`, [`${tag}x`]]);
    SearchService.clearVocabCache();
    expect((await search(`${tag}y`)).body.data.freelancers.map((c) => c.id)).toEqual([p.id]);
  });

  test('missing q, or lat without lng → 422', async () => {
    expect((await api.get('/search')).status).toBe(422);
    expect((await search('wedding', '&lat=30.9')).status).toBe(422);
  });
});

describe('uploads (local driver)', () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
  let headers;
  let owner;
  let ownPartner;

  beforeAll(async () => {
    ({ user: owner, partner: ownPartner } = await createUser('vendor_owner'));
    headers = (await loginSession(owner)).headers;
  });

  const ticket = async (h, kind) =>
    (await api.post('/uploads').set(h).send({ kind, content_type: 'image/jpeg', size_bytes: JPEG.length })).body.data;

  // Turns an absolute upload_url into a path supertest can call.
  const localPath = (url) => url.replace(env.publicBaseUrl, '');

  test('ticket → PUT bytes → file is served; the link works once', async () => {
    const ticket = await api.post('/uploads').set(headers).send({ kind: 'portfolio', content_type: 'image/jpeg', size_bytes: JPEG.length });
    expect(ticket.status).toBe(201);
    const t = ticket.body.data;
    expect(t).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, expires_in: 900 });
    expect(t.key).toMatch(new RegExp(`^partners/${ownPartner.id}/portfolio/${todayIst()}/[0-9a-f-]{36}\\.jpg$`));
    expect(t.file_url).toBe(`${env.publicBaseUrl}/files/${t.key}`);

    const put = await api.raw().put(localPath(t.upload_url)).set('Content-Type', 'image/jpeg').send(JPEG);
    expect(put.status).toBe(200);
    expect(put.body.data.key).toBe(t.key);
    expect(fs.existsSync(path.join(env.storage.localDir, ...t.key.split('/')))).toBe(true);

    const served = await api.raw().get(`/files/${t.key}`);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toMatch(/image\/jpeg/);
    expect(served.headers['x-content-type-options']).toBe('nosniff');

    const again = await api.raw().put(localPath(t.upload_url)).set('Content-Type', 'image/jpeg').send(JPEG);
    expect(again.status).toBe(409);
  });

  test('tampered signature or different Content-Type → 403', async () => {
    const t = (await api.post('/uploads').set(headers).send({ kind: 'cover', content_type: 'image/jpeg', size_bytes: JPEG.length })).body
      .data;
    const tampered = localPath(t.upload_url).replace(/sig=([0-9a-f])/, (m, c) => `sig=${c === 'a' ? 'b' : 'a'}`);
    expect((await api.raw().put(tampered).set('Content-Type', 'image/jpeg').send(JPEG)).status).toBe(403);
    expect((await api.raw().put(localPath(t.upload_url)).set('Content-Type', 'image/png').send(JPEG)).status).toBe(403);
  });

  test('bytes that are not the declared image → 422 INVALID_IMAGE', async () => {
    const t = (await api.post('/uploads').set(headers).send({ kind: 'avatar', content_type: 'image/png', size_bytes: 100 })).body.data;
    const res = await api
      .raw()
      .put(localPath(t.upload_url))
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<html>not an image</html>'));
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'INVALID_IMAGE', declared_type: 'image/png', detected_type: null });
  });

  // The image_picker bug: a re-encoded JPEG saved as "scaled_5505.png", declared as image/png by its name.
  test('JPEG bytes declared as PNG → 422 naming the real type', async () => {
    const t = (await api.post('/uploads').set(headers).send({ kind: 'profile', content_type: 'image/png', size_bytes: JPEG.length })).body
      .data;
    const res = await api.raw().put(localPath(t.upload_url)).set('Content-Type', 'image/png').send(JPEG);
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      code: 'INVALID_IMAGE',
      message: 'Declared image/png but the file is a JPEG. Send content_type image/jpeg.',
      declared_type: 'image/png',
      detected_type: 'image/jpeg',
    });

    // Declaring the real type works
    const ok = (await api.post('/uploads').set(headers).send({ kind: 'profile', content_type: 'image/jpeg', size_bytes: JPEG.length })).body
      .data;
    expect((await api.raw().put(localPath(ok.upload_url)).set('Content-Type', 'image/jpeg').send(JPEG)).status).toBe(200);
  });

  test('profile photos go to the user folder; partner kinds need a partner profile', async () => {
    const { user: client } = await createUser('customer');
    const h = (await loginSession(client)).headers;
    expect((await ticket(h, 'profile')).key).toMatch(new RegExp(`^users/${client.id}/profile/${todayIst()}/[0-9a-f-]{36}\\.jpg$`));

    const res = await api.post('/uploads').set(h).send({ kind: 'portfolio', content_type: 'image/jpeg', size_bytes: JPEG.length });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PARTNER_NOT_FOUND');
  });

  test('a key outside the folder layout is refused, even with a valid signature', async () => {
    const t = await ticket(headers, 'cover');
    const forged = localPath(t.upload_url).replace(t.key, `../${t.key}`);
    expect((await api.raw().put(forged).set('Content-Type', 'image/jpeg').send(JPEG)).status).not.toBe(200);
  });

  test('PATCH only accepts our images from your own folder (FOREIGN_IMAGE)', async () => {
    const { user: other } = await createUser('vendor_owner');
    const otherHeaders = (await loginSession(other)).headers;
    const theirs = (await ticket(otherHeaders, 'portfolio')).file_url;
    const mine = await Promise.all([1, 2, 3].map(() => ticket(headers, 'portfolio').then((t) => t.file_url)));

    const stolen = await api
      .patch('/partners/me')
      .set(headers)
      .send({ portfolio: [mine[0], theirs] });
    expect(stolen.status).toBe(422);
    expect(stolen.body).toMatchObject({ code: 'FOREIGN_IMAGE', errors: [{ field: 'portfolio[1]' }] });

    const cover = await api.patch('/partners/me').set(headers).send({ cover_url: theirs });
    expect(cover.body.code).toBe('FOREIGN_IMAGE');

    // own folder and outside URLs (not our storage) are fine
    expect(
      (
        await api
          .patch('/partners/me')
          .set(headers)
          .send({ portfolio: [...mine, 'https://cdn.example.com/x.jpg'] })
      ).status
    ).toBe(200);

    const { user: client } = await createUser('customer');
    const ch = (await loginSession(client)).headers;
    expect((await api.patch('/me').set(ch).send({ profile_image: theirs })).body.code).toBe('FOREIGN_IMAGE');
    const own = (await ticket(ch, 'profile')).file_url;
    expect((await api.patch('/me').set(ch).send({ profile_image: own })).status).toBe(200);
  });

  test('too large, bad type, or no token', async () => {
    const big = await api
      .post('/uploads')
      .set(headers)
      .send({ kind: 'portfolio', content_type: 'image/jpeg', size_bytes: env.storage.maxUploadBytes + 1 });
    expect(big.status).toBe(422);
    expect(big.body.code).toBe('FILE_TOO_LARGE');
    expect(
      (await api.post('/uploads').set(headers).send({ kind: 'portfolio', content_type: 'application/pdf', size_bytes: 10 })).status
    ).toBe(422);
    expect((await api.post('/uploads').send({ kind: 'portfolio', content_type: 'image/jpeg', size_bytes: 10 })).status).toBe(401);
  });
});
