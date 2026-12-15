// Shared OpenAPI components: referenced from the @swagger blocks in src/routes/*.routes.js.
//   schemas:   $ref: '#/components/schemas/User'
//   responses: $ref: '#/components/responses/Unauthorized'
//   params:    $ref: '#/components/parameters/IdParam'

const uuid = (example) => ({ type: 'string', format: 'uuid', ...(example ? { example } : {}) });
const dateTime = { type: 'string', format: 'date-time', example: '2026-12-15T10:30:00.000Z' };

const errorExample = (message, code, extra = {}) => ({ success: false, message, code, ...extra });

const errorResponse = (description, message, code, extra) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
      example: errorExample(message, code, extra),
    },
  },
});

const ROLES = ['customer', 'vendor_owner', 'vendor_member', 'admin', 'support', 'finance'];

const schemas = {
  SuccessEnvelope: {
    type: 'object',
    required: ['success', 'message'],
    properties: {
      success: { type: 'boolean', example: true },
      message: { type: 'string', example: 'Done' },
    },
  },
  ErrorResponse: {
    type: 'object',
    required: ['success', 'message', 'code'],
    properties: {
      success: { type: 'boolean', example: false },
      message: { type: 'string', example: 'Something went wrong', description: 'Human-readable; show it to the user' },
      code: { type: 'string', example: 'BAD_REQUEST', description: 'Machine-readable; branch on this' },
      retry_after: { type: 'integer', description: 'Seconds to wait (rate limits / cooldowns only)' },
      attempts_left: { type: 'integer', description: 'Remaining code attempts (OTP only)' },
    },
  },
  ValidationErrorResponse: {
    type: 'object',
    required: ['success', 'message', 'code', 'errors'],
    properties: {
      success: { type: 'boolean', example: false },
      message: { type: 'string', example: 'Validation failed' },
      code: { type: 'string', example: 'VALIDATION_ERROR' },
      errors: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', example: 'email' },
            message: { type: 'string', example: 'Invalid email address' },
          },
        },
      },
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
    description: 'The signed-in app user (customer or partner owner). Never contains password data.',
    properties: {
      id: uuid('3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90'),
      name: { type: 'string', nullable: true, example: 'Harpreet Kaur' },
      email: { type: 'string', nullable: true, example: 'harpreet@example.com' },
      phone: { type: 'string', nullable: true, example: '+919876543210', description: 'E.164' },
      role: { type: 'string', enum: ROLES, example: 'customer' },
      status: { type: 'string', enum: ['active', 'blocked', 'deleted'], example: 'active' },
      profile_image: { type: 'string', nullable: true, example: null },
      language: { type: 'string', enum: ['en', 'hi', 'pa'], example: 'en' },
      city_id: { ...uuid(), nullable: true },
      city_name: { type: 'string', nullable: true, example: 'Ludhiana' },
      is_email_verified: { type: 'boolean', example: false },
      is_phone_verified: { type: 'boolean', example: false },
      created_at: dateTime,
    },
  },
  AdminUser: {
    description: 'Full user record as seen by staff.',
    allOf: [
      { $ref: '#/components/schemas/User' },
      {
        type: 'object',
        properties: {
          auth_provider: { type: 'string', enum: ['phone', 'email', 'google', 'apple', 'password'], example: 'password' },
          has_password: { type: 'boolean', example: true },
          google_linked: { type: 'boolean', example: false },
          apple_linked: { type: 'boolean', example: false },
          last_login_at: { ...dateTime, nullable: true },
          updated_at: dateTime,
          deleted_at: { ...dateTime, nullable: true, example: null },
        },
      },
    ],
  },
  Partner: {
    type: 'object',
    description: 'Partner profile summary. Present only for vendor_owner accounts.',
    properties: {
      id: uuid('8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f'),
      type: { type: 'string', enum: ['studio', 'freelancer', 'creator'], example: 'studio' },
      status: { type: 'string', enum: ['draft', 'pending_kyc', 'live', 'suspended'], example: 'draft' },
    },
  },
  AuthTokens: {
    type: 'object',
    properties: {
      access_token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
      refresh_token: { type: 'string', example: 'q8VbP3xT0m...' },
      token_type: { type: 'string', example: 'Bearer' },
      expires_in: { type: 'integer', example: 900, description: 'Access token lifetime in seconds' },
    },
  },
  AuthResult: {
    type: 'object',
    properties: {
      user: { $ref: '#/components/schemas/User' },
      partner: { allOf: [{ $ref: '#/components/schemas/Partner' }], nullable: true },
      tokens: { $ref: '#/components/schemas/AuthTokens' },
    },
  },
  OtpLoginResult: {
    type: 'object',
    properties: {
      user: { $ref: '#/components/schemas/User' },
      tokens: { $ref: '#/components/schemas/AuthTokens' },
      is_new_user: { type: 'boolean', example: true },
    },
  },
  Me: {
    allOf: [
      { $ref: '#/components/schemas/User' },
      { type: 'object', properties: { partner: { allOf: [{ $ref: '#/components/schemas/Partner' }], nullable: true } } },
    ],
  },
  DeviceInfo: {
    type: 'object',
    description: 'Optional at login: registers the session and push token together',
    properties: {
      platform: { type: 'string', enum: ['android', 'ios', 'web'], example: 'android' },
      device_name: { type: 'string', example: 'Pixel 8' },
      fcm_token: { type: 'string', example: 'fcm-registration-token-abc123' },
    },
  },
  Session: {
    type: 'object',
    properties: {
      id: uuid(),
      app: { type: 'string', enum: ['customer', 'vendor', 'admin'], example: 'customer' },
      platform: { type: 'string', nullable: true, enum: ['android', 'ios', 'web'], example: 'android' },
      device_name: { type: 'string', nullable: true, example: 'Pixel 8' },
      user_agent: { type: 'string', nullable: true },
      ip_address: { type: 'string', nullable: true, example: '203.0.113.10' },
      last_used_at: dateTime,
      created_at: dateTime,
      is_current: { type: 'boolean', example: true },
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
      city_id: { ...uuid(), nullable: true },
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
      { type: 'object', properties: { id: uuid() } },
      { $ref: '#/components/schemas/AddressInput' },
      { type: 'object', properties: { created_at: dateTime, updated_at: dateTime } },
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
      updated_at: { ...dateTime, nullable: true },
    },
  },
  Device: {
    type: 'object',
    properties: {
      id: uuid(),
      fcm_token: { type: 'string' },
      platform: { type: 'string', enum: ['android', 'ios', 'web'] },
      app: { type: 'string', enum: ['customer', 'vendor', 'admin'] },
      device_name: { type: 'string', nullable: true },
      created_at: dateTime,
      updated_at: dateTime,
    },
  },
};

