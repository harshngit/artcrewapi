// Set 1: categories, cities, home feed, search suggestions, admin masters and banners.
const crypto = require('crypto');
const { api, pool, createUser, loginSession } = require('./helpers');

const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const word = () => `zq${crypto.randomBytes(4).toString('hex')}`;
const staff = async (role) => (await loginSession((await createUser(role)).user)).headers;

const livePartner = async (profile) => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: 'freelancer' });
  const { headers } = await loginSession(user);
  await api
    .patch('/partners/me')
    .set(headers)
    .send({ area: 'Model Town', portfolio: photos, day_rate: 20000, ...profile })
    .expect(200);
  await pool.query("UPDATE partners SET status = 'live', live_at = NOW() WHERE id = $1", [partner.id]);
  return partner;
};

describe('categories and cities', () => {
  test('seeded categories in 3 languages; a keyword tag puts a partner in the category', async () => {
    const tag = word();
    const p = await livePartner({ display_name: `Haldi Clicks ${tag}`, area: `Area ${tag}`, specialties: ['Haldi'] });

    const res = await api.get('/categories');
    expect(res.status).toBe(200);
    const wedding = res.body.data.find((c) => c.slug === 'wedding');
    expect(wedding).toMatchObject({
      name: 'Wedding',
      names: { en: 'Wedding', hi: 'शादी', pa: 'ਵਿਆਹ' },
      partner_types: ['freelancer', 'studio'],
    });
    expect(wedding.partner_count).toBeGreaterThanOrEqual(1);
    expect(wedding.keywords).toBeUndefined();
    expect((await api.get('/categories?lang=pa')).body.data.find((c) => c.slug === 'wedding').name).toBe('ਵਿਆਹ');
    expect((await api.get('/categories?type=creator')).body.data.map((c) => c.slug)).toContain('reels-content');
    expect((await api.get('/categories?type=creator')).body.data.map((c) => c.slug)).not.toContain('wedding');

    // GET /partners?category=<slug> uses the category's keywords; city filter by slug
    const list = await api.get(`/partners?category=wedding&city=ludhiana&area=${encodeURIComponent(`Area ${tag}`)}`);
    expect(list.body.data.map((c) => c.id)).toEqual([p.id]);
    expect((await api.get('/partners?city=nowhere')).body.code).toBe('CITY_NOT_FOUND');
  });

  test('cities list the active ones', async () => {
    const res = await api.get('/cities');
    expect(res.body.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: 'ludhiana', name: 'Ludhiana', state: 'Punjab' })])
    );
    expect(res.body.data[0].code).toBeUndefined();
  });
});

describe('home feed and suggestions', () => {
  test('featured (set by admin) and new sections; banners with links; cache refreshed by admin changes', async () => {
    const tag = word();
    const p = await livePartner({ display_name: `Featured ${tag}` });
    const admin = await staff('admin');

    let home = (await api.get('/home?city=ludhiana')).body.data;
    expect(home.city).toMatchObject({ slug: 'ludhiana' });
    expect(home.categories.length).toBeGreaterThan(5);

    const until = new Date(Date.now() + 7 * 86400000).toISOString();
    await api.patch(`/admin/partners/${p.id}`).set(admin).send({ featured_until: until }).expect(200);
    home = (await api.get('/home')).body.data;
    const featured = home.sections.find((s) => s.key === 'featured');
    expect(featured.partners.map((c) => c.id)).toContain(p.id);
    expect(home.sections.every((s) => s.partners.length > 0)).toBe(true);

    // Banner linking to a category shows up; a past one does not
    const banner = await api
      .post('/admin/banners')
      .set(admin)
      .send({ title: `Season ${tag}`, image_url: 'https://cdn.example.com/cms/b.jpg', link_type: 'category', link_value: 'wedding' });
    expect(banner.status).toBe(201);
    await api
      .post('/admin/banners')
      .set(admin)
      .send({
        title: `Old ${tag}`,
        image_url: 'https://cdn.example.com/cms/c.jpg',
        starts_at: '2020-01-01T00:00:00Z',
        ends_at: '2020-02-01T00:00:00Z',
      })
      .expect(201);
    const banners = (await api.get('/home')).body.data.banners.filter((b) => b.title.endsWith(tag));
    expect(banners).toEqual([expect.objectContaining({ title: `Season ${tag}`, link: { type: 'category', value: 'wedding' } })]);

    // Links must point at something real
    const bad = await api
      .post('/admin/banners')
      .set(admin)
      .send({ title: 'Bad link', image_url: 'https://cdn.example.com/cms/d.jpg', link_type: 'partner', link_value: crypto.randomUUID() });
    expect(bad.status).toBe(422);
    await api.patch(`/admin/banners/${banner.body.data.id}`).set(admin).send({ is_active: false }).expect(200);
    expect((await api.get('/home')).body.data.banners.filter((b) => b.title.endsWith(tag))).toHaveLength(0);
  });

  test('autocomplete: partners, categories and areas', async () => {
    const tag = word();
    await livePartner({ display_name: `Lens ${tag}`, area: `Sarabha ${tag}` });
    const res = await api.get(`/search/suggest?q=${tag}`);
    expect(res.status).toBe(200);
    expect(res.body.data.partners.map((x) => x.name)).toEqual([`Lens ${tag}`]);
    expect(res.body.data.areas).toEqual([{ area: `Sarabha ${tag}`, partner_count: 1 }]);
    expect((await api.get('/search/suggest?q=wed')).body.data.categories.map((c) => c.slug)).toContain('wedding');
    expect((await api.get('/search/suggest?q=a')).body.data).toEqual({ partners: [], categories: [], areas: [] });
  });
});

