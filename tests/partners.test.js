// Phase 2: partner profile, submit, catalogue, schedule, listings, detail, availability, favourites, admin review.
const crypto = require('crypto');
const { api, pool, createUser, loginSession } = require('./helpers');
const { todayIst, addDays, isoWeekday } = require('../src/utils/dates');

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const photos = (n = 3) => Array.from({ length: n }, (_, i) => `https://cdn.example.com/p${i}.jpg`);
const word = () => `zq${crypto.randomBytes(4).toString('hex')}`; // unique searchable token per test

const newPartner = async (type) => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: type });
  const session = await loginSession(user);
  return { user, partner, headers: session.headers };
};

// A complete, live partner built through the API. Returns { partner, headers }.
const livePartner = async (type, profile = {}, { packages = [], addons = [], schedule } = {}) => {
  const p = await newPartner(type);
  const base = { display_name: `${type} ${word()}`, area: 'Model Town', day_rate: 20000, portfolio: photos() };
  const typeBase = {
    studio: { owner_name: 'Aman Gill', address: '22 Ferozepur Road', hourly_rate: 1000, min_hours: 2 },
    freelancer: { specialties: ['Wedding'] },
    creator: { handle: `h_${word()}`, niches: ['Food'] },
  }[type];
  await api
    .patch('/partners/me')
    .set(p.headers)
    .send({ ...base, ...typeBase, ...profile })
    .expect(200);
  await api
    .put('/partners/me/schedule')
    .set(p.headers)
    .send(schedule || { work_days: ALL_DAYS, open_hour: 9, close_hour: 20 })
    .expect(200);
  const pkgs = type === 'studio' ? packages : packages.length ? packages : [{ name: 'Basic', price: 10000 }];
  for (const k of pkgs) await api.post('/partners/me/packages').set(p.headers).send(k).expect(201);
  for (const a of addons) await api.post('/partners/me/addons').set(p.headers).send(a).expect(201);
  await pool.query("UPDATE partners SET status = 'live', verified = TRUE, live_at = NOW() WHERE id = $1", [p.partner.id]);
  return p;
};

// ─────────────────────────── Own profile ───────────────────────────

describe('partner profile', () => {
  test('a new partner starts in draft with a checklist of what is missing', async () => {
    const { headers } = await newPartner('freelancer');
    const res = await api.get('/partners/me').set(headers);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ type: 'freelancer', status: 'draft', name: 'Test User', checklist: { ready: false } });
    const missing = res.body.data.checklist.missing.map((m) => m.field);
    expect(missing).toEqual(expect.arrayContaining(['area', 'portfolio', 'day_rate', 'schedule', 'specialties', 'packages']));
  });

  test('PATCH saves columns, tags and media; lists are replaced', async () => {
    const { headers } = await newPartner('freelancer');
    const res = await api
      .patch('/partners/me')
      .set(headers)
      .send({
        display_name: 'Gurpreet Clicks',
        area: 'Model Town',
        specialties: ['Wedding', 'wedding', 'Kids'],
        cover_url: 'https://cdn.example.com/c.jpg',
        portfolio: photos(4),
        day_rate: 25000,
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      name: 'Gurpreet Clicks',
      specialties: ['Wedding', 'Kids'],
      cover: 'https://cdn.example.com/c.jpg',
      day_rate: 25000,
    });
    expect(res.body.data.portfolio).toHaveLength(4);

    const again = await api
      .patch('/partners/me')
      .set(headers)
      .send({ specialties: ['Maternity'], portfolio: photos(1), cover_url: null });
    expect(again.body.data).toMatchObject({ specialties: ['Maternity'], cover: null });
    expect(again.body.data.portfolio).toHaveLength(1);
  });

  test('fields for another partner type → 422', async () => {
    const { headers } = await newPartner('freelancer');
    const res = await api.patch('/partners/me').set(headers).send({ hourly_rate: 1000, handle: 'abc' });
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field).sort()).toEqual(['handle', 'hourly_rate']);
  });

  test('status / type cannot be changed by the partner', async () => {
    const { headers } = await newPartner('creator');
    expect((await api.patch('/partners/me').set(headers).send({ status: 'live' })).status).toBe(422);
    expect((await api.patch('/partners/me').set(headers).send({ type: 'studio' })).status).toBe(422);
  });

  test('duplicate Instagram handle → 409 HANDLE_TAKEN (case-insensitive, @ optional)', async () => {
    const handle = `h_${word()}`;
    const a = await newPartner('creator');
    const b = await newPartner('creator');
    await api
      .patch('/partners/me')
      .set(a.headers)
      .send({ handle: `@${handle}` })
      .expect(200);
    const res = await api.patch('/partners/me').set(b.headers).send({ handle: handle.toUpperCase() });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('HANDLE_TAKEN');
  });

  test('customers cannot use partner endpoints', async () => {
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    expect((await api.get('/partners/me').set(headers)).status).toBe(403);
  });

  test('POST /partners creates a profile only when none exists', async () => {
    const { user } = await createUser('vendor_owner', { partner_type: 'studio' });
    await pool.query('DELETE FROM partners WHERE user_id = $1', [user.id]);
    const { headers } = await loginSession(user);

    const res = await api
      .post('/partners')
      .set(headers)
      .send({ type: 'creator', area: 'Sarabha Nagar', handle: `h_${word()}` });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ type: 'creator', status: 'draft', name: 'Test User', area: 'Sarabha Nagar' });

    const dup = await api.post('/partners').set(headers).send({ type: 'creator' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('PARTNER_EXISTS');
  });
});

