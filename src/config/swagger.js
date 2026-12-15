// Swagger / OpenAPI setup.
//
// HOW TO DOCUMENT A NEW ENDPOINT
//   Put a `@swagger` JSDoc block directly above the route in src/routes/<module>.routes.js
//   (copy one from auth.routes.js). Paths are written WITHOUT the /api/v1 prefix — it's part
//   of the server URL below. Reuse the shared pieces defined here instead of repeating them:
//     schemas:    $ref: '#/components/schemas/User'   (User, Tokens, LoginResult, Address, ...)
//     responses:  $ref: '#/components/responses/Unauthorized'  (BadRequest, Unauthorized,
//                 Forbidden, NotFound, Conflict, ValidationError, TooManyRequests)
//     params:     $ref: '#/components/parameters/IdParam'  (IdParam, PageParam, LimitParam)
//     auth:       security: [{ BearerAuth: [] }]
//   Restart the server (nodemon does it) and refresh /api-docs.
const path = require('path');
const swaggerJsdoc = require('swagger-jsdoc');
const env = require('./env');

const servers = [{ url: `${env.apiBaseUrl}/api/v1`, description: env.isProd ? 'Production' : 'Current server' }];
if (env.apiProdUrl && env.apiProdUrl !== env.apiBaseUrl) {
  servers.push({ url: `${env.apiProdUrl}/api/v1`, description: 'Production' });
}

const errorBody = (message) => ({
  type: 'object',
  properties: {
    success: { type: 'boolean', example: false },
    message: { type: 'string', example: message },
  },
});