describe('admin masters', () => {
  test('categories: support reads, admin creates / edits / deletes; slugs unique', async () => {
    const slug = word();
    const admin = await staff('admin');
    const support = await staff('support');
    expect((await api.get('/admin/categories').set(support)).status).toBe(200);
    expect((await api.post('/admin/categories').set(support).send({ slug, name: 'Nope' })).status).toBe(403);

    const created = await api
      .post('/admin/categories')
      .set(admin)
      .send({ slug, name: 'Newborn', name_hi: 'नवजात', keywords: ['Newborn', ' INFANT '], partner_types: ['freelancer'] });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ slug, keywords: ['newborn', 'infant'], is_active: true });
    expect((await api.post('/admin/categories').set(admin).send({ slug, name: 'Again' })).body.code).toBe('SLUG_TAKEN');

    await api.patch(`/admin/categories/${slug}`).set(admin).send({ is_active: false }).expect(200);
    expect((await api.get('/categories')).body.data.map((c) => c.slug)).not.toContain(slug);
    await api.delete(`/admin/categories/${created.body.data.id}`).set(admin).expect(200);
    expect((await api.delete(`/admin/categories/${created.body.data.id}`).set(admin)).status).toBe(404);
  });

  test('cities: add inactive, the last active city cannot be switched off', async () => {
    const admin = await staff('admin');
    const ludhiana = (await api.get('/admin/cities').set(admin)).body.data.find((c) => c.slug === 'ludhiana');
    const actives = (await api.get('/cities')).body.data.length;
    if (actives === 1) {
      expect((await api.patch(`/admin/cities/${ludhiana.id}`).set(admin).send({ is_active: false })).body.code).toBe('LAST_CITY');
    }
    const slug = word();
    const c = await api.post('/admin/cities').set(admin).send({ name: 'Jalandhar', slug, state: 'Punjab', code: 'jal', is_active: false });
    expect(c.status).toBe(201);
    expect(c.body.data).toMatchObject({ code: 'JAL', is_active: false });
    expect((await api.get('/cities')).body.data.map((x) => x.slug)).not.toContain(slug);
  });

  test('site images: only admins get a cms upload URL', async () => {
    const res = await api
      .post('/uploads')
      .set(await staff('admin'))
      .send({ kind: 'cms', content_type: 'image/png', size_bytes: 100 });
    expect(res.status).toBe(201);
    expect(res.body.data.key).toMatch(/^cms\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.png$/);
    const client = (await loginSession((await createUser('customer')).user)).headers;
    expect((await api.post('/uploads').set(client).send({ kind: 'cms', content_type: 'image/png', size_bytes: 100 })).status).toBe(403);
  });
});