describe('submit for review', () => {
  test('incomplete → 422 PROFILE_INCOMPLETE listing what is missing', async () => {
    const { headers } = await newPartner('studio');
    const res = await api.post('/partners/me/submit').set(headers);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('PROFILE_INCOMPLETE');
    expect(res.body.errors.map((e) => e.field)).toEqual(expect.arrayContaining(['owner_name', 'address', 'hourly_rate', 'min_hours']));
  });

  test('freelancer → pending_kyc (not public); admin approval makes it live', async () => {
    const p = await newPartner('freelancer');
    await api
      .patch('/partners/me')
      .set(p.headers)
      .send({ area: 'Model Town', day_rate: 20000, specialties: ['Wedding'], portfolio: photos() })
      .expect(200);
    await api
      .put('/partners/me/schedule')
      .set(p.headers)
      .send({ work_days: [1, 2, 3], open_hour: 10, close_hour: 18 })
      .expect(200);
    await api.post('/partners/me/packages').set(p.headers).send({ name: 'Basic', price: 10000 }).expect(201);

    const res = await api.post('/partners/me/submit').set(p.headers);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('pending_kyc');
    expect((await api.get(`/partners/${p.partner.id}`)).status).toBe(404);
    expect((await api.post('/partners/me/submit').set(p.headers)).body.code).toBe('ALREADY_SUBMITTED');

    const { user: admin } = await createUser('admin');
    const adminHeaders = (await loginSession(admin)).headers;
    const queue = await api.get('/admin/partners?status=pending_kyc&limit=100').set(adminHeaders);
    expect(queue.body.data.map((r) => r.id)).toContain(p.partner.id);

    const approved = await api.patch(`/admin/partners/${p.partner.id}`).set(adminHeaders).send({ status: 'live', verified: true });
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: 'live', verified: true });
    expect((await api.get(`/partners/${p.partner.id}`)).status).toBe(200);

    const audit = await pool.query("SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'admin.partner_updated'", [p.partner.id]);
    expect(audit.rowCount).toBe(1);
  });

  test('creator goes live straight away', async () => {
    const p = await newPartner('creator');
    await api
      .patch('/partners/me')
      .set(p.headers)
      .send({ area: 'Sarabha Nagar', day_rate: 8000, handle: `h_${word()}`, niches: ['Food'], portfolio: photos() })
      .expect(200);
    await api.put('/partners/me/schedule').set(p.headers).send({ work_days: ALL_DAYS, open_hour: 10, close_hour: 22 }).expect(200);
    await api.post('/partners/me/packages').set(p.headers).send({ name: 'Reel collab', price: 8000 }).expect(201);
    const res = await api.post('/partners/me/submit').set(p.headers);
    expect(res.body.data.status).toBe('live');
    expect((await api.get(`/partners/${p.partner.id}`)).status).toBe(200);
  });

  test('support can read the review queue but not approve', async () => {
    const p = await newPartner('freelancer');
    const { user: support } = await createUser('support');
    const headers = (await loginSession(support)).headers;
    expect((await api.get('/admin/partners').set(headers)).status).toBe(200);
    expect((await api.patch(`/admin/partners/${p.partner.id}`).set(headers).send({ status: 'live' })).status).toBe(403);
  });
});

