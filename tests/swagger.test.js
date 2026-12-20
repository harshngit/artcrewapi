const SwaggerParser = require('@apidevtools/swagger-parser');
const spec = require('../src/config/swagger');
const { mounts } = require('../src/routes');

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

// Every route under /api/v1 as "METHOD /path/{param}", read from the mounted module routers.
const collectRoutes = () => {
  const routes = new Set();
  for (const [base, router] of mounts) {
    for (const layer of router.stack) {
      if (!layer.route) continue; // router.use(...) middleware
      const sub = layer.route.path === '/' ? '' : layer.route.path;
      const full = `${base}${sub}`.replace(/[:*]([A-Za-z0-9_]+)/g, '{$1}'); // :id and *key (wildcard) params
      for (const method of Object.keys(layer.route.methods)) {
        if (METHODS.includes(method)) routes.add(`${method.toUpperCase()} ${full}`);
      }
    }
  }
  return routes;
};

const collectSpecOperations = () => {
  const ops = new Set();
  for (const [p, item] of Object.entries(spec.paths)) {
    for (const method of METHODS) if (item[method]) ops.add(`${method.toUpperCase()} ${p}`);
  }
  return ops;
};

describe('OpenAPI spec', () => {
  test('is a valid OpenAPI 3 document', async () => {
    await expect(SwaggerParser.validate(JSON.parse(JSON.stringify(spec)))).resolves.toBeDefined();
  });

  test('every mounted route is documented', () => {
    const documented = collectSpecOperations();
    const missing = [...collectRoutes()].filter((r) => !documented.has(r));
    if (missing.length) throw new Error(`Routes missing from the spec:\n  ${missing.join('\n  ')}`);
  });

  test('every documented path has a real route', () => {
    const real = collectRoutes();
    const orphans = [...collectSpecOperations()].filter((op) => !real.has(op));
    if (orphans.length) throw new Error(`Spec operations without a route:\n  ${orphans.join('\n  ')}`);
  });

  test('every operation has summary, tags, x-roles and error responses', () => {
    const problems = [];
    for (const [p, item] of Object.entries(spec.paths)) {
      for (const method of METHODS) {
        const op = item[method];
        if (!op) continue;
        const id = `${method.toUpperCase()} ${p}`;
        if (!op.summary) problems.push(`${id}: no summary`);
        if (!op.description) problems.push(`${id}: no description`);
        if (!op.tags || !op.tags.length) problems.push(`${id}: no tag`);
        if (!Array.isArray(op['x-roles']) || !op['x-roles'].length) problems.push(`${id}: no x-roles`);
        if (!Object.keys(op.responses || {}).some((c) => c >= 400)) problems.push(`${id}: no error responses`);
        const isPublic = Array.isArray(op.security) && op.security.length === 0;
        if (isPublic !== op['x-roles']?.includes('public')) problems.push(`${id}: security [] must match x-roles public`);
      }
    }
    if (problems.length) throw new Error(problems.join('\n'));
  });

  test('tags are the fixed module order and every used tag is declared', () => {
    expect(spec.tags.map((t) => t.name)).toEqual([
      'Auth',
      'Me',
      'Partners',
      'KYC',
      'Catalogue',
      'Discovery',
      'Uploads',
      'Enquiries',
      'Quotations',
      'Bookings',
      'Payments',
      'Notifications',
      'Chat',
      'Disputes',
      'Galleries',
      'Albums',
      'Support',
      'Admin · Auth',
      'Admin · Dashboard',
      'Admin · Users',
      'Admin · Partners',
      'Admin · KYC',
      'Admin · Bookings',
      'Admin · Enquiries',
      'Admin · Galleries',
      'Admin · Payments',
      'Admin · Payouts',
      'Admin · Disputes',
      'Admin · Support',
      'Admin · Reviews',
      'Admin · Search',
      'Admin · Masters',
      'Admin · Audit',
    ]);
    const declared = new Set(spec.tags.map((t) => t.name));
    const used = Object.values(spec.paths).flatMap((item) => METHODS.flatMap((m) => (item[m] ? item[m].tags : [])));
    expect(used.filter((t) => !declared.has(t))).toEqual([]);
  });
});