const responses = {
  Success: {
    description: 'Done',
    content: {
      'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' }, example: { success: true, message: 'Done' } },
    },
  },
  BadRequest: errorResponse('Bad request', 'Nothing to update', 'BAD_REQUEST'),
  Unauthorized: errorResponse('Missing, invalid or expired access token / session', 'Access token expired', 'TOKEN_EXPIRED'),
  Forbidden: errorResponse(
    'Not allowed for this role, or account blocked',
    'You do not have permission to perform this action',
    'FORBIDDEN'
  ),
  NotFound: errorResponse('Not found (also returned by endpoints disabled by a feature flag)', 'Not found', 'NOT_FOUND'),
  Conflict: errorResponse('Duplicate value', 'This email is already registered', 'EMAIL_TAKEN'),
  TooManyRequests: errorResponse('Rate limit or cooldown hit', 'Too many requests — please try again later', 'RATE_LIMITED', {
    retry_after: 42,
  }),
  ServerError: errorResponse('Unexpected server error', 'Internal server error', 'SERVER_ERROR'),
  ValidationError: {
    description: 'Validation failed: show each `errors[].message` under its `field`',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/ValidationErrorResponse' },
        example: {
          success: false,
          message: 'Validation failed',
          code: 'VALIDATION_ERROR',
          errors: [{ field: 'email', message: 'Invalid email address' }],
        },
      },
    },
  },
};

const parameters = {
  IdParam: { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
  PageParam: { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
  LimitParam: { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
};

const securitySchemes = {
  bearerAuth: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'Paste `data.tokens.access_token` from POST /auth/login (no "Bearer " prefix).',
  },
};

module.exports = { schemas, responses, parameters, securitySchemes };