// ─────────────────────────── Catalogue ───────────────────────────

describe('packages and add-ons', () => {
  test('a package with events costs the sum of its events; parts can be replaced', async () => {
    const { headers } = await newPartner('freelancer');
    const created = await api
      .post('/partners/me/packages')
      .set(headers)
      .send({
        name: 'Wedding Functions',
        occasion: 'Wedding',
        price: 1,
        parts: [
          { name: 'Haldi', price: 15000 },
          { name: 'Reception', price: 25000, deliverables: [{ count: 300, label: 'edited photos', extra: 'x' }] },
        ],
      });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ price: 40000, fixed_price: 1, active: true });
    expect(created.body.data.parts.map((x) => x.name)).toEqual(['Haldi', 'Reception']);
    expect(created.body.data.parts[1].deliverables).toEqual([{ count: 300, label: 'edited photos' }]);

    const updated = await api
      .patch(`/partners/me/packages/${created.body.data.id}`)
      .set(headers)
      .send({ parts: [{ name: 'Mehendi', price: 12000 }] });
    expect(updated.body.data).toMatchObject({ price: 12000 });

    const fixed = await api.patch(`/partners/me/packages/${created.body.data.id}`).set(headers).send({ parts: [], price: 9000 });
    expect(fixed.body.data.price).toBe(9000);
  });

  test('a package needs a price or events', async () => {
    const { headers } = await newPartner('freelancer');
    const res = await api.post('/partners/me/packages').set(headers).send({ name: 'No price' });
    expect(res.status).toBe(422);
    expect(res.body.errors[0].field).toBe('price');
  });

  test('studios cannot have packages', async () => {
    const { headers } = await newPartner('studio');
    const res = await api.post('/partners/me/packages').set(headers).send({ name: 'Studio day', price: 5000 });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('PACKAGES_NOT_FOR_STUDIOS');
  });

  test("another partner's package → 404; deleted packages disappear", async () => {
    const a = await newPartner('freelancer');
    const b = await newPartner('freelancer');
    const pkg = (await api.post('/partners/me/packages').set(a.headers).send({ name: 'Mine', price: 1000 })).body.data;
    expect((await api.patch(`/partners/me/packages/${pkg.id}`).set(b.headers).send({ price: 1 })).status).toBe(404);
    expect((await api.delete(`/partners/me/packages/${pkg.id}`).set(a.headers)).status).toBe(200);
    expect((await api.get('/partners/me/packages').set(a.headers)).body.data).toEqual([]);
  });

  test('add-ons CRUD; inactive ones are hidden from clients', async () => {
    const p = await livePartner('studio', {}, { addons: [{ name: 'LED lights', price: 1500, kind: 'lighting' }] });
    const list = await api.get('/partners/me/addons').set(p.headers);
    expect(list.body.data).toHaveLength(1);
    const id = list.body.data[0].id;

    await api.patch(`/partners/me/addons/${id}`).set(p.headers).send({ active: false, price: 1800 }).expect(200);
    expect((await api.get(`/partners/${p.partner.id}`)).body.data.addons).toEqual([]);
    expect((await api.get('/partners/me/addons').set(p.headers)).body.data[0]).toMatchObject({ price: 1800, active: false });

    expect((await api.post('/partners/me/addons').set(p.headers).send({ name: 'Bad', price: 10, kind: 'drone' })).status).toBe(422);
    expect((await api.delete(`/partners/me/addons/${id}`).set(p.headers)).status).toBe(200);
    expect((await api.delete(`/partners/me/addons/${id}`).set(p.headers)).status).toBe(404);
  });
});

// ─────────────────────────── Schedule + availability ───────────────────────────

