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

// Tags in display order, grouped by module. New modules add their tag here in module order (and in
// tests/swagger.test.js). Admin tags go after the app tags so the app team sees their endpoints first.
const tags = [
  { name: 'Auth', description: 'Phone OTP, register, login, Google, password reset, tokens (app users)' },
  { name: 'Me', description: 'Signed-in user: profile, phone, password, sessions, addresses, preferences, push devices' },
  { name: 'Partners', description: 'Partner app: my profile, submit for review, schedule, days off' },
  { name: 'KYC', description: 'Partner app: identity and payout documents (private uploads), status' },
  { name: 'Catalogue', description: 'Partner app: packages (with events) and add-ons' },
  {
    name: 'Discovery',
    description: 'Client app: home feed, categories, cities, listings, partner profile, search + autocomplete, availability, favourites',
  },
  { name: 'Uploads', description: 'Pre-signed image uploads' },
  { name: 'Enquiries', description: 'Client: send an enquiry to partners. Partner: inbox, CRM status, notes, follow-ups, customers' },
  { name: 'Quotations', description: 'Partner quotes an enquiry; client compares, accepts (→ booking) or declines' },
  { name: 'Bookings', description: 'Quote, hold, accept / decline, cancel, reschedule, complete, review, invoice' },
  { name: 'Payments', description: 'Razorpay advance payment, webhook, test mode' },
  { name: 'Notifications', description: 'In-app notifications (also pushed and sent live)' },
  { name: 'Chat', description: 'Booking chat: threads, messages, photos, read receipts; live over WebSocket /api/v1/ws' },
  { name: 'Disputes', description: 'Report a problem with a booking; follow it to resolution' },
  { name: 'Galleries', description: 'Photo / video delivery: folders, uploads, publish, selection, downloads, share links, face search' },
  { name: 'Albums', description: 'Album proofing: design versions, page comments, approval' },
  { name: 'Support', description: 'Support tickets: raise, conversation, close / reopen, rate' },
  { name: 'Admin · Auth', description: 'Staff (admin / support / finance) login' },
  { name: 'Admin · Dashboard', description: 'Totals, money, work queues, daily chart' },
  { name: 'Admin · Users', description: 'User management (admin; support is read-only)' },
  { name: 'Admin · Partners', description: 'Partner review: approve, suspend, send back' },
  { name: 'Admin · KYC', description: 'KYC review: documents, approve, reject' },
  { name: 'Admin · Bookings', description: 'All bookings, chat, staff cancel and refund' },
  { name: 'Admin · Enquiries', description: 'All enquiries and their quotations' },
  { name: 'Admin · Galleries', description: 'Deliveries: galleries, late ones' },
  { name: 'Admin · Payments', description: 'Advances and refunds, CSV export, retry failed refunds' },
  { name: 'Admin · Payouts', description: 'Money owed to partners for completed shoots; record transfers' },
  { name: 'Admin · Disputes', description: 'Reported problems: assign, notes, resolve / reject, refund' },
  { name: 'Admin · Support', description: 'Support queue: tickets, SLA, assignment, replies, internal notes, stats' },
  { name: 'Admin · Reviews', description: 'Moderate reviews (hide / restore)' },
  { name: 'Admin · Search', description: 'Search vocabulary: synonyms, stop words, type words' },
  { name: 'Admin · Masters', description: 'Categories, cities and home banners' },
  { name: 'Admin · Audit', description: 'Who did what, when' },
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
1. Sign up: **POST /auth/otp/send** → **POST /auth/otp/verify** (dev returns \`dev_otp\`) → **POST /auth/register** with the
   \`verification_token\`. Or **POST /auth/login**. Copy \`data.tokens.access_token\`.
2. Click **Authorize** (top right), paste the token, then call any 🔒 endpoint. It stays saved across reloads.
3. Staff: **POST /auth/admin/login** with the seeded admin.

### Tokens
- \`access_token\` lives ~15 min. On **401** call **POST /auth/refresh** once with the \`refresh_token\`; if that fails, log out.
- Every refresh returns a **new** refresh token: always store the latest one.

### Conventions
- JSON fields are snake_case. Money is whole rupees (integers). Dates are \`YYYY-MM-DD\` and hours 0–24, both in IST.
- Lists take \`?page=&limit=\` and return \`meta: { page, limit, total, total_pages }\`.
- Partner types: \`studio\`, \`freelancer\` (the app's "photographer"), \`creator\`. Only \`live\` partners are public.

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
