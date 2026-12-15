// Unified OpenAPI 3.0 spec for the whole system (app + admin).
//
// HOW TO DOCUMENT AN ENDPOINT
//   Put a `@swagger` JSDoc block directly above the route in src/routes/<module>.routes.js.
//   Paths are written WITHOUT /api/v1 (it is part of the server URL). Every operation needs:
//   summary, description, tags, x-roles, request examples, and every response it can return.
//   Public endpoints set `security: []`; everything else inherits bearerAuth.
//   Reuse src/docs/components.js (schemas, responses, parameters) instead of repeating shapes.
//   The route-coverage test (tests/swagger.test.js) fails if a route is undocumented or vice versa.
//
// This file must NOT require ./env (that validates secrets); `npm run docs:export` runs without them.
const path = require('path');
const swaggerJsdoc = require('swagger-jsdoc');
const { version } = require('../../package.json');
const { schemas, responses, parameters, securitySchemes } = require('../docs/components');

const port = parseInt(process.env.PORT, 10) || 5000;
const serverUrls = (process.env.SWAGGER_SERVERS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const servers = (serverUrls.length ? serverUrls : [`http://localhost:${port}/api/v1`]).map((url) => ({ url }));

// Tags in display order, grouped by module.
// FUTURE MODULES: append their tags here in module order, e.g.
//   { name: 'Partners', description: 'Partner profile, KYC, portfolio' },
//   { name: 'Catalogue', description: 'Packages, sub-packages, add-ons' },
//   { name: 'Discovery', description: 'Listing, search, availability' },
//   { name: 'Bookings', description: 'Quote, book, accept / decline / cancel / complete' },
//   { name: 'Payments', description: 'Advance, webhooks, invoices' },
//   { name: 'Notifications' }, { name: 'Reviews' }, { name: 'Chat' },
//   { name: 'Admin · Partners' }, { name: 'Admin · Bookings' }, ...
// Admin tags go after the app tags so the app team sees their endpoints first.
const tags = [
  { name: 'Auth', description: 'Register, login, password reset, tokens (app users)' },
  { name: 'Me', description: 'Signed-in user: profile, password, sessions, addresses, preferences, push devices' },
  { name: 'Admin · Auth', description: 'Staff (admin / support / finance) login' },
  { name: 'Admin · Users', description: 'User management (admin; support is read-only)' },
];

const definition = {
  openapi: '3.0.3',
  info: {
    title: 'Art Crew API',
    version,
    contact: { name: 'Art Crew Dev Team', email: 'dev@artcrew.in' },
    description: `
Marketplace API for Art Crew (Ludhiana): clients book studios, freelancers and content creators.

Every endpoint is under **\`/api/v1\`** and returns one JSON shape:

\`\`\`json
{ "success": true,  "message": "...", "data": { }, "meta": { } }
{ "success": false, "message": "...", "code": "EMAIL_TAKEN", "errors": [{ "field": "...", "message": "..." }] }
\`\`\`

### Try it
1. **POST /auth/register** (or **POST /auth/login**) and copy \`data.tokens.access_token\`.
2. Click **Authorize** (top right), paste the token, then call any 🔒 endpoint. It stays saved across reloads.
3. Staff: **POST /auth/admin/login** with the seeded admin.

### Tokens
- \`access_token\` lives ~15 min. On **401** call **POST /auth/refresh** once with the \`refresh_token\`; if that fails, log out.
- Every refresh returns a **new** refresh token: always store the latest one.

### Roles (\`x-roles\` on each operation)
\`customer\` (client app), \`vendor_owner\` (partner app), \`vendor_member\`, \`admin\`, \`support\`, \`finance\` (admin panel). \`public\` = no token.

Raw spec: [/api-docs.json](/api-docs.json) · committed copy: \`docs/api/openapi.json\`.
`,
  },
  servers,
  tags,
  security: [{ bearerAuth: [] }],
  components: { securitySchemes, schemas, responses, parameters },
};

module.exports = swaggerJsdoc({
  definition,
  apis: [path.join(__dirname, '..', 'routes', '*.js').replace(/\\/g, '/')],
});