describe('schedule, days off and availability', () => {
  test('schedule validation', async () => {
    const { headers } = await newPartner('studio');
    expect(
      (
        await api
          .put('/partners/me/schedule')
          .set(headers)
          .send({ work_days: [1, 1], open_hour: 9, close_hour: 18 })
      ).status
    ).toBe(422);
    expect(
      (
        await api
          .put('/partners/me/schedule')
          .set(headers)
          .send({ work_days: [8], open_hour: 9, close_hour: 18 })
      ).status
    ).toBe(422);
    expect(
      (
        await api
          .put('/partners/me/schedule')
          .set(headers)
          .send({ work_days: [1], open_hour: 18, close_hour: 9 })
      ).status
    ).toBe(422);
  });

  test('blocked and non-working days are unavailable; past dates cannot be blocked', async () => {
    const tomorrow = addDays(todayIst(), 1);
    const dayAfter = addDays(todayIst(), 2);
    const workDays = ALL_DAYS.filter((d) => d !== isoWeekday(dayAfter));
    const p = await livePartner('freelancer', {}, { schedule: { work_days: workDays, open_hour: 9, close_hour: 18 } });

    await api
      .post('/partners/me/blocks')
      .set(p.headers)
      .send({ dates: [tomorrow], reason: 'Lohri' })
      .expect(201);
    expect(
      (
        await api
          .post('/partners/me/blocks')
          .set(p.headers)
          .send({ dates: [addDays(todayIst(), -1)] })
      ).status
    ).toBe(422);
    expect((await api.get('/partners/me/blocks').set(p.headers)).body.data).toEqual([{ date: tomorrow, reason: 'Lohri' }]);

    const res = await api.get(`/partners/${p.partner.id}/availability?from=${addDays(todayIst(), -1)}&to=${dayAfter}`);
    expect(res.status).toBe(200);
    expect(res.body.data.booking_unit).toBe('day');
    expect(res.body.data.days.map((d) => [d.available, d.reason])).toEqual([
      [false, 'past'],
      [true, null],
      [false, 'blocked'],
      [false, 'not_working'],
    ]);

    await api.delete(`/partners/me/blocks/${tomorrow}`).set(p.headers).expect(200);
    expect((await api.delete(`/partners/me/blocks/${tomorrow}`).set(p.headers)).status).toBe(404);
  });

  test('studios are hourly: busy_hours and min_hours', async () => {
    const p = await livePartner('studio', { min_hours: 2 }, { schedule: { work_days: ALL_DAYS, open_hour: 9, close_hour: 20 } });
    const tomorrow = addDays(todayIst(), 1);
    const res = await api.get(`/partners/${p.partner.id}/availability?from=${tomorrow}&to=${tomorrow}`);
    expect(res.body.data).toMatchObject({ booking_unit: 'hour', open_hour: 9, close_hour: 20, min_hours: 2 });
    expect(res.body.data.days[0]).toEqual({ date: tomorrow, available: true, reason: null, busy_hours: [] });
  });

  test('range limits and unknown partners', async () => {
    const p = await livePartner('creator');
    const today = todayIst();
    expect((await api.get(`/partners/${p.partner.id}/availability?from=${today}&to=${addDays(today, 100)}`)).status).toBe(422);
    expect((await api.get(`/partners/${p.partner.id}/availability?from=${today}&to=${addDays(today, -1)}`)).status).toBe(422);
    expect((await api.get(`/partners/${crypto.randomUUID()}/availability`)).status).toBe(404);
    const def = await api.get(`/partners/${p.partner.id}/availability`);
    expect(def.body.data.days).toHaveLength(30);
  });
});

// ─────────────────────────── Listings + detail ───────────────────────────