const definition = {
  openapi: '3.0.3',
  info: {
    title: 'ArtCrew — Photography Marketplace API',
    version: '0.1.0',
    contact: { name: 'ArtCrew Dev Team', email: 'aniket@asynk.in' },
    description: `
All endpoints are under **\`/api/v1\`** and return JSON in one shape:

\`\`\`json
{ "success": true,  "message": "...", "data": { }, "meta": { } }      // meta only on paginated lists
{ "success": false, "message": "...", "errors": [{ "field": "...", "message": "..." }] }
\`\`\`

### Quick start (try it here)
1. **POST /auth/otp/send** with \`{ "phone": "9876543210" }\`. In development the code comes back as \`data.dev_otp\`.
2. **POST /auth/otp/verify** with \`{ "phone": "9876543210", "otp": "<dev_otp>", "app": "customer" }\`.
   This one call is **both login and signup**: a new number gets an account (\`is_new_user: true\`, HTTP 201).
3. Copy \`data.tokens.access_token\`, click **Authorize** (top right), paste it, and call any 🔒 endpoint.
   The token stays saved across page reloads.

Admin panel: **POST /auth/admin/login** with the seeded admin (\`ADMIN_EMAIL\` / \`ADMIN_PASSWORD\` from \`.env\`).

### Tokens
- \`access_token\` lives ~15 min. On **401 "Access token expired"** call **POST /auth/refresh** with the \`refresh_token\`.
- Every refresh returns a **new** refresh token: always store the latest one. Re-using an old one logs that device out.

### Roles & apps
| app sent at login | role of a new account | who may sign in |
|---|---|---|
| \`customer\` | customer | customer |
| \`vendor\` | vendor_owner | vendor_owner, vendor_member |
| admin panel (/auth/admin/login) | (created by an admin) | admin, support, finance |

### Conventions
- Pagination: \`?page=1&limit=20\` (max 100) → \`meta: { page, limit, total, total_pages }\`
- Phone numbers: send 10 digits, \`0\`-prefixed or \`+91…\`; stored and returned as E.164 (\`+919876543210\`).
- Languages: \`en\`, \`hi\`, \`pa\`. IDs are UUIDs. Deletes are soft deletes.

Raw spec for Postman: [/api-docs.json](/api-docs.json) (Postman → Import → Link).
`,
  },
  servers,
  tags: [
    { name: 'Auth', description: 'OTP login / signup, social login, admin login, tokens' },
    { name: 'Me — Profile', description: 'Logged-in user profile, password, sessions, account deletion' },
    { name: 'Me — Addresses', description: 'Saved locations' },
    { name: 'Me — Preferences & Devices', description: 'Preferences and FCM push tokens' },
    { name: 'Admin — Users', description: 'User management (admin; support is read-only)' },
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Paste the `access_token` from /auth/otp/verify, /auth/social or /auth/admin/login',
      },
    },

    parameters: {
      IdParam: { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
      PageParam: { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
      LimitParam: { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
    },

    responses: {
      BadRequest: { description: 'Bad request', content: { 'application/json': { schema: errorBody('Nothing to update') } } },
      Unauthorized: { description: 'Missing, invalid or expired token / session', content: { 'application/json': { schema: errorBody('Access token expired') } } },
      Forbidden: { description: 'Not allowed for this role / account blocked', content: { 'application/json': { schema: errorBody('You do not have permission to perform this action') } } },
      NotFound: { description: 'Not found', content: { 'application/json': { schema: errorBody('User not found') } } },
      Conflict: { description: 'Duplicate value', content: { 'application/json': { schema: errorBody('Email is already registered') } } },
      TooManyRequests: {
        description: 'Rate limited',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean', example: false },
                message: { type: 'string', example: 'Please wait 24s before requesting another OTP' },
                retry_after: { type: 'integer', example: 24, description: 'Seconds to wait (OTP limits only)' },
              },
            },
          },
        },
      },
      ValidationError: {
        description: 'Validation failed',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean', example: false },
                message: { type: 'string', example: 'Validation failed' },
                errors: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { field: { type: 'string', example: 'phone' }, message: { type: 'string', example: 'Invalid phone number' } },
                  },
                },
              },
            },
          },
        },
      },
    },

    schemas: {
      Success: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Done' },
        },
      },
      PaginationMeta: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 57 },
          total_pages: { type: 'integer', example: 3 },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', example: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90' },
          name: { type: 'string', nullable: true, example: 'Harpreet Singh' },
          phone: { type: 'string', nullable: true, example: '+919876543210' },
          email: { type: 'string', nullable: true, example: 'harpreet@example.com' },
          role: { type: 'string', enum: ['customer', 'vendor_owner', 'vendor_member', 'admin', 'support', 'finance'], example: 'customer' },
          status: { type: 'string', enum: ['active', 'blocked', 'deleted'], example: 'active' },
          profile_image: { type: 'string', nullable: true, example: null },
          language: { type: 'string', enum: ['en', 'hi', 'pa'], example: 'en' },
          city_id: { type: 'string', format: 'uuid', nullable: true },
          city_name: { type: 'string', nullable: true, example: 'Ludhiana' },
          is_phone_verified: { type: 'boolean', example: true },
          is_email_verified: { type: 'boolean', example: false },
          auth_provider: { type: 'string', enum: ['phone', 'email', 'google', 'apple', 'password'], example: 'phone' },
          has_password: { type: 'boolean', example: false },
          google_linked: { type: 'boolean', example: false },
          apple_linked: { type: 'boolean', example: false },
          last_login_at: { type: 'string', format: 'date-time', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
          updated_at: { type: 'string', format: 'date-time' },
          deleted_at: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      Tokens: {
        type: 'object',
        properties: {
          access_token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
          refresh_token: { type: 'string', example: 'q8VbP3x...' },
          token_type: { type: 'string', example: 'Bearer' },
          expires_in: { type: 'integer', example: 900, description: 'Access token lifetime in seconds' },
        },
      },
      LoginResult: {
        type: 'object',
        properties: {
          user: { $ref: '#/components/schemas/User' },
          tokens: { $ref: '#/components/schemas/Tokens' },
          is_new_user: { type: 'boolean', example: true, description: 'true → show the "complete your profile" step' },
        },
      },
      DeviceInfo: {
        type: 'object',
        description: 'Optional at login — registers the session and push token together',
        properties: {
          platform: { type: 'string', enum: ['android', 'ios', 'web'], example: 'android' },
          device_name: { type: 'string', example: 'Pixel 8' },
          fcm_token: { type: 'string', example: 'fcm-registration-token' },
        },
      },
      Session: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          app: { type: 'string', enum: ['customer', 'vendor', 'admin'] },
          platform: { type: 'string', nullable: true, enum: ['android', 'ios', 'web'] },
          device_name: { type: 'string', nullable: true },
          user_agent: { type: 'string', nullable: true },
          ip_address: { type: 'string', nullable: true },
          last_used_at: { type: 'string', format: 'date-time' },
          created_at: { type: 'string', format: 'date-time' },
          is_current: { type: 'boolean' },
        },
      },
      AddressInput: {
        type: 'object',
        properties: {
          label: { type: 'string', example: 'Home' },
          line1: { type: 'string', example: '12, Model Town Extension' },
          line2: { type: 'string', nullable: true },
          landmark: { type: 'string', nullable: true, example: 'Near Krishna Mandir' },
          area: { type: 'string', nullable: true, example: 'Model Town' },
          city_id: { type: 'string', format: 'uuid', nullable: true },
          city_name: { type: 'string', nullable: true, example: 'Ludhiana', description: 'Free text when the city is not in the master list' },
          state: { type: 'string', nullable: true, example: 'Punjab' },
          pincode: { type: 'string', nullable: true, example: '141002' },
          lat: { type: 'number', nullable: true, example: 30.8909 },
          lng: { type: 'number', nullable: true, example: 75.8573 },
          is_default: { type: 'boolean', example: false },
        },
      },
      Address: {
        allOf: [
          { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } },
          { $ref: '#/components/schemas/AddressInput' },
          { type: 'object', properties: { created_at: { type: 'string', format: 'date-time' }, updated_at: { type: 'string', format: 'date-time' } } },
        ],
      },
      Preferences: {
        type: 'object',
        properties: {
          categories: { type: 'array', items: { type: 'string' }, example: ['wedding', 'pre-wedding'] },
          styles: { type: 'array', items: { type: 'string' }, example: ['candid', 'cinematic'] },
          budget_min: { type: 'number', nullable: true, example: 50000 },
          budget_max: { type: 'number', nullable: true, example: 200000 },
          notification_settings: {
            type: 'object',
            additionalProperties: { type: 'boolean' },
            example: { push: true, sms: true, email: true, whatsapp: false },
            description: 'Merged key-by-key: send only the channels you want to change',
          },
        },
      },
      Device: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          fcm_token: { type: 'string' },
          platform: { type: 'string', enum: ['android', 'ios', 'web'] },
          app: { type: 'string', enum: ['customer', 'vendor', 'admin'] },
          device_name: { type: 'string', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
          updated_at: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
};

module.exports = swaggerJsdoc({
  definition,
  apis: [path.join(__dirname, '..', 'routes', '*.js').replace(/\\/g, '/')],
});