describe('public listings', () => {
  test('only live partners are listed; filters and sort work', async () => {
    const area = `Area ${word()}`;
    const cheap = await livePartner('freelancer', { area, specialties: ['Kids'] }, { packages: [{ name: 'Mini', price: 5000 }] });
    const dear = await livePartner('freelancer', { area, specialties: ['Wedding'] }, { packages: [{ name: 'Grand', price: 90000 }] });
    const draft = await newPartner('freelancer');
    await api.patch('/partners/me').set(draft.headers).send({ area }).expect(200);

    const res = await api.get(`/partners?type=photographer&area=${encodeURIComponent(area)}&sort=price_asc`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((c) => c.id)).toEqual([cheap.partner.id, dear.partner.id]);
    expect(res.body.data[0]).toMatchObject({
      type: 'freelancer',
      starting_price: 5000,
      cover: null,
      specialties: ['Kids'],
      verified: true,
    });
    expect(res.body.meta).toMatchObject({ total: 2, page: 1 });

    const kids = await api.get(`/partners?area=${encodeURIComponent(area)}&category=kids`);
    expect(kids.body.data.map((c) => c.id)).toEqual([cheap.partner.id]);

    const priced = await api.get(`/partners?area=${encodeURIComponent(area)}&price_min=10000`);
    expect(priced.body.data.map((c) => c.id)).toEqual([dear.partner.id]);
  });

  test('suspended partners and blocked owners disappear', async () => {
    const a = await livePartner('creator');
    const b = await livePartner('creator');
    await pool.query("UPDATE partners SET status = 'suspended' WHERE id = $1", [a.partner.id]);
    await pool.query("UPDATE users SET status = 'blocked' WHERE id = $1", [b.user.id]);
    expect((await api.get(`/partners/${a.partner.id}`)).status).toBe(404);
    expect((await api.get(`/partners/${b.partner.id}`)).status).toBe(404);
  });

  test('detail has packages (active only), add-ons and schedule', async () => {
    const p = await livePartner(
      'freelancer',
      { bio: 'Hello' },
      {
        packages: [
          { name: 'Shown', price: 1000 },
          { name: 'Hidden', price: 2000, active: false },
        ],
      }
    );
    const res = await api.get(`/partners/${p.partner.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ bio: 'Hello', work_days: ALL_DAYS, open_hour: 9, close_hour: 20, reviews: [] });
    expect(res.body.data.packages.map((k) => k.name)).toEqual(['Shown']);
    expect(res.body.data.packages[0]).not.toHaveProperty('active');
    expect(res.body.data).not.toHaveProperty('status');
  });

  test('bad query values → 422', async () => {
    expect((await api.get('/partners?type=dj')).status).toBe(422);
    expect((await api.get('/partners?sort=random')).status).toBe(422);
    expect((await api.get('/partners/not-a-uuid')).status).toBe(422);
  });
});

// ─────────────────────────── Favourites ───────────────────────────

describe('favourites', () => {
  test('save, list, remove (idempotent)', async () => {
    const p = await livePartner('creator');
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);

    await api.put(`/me/favourites/${p.partner.id}`).set(headers).expect(200);
    const again = await api.put(`/me/favourites/${p.partner.id}`).set(headers);
    expect(again.body.message).toBe('Already in favourites');

    const list = await api.get('/me/favourites').set(headers);
    expect(list.body.data.map((c) => c.id)).toEqual([p.partner.id]);

    await api.delete(`/me/favourites/${p.partner.id}`).set(headers).expect(200);
    expect((await api.get('/me/favourites').set(headers)).body.data).toEqual([]);
  });

  test('non-live partner → 404; partners cannot save favourites', async () => {
    const draft = await newPartner('creator');
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    expect((await api.put(`/me/favourites/${draft.partner.id}`).set(headers)).status).toBe(404);
    expect((await api.get('/me/favourites').set(draft.headers)).status).toBe(403);
  });
});

// ─────────────────────────── Package details, combos, portfolio albums ───────────────────────────

describe('package details, combos and portfolio albums', () => {
  test('category, badge, description and label-only deliverables', async () => {
    const p = await newPartner('freelancer');
    const res = await api
      .post('/partners/me/packages')
      .set(p.headers)
      .send({
        name: 'Premium Maternity Experience',
        occasion: 'Maternity',
        category: 'maternity',
        badge: 'Best seller',
        description: 'Indoor + outdoor',
        price: 19999,
        deliverables: [{ count: 30, label: '30+ edited HD photos' }, { label: 'One cinematic reel' }],
        bonuses: ['Framed poster 16"x24"'],
      });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ category: 'maternity', badge: 'Best seller', price: 19999, combo: false });
    expect(res.body.data.deliverables[1]).toEqual({ label: 'One cinematic reel' });

    const bad = await api.post('/partners/me/packages').set(p.headers).send({ name: 'X pack', price: 100, category: 'no-such-category' });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].field).toBe('category');
  });

  test('a combo (parts without prices) costs the package price and is booked whole', async () => {
    const p = await livePartner(
      'freelancer',
      {},
      {
        packages: [
          {
            name: 'Journey to Parenthood',
            category: 'maternity',
            price: 39999,
            parts: [
              { name: 'Maternity Shoot', deliverables: [{ label: '30+ edited HD photos' }] },
              { name: 'New Born Shoot', inclusions: ['Props included'] },
            ],
          },
        ],
      }
    );
    const own = (await api.get('/partners/me/packages').set(p.headers)).body.data[0];
    expect(own).toMatchObject({ price: 39999, combo: true });
    expect(own.parts.map((x) => x.price)).toEqual([null, null]);

    // Parts must be all priced or all included
    const mixed = await api
      .post('/partners/me/packages')
      .set(p.headers)
      .send({ name: 'Mixed', price: 1000, parts: [{ name: 'A', price: 500 }, { name: 'B' }] });
    expect(mixed.status).toBe(422);
    expect(
      (
        await api
          .post('/partners/me/packages')
          .set(p.headers)
          .send({ name: 'No price combo', parts: [{ name: 'A' }] })
      ).status
    ).toBe(422);

    const quote = await api.post('/bookings/quote').send({ partner_id: p.partner.id, package_id: own.id, dates: [addDays(todayIst(), 9)] });
    expect(quote.status).toBe(200);
    expect(quote.body.data.total).toBe(39999);
    const picked = await api
      .post('/bookings/quote')
      .send({ partner_id: p.partner.id, package_id: own.id, part_ids: [own.parts[0].id], dates: [addDays(todayIst(), 9)] });
    expect(picked.status).toBe(422);
  });

  test('portfolio albums: saved by name, shown grouped and flat; not together with portfolio', async () => {
    const p = await newPartner('freelancer');
    const albums = [
      { name: 'Maternity', photos: photos(2) },
      { name: 'New Born', photos: ['https://cdn.example.com/nb1.jpg'] },
    ];
    const res = await api
      .patch('/partners/me')
      .set(p.headers)
      .send({ display_name: 'Tango Babystories', area: 'Palam Vihar', portfolio_albums: albums });
    expect(res.status).toBe(200);
    const me = (await api.get('/partners/me').set(p.headers)).body.data;
    expect(me.portfolio_albums).toEqual(albums);
    expect(me.portfolio).toEqual([...photos(2), 'https://cdn.example.com/nb1.jpg']);

    const both = await api
      .patch('/partners/me')
      .set(p.headers)
      .send({ portfolio: photos(3), portfolio_albums: albums });
    expect(both.status).toBe(422);
    const dup = await api
      .patch('/partners/me')
      .set(p.headers)
      .send({
        portfolio_albums: [
          { name: 'Kids', photos: photos(1) },
          { name: 'kids', photos: photos(1) },
        ],
      });
    expect(dup.status).toBe(422);

    // A flat portfolio replaces the albums
    await api
      .patch('/partners/me')
      .set(p.headers)
      .send({ portfolio: photos(3) })
      .expect(200);
    expect((await api.get('/partners/me').set(p.headers)).body.data.portfolio_albums).toEqual([]);
  });

  test('main package → sub packages → add-ons, on the profile and in booking', async () => {
    const p = await livePartner('freelancer', {}, { packages: [{ name: 'Loose package', price: 5000 }] });
    const group = await api
      .post('/partners/me/package-groups')
      .set(p.headers)
      .send({
        name: 'Maternity Photography Package 2026-27',
        category: 'maternity',
        booking_amount: 5000,
        facilities: [{ name: 'Designer maternity gowns' }, { name: 'Professional hair & makeup', optional: true }],
        terms: [{ title: 'Delivery', points: ['Within 15 working days'] }],
      });
    expect(group.status).toBe(201);
    const gid = group.body.data.id;
    const mini = (await api.post('/partners/me/packages').set(p.headers).send({ group_id: gid, name: 'Maternity Mini', price: 6999 })).body
      .data;
    const premium = (await api.post('/partners/me/packages').set(p.headers).send({ group_id: gid, name: 'Premium', price: 19999 })).body
      .data;
    const home = (
      await api.post('/partners/me/addons').set(p.headers).send({ group_id: gid, name: 'Home shoot', price: 3000, kind: 'travel' })
    ).body.data;
    const makeup = (
      await api
        .post('/partners/me/addons')
        .set(p.headers)
        .send({ package_id: premium.id, name: 'Hair & makeup', price: 2500, kind: 'makeup' })
    ).body.data;
    expect(home).toMatchObject({ group_id: gid, package_id: null });
    expect(
      (await api.post('/partners/me/addons').set(p.headers).send({ group_id: gid, package_id: premium.id, name: 'Both', price: 1 })).status
    ).toBe(422);

    const g = (await api.get(`/partners/me/package-groups/${gid}`).set(p.headers)).body.data;
    expect(g).toMatchObject({ booking_amount: 5000, starting_price: 6999, addons: [expect.objectContaining({ name: 'Home shoot' })] });
    expect(g.facilities[1]).toEqual({ name: 'Professional hair & makeup', description: null, optional: true });
    expect(g.packages.map((k) => k.name)).toEqual(['Maternity Mini', 'Premium']);
    expect(g.packages[1].addons.map((a) => a.name)).toEqual(['Hair & makeup']);
    const profile = (await api.get(`/partners/${p.partner.id}`)).body.data;
    expect(profile.package_groups).toHaveLength(1);
    expect(profile.packages).toHaveLength(3); // flat list still has everything

    // Add-ons only go with their package
    const quote = (body) => api.post('/bookings/quote').send({ partner_id: p.partner.id, dates: [addDays(todayIst(), 9)], ...body });
    expect((await quote({ package_id: premium.id, addon_ids: [home.id, makeup.id] })).body.data.total).toBe(19999 + 3000 + 2500);
    expect((await quote({ package_id: mini.id, addon_ids: [home.id] })).status).toBe(200);
    expect((await quote({ package_id: mini.id, addon_ids: [makeup.id] })).status).toBe(422);
    const loose = profile.packages.find((k) => k.name === 'Loose package');
    expect((await quote({ package_id: loose.id, addon_ids: [home.id] })).status).toBe(422);

    // Deleting a main package that still has sub packages is refused
    expect((await api.delete(`/partners/me/package-groups/${gid}`).set(p.headers)).body.code).toBe('GROUP_NOT_EMPTY');
  });

  test('the Tango Babystories file: 3 main packages, 8 sub packages, add-ons', async () => {
    const { validationResult } = require('express-validator');
    const rules = require('../src/validations/partner.validation');
    const data = require('../scripts/data/tango-babystories-packages.json');
    expect(data.map((g) => g.packages.length)).toEqual([3, 2, 3]);
    const check = async (chain, body) => {
      const req = { body: JSON.parse(JSON.stringify(body)) };
      for (const rule of chain) await rule.run(req);
      expect(validationResult(req).array()).toEqual([]);
    };
    const p = await newPartner('freelancer');
    for (const { packages, addons, ...group } of data) {
      await check(rules.createGroup, group);
      const gid = (await api.post('/partners/me/package-groups').set(p.headers).send(group).expect(201)).body.data.id;
      for (const sub of packages) {
        await check(rules.createPackage, sub);
        await api
          .post('/partners/me/packages')
          .set(p.headers)
          .send({ ...sub, group_id: gid })
          .expect(201);
      }
      for (const a of addons)
        await api
          .post('/partners/me/addons')
          .set(p.headers)
          .send({ ...a, group_id: gid })
          .expect(201);
    }
    const groups = (await api.get('/partners/me/package-groups').set(p.headers)).body.data;
    expect(groups.map((g) => [g.booking_amount, g.packages.length, g.addons.length])).toEqual([
      [5000, 3, 1],
      [3000, 2, 1],
      [3000, 3, 1],
    ]);
    expect(groups[0].packages.find((k) => k.name === 'Journey to Parenthood')).toMatchObject({ price: 39999, combo: true });
    expect(groups.flatMap((g) => g.packages).filter((k) => k.badge === 'Best seller')).toHaveLength(3);
  });
});
