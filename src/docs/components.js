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
      declared_type: { type: 'string', description: 'INVALID_IMAGE only: the content type the upload was signed for' },
      detected_type: {
        type: 'string',
        nullable: true,
        description: 'INVALID_IMAGE only: what the file bytes really are (null = not an allowed image)',
      },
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
      area: { type: 'string', nullable: true, example: 'Model Town' },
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

  // ── Phase 1: phone verification ──
  OtpSent: {
    type: 'object',
    properties: {
      expires_in: { type: 'integer', example: 300, description: 'Seconds the code is valid' },
      resend_after: { type: 'integer', example: 30, description: 'Seconds before "Resend" may be enabled' },
      dev_otp: { type: 'string', example: '482913', description: 'Development only (OTP_DEV_MODE=true); never in production' },
    },
  },
  PhoneVerified: {
    type: 'object',
    properties: {
      verification_token: {
        type: 'string',
        example: 'eyJhbGciOiJIUzI1NiIs...',
        description: 'Send to POST /auth/register or POST /me/phone',
      },
      expires_in: { type: 'integer', example: 900, description: 'Seconds the token stays valid' },
    },
  },
  GoogleAuthResult: {
    allOf: [
      { $ref: '#/components/schemas/AuthResult' },
      { type: 'object', properties: { is_new_user: { type: 'boolean', example: true } } },
    ],
  },

  // ── Phase 2: catalogue ──
  Deliverable: {
    type: 'object',
    required: ['count', 'label'],
    properties: { count: { type: 'integer', example: 150 }, label: { type: 'string', example: 'edited photos' } },
  },
  Part: {
    type: 'object',
    description: 'An event inside a package (Haldi, Mehendi, Sangeet, Reception).',
    properties: {
      id: uuid(),
      name: { type: 'string', example: 'Haldi' },
      price: { type: 'integer', example: 15000, description: 'Whole rupees' },
      duration: { type: 'string', nullable: true, example: '3 hours' },
      deliverables: { type: 'array', items: { $ref: '#/components/schemas/Deliverable' } },
      inclusions: { type: 'array', items: { type: 'string' }, example: ['Candid photography'] },
    },
  },
  PartInput: {
    type: 'object',
    required: ['name', 'price'],
    properties: {
      name: { type: 'string', example: 'Haldi' },
      price: { type: 'integer', example: 15000 },
      duration: { type: 'string', nullable: true, example: '3 hours' },
      deliverables: { type: 'array', items: { $ref: '#/components/schemas/Deliverable' } },
      inclusions: { type: 'array', items: { type: 'string' } },
    },
  },
  Package: {
    type: 'object',
    properties: {
      id: uuid('5d7e9f10-2a3b-4c5d-8e9f-0a1b2c3d4e5f'),
      name: { type: 'string', example: 'Wedding Functions' },
      occasion: { type: 'string', nullable: true, example: 'Wedding' },
      price: {
        type: 'integer',
        example: 45000,
        description: 'Sum of `parts` when there are any, otherwise the fixed price. Whole rupees.',
      },
      duration: { type: 'string', nullable: true, example: '2 days' },
      deliverables: { type: 'array', items: { $ref: '#/components/schemas/Deliverable' } },
      inclusions: { type: 'array', items: { type: 'string' }, example: ['Drone', 'Same-day teaser'] },
      bonuses: { type: 'array', items: { type: 'string' }, example: ['Free pre-wedding reel'] },
      parts: { type: 'array', items: { $ref: '#/components/schemas/Part' } },
      fixed_price: { type: 'integer', nullable: true, description: 'Owner only' },
      active: { type: 'boolean', description: 'Owner only' },
      sort_order: { type: 'integer', description: 'Owner only' },
      updated_at: { ...dateTime, description: 'Owner only' },
    },
  },
  PackageInput: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 2, maxLength: 120, example: 'Wedding Functions' },
      occasion: { type: 'string', nullable: true, example: 'Wedding' },
      price: {
        type: 'integer',
        nullable: true,
        example: 40000,
        description: 'Fixed price; required when there are no `parts`, ignored otherwise',
      },
      duration: { type: 'string', nullable: true, example: '2 days' },
      deliverables: { type: 'array', maxItems: 20, items: { $ref: '#/components/schemas/Deliverable' } },
      inclusions: { type: 'array', maxItems: 30, items: { type: 'string' } },
      bonuses: { type: 'array', maxItems: 30, items: { type: 'string' } },
      active: { type: 'boolean', default: true },
      sort_order: { type: 'integer', minimum: 0, maximum: 1000 },
      parts: {
        type: 'array',
        maxItems: 20,
        items: { $ref: '#/components/schemas/PartInput' },
        description: 'Replaces every event when sent',
      },
    },
  },
  Addon: {
    type: 'object',
    properties: {
      id: uuid(),
      name: { type: 'string', example: 'Extra LED lights' },
      description: { type: 'string', nullable: true, example: 'Two 200W panels' },
      price: { type: 'integer', example: 1500 },
      kind: { type: 'string', enum: ['lighting', 'props', 'wallpaper', 'other'], example: 'lighting' },
      active: { type: 'boolean', description: 'Owner only' },
      sort_order: { type: 'integer', description: 'Owner only' },
      updated_at: { ...dateTime, description: 'Owner only' },
    },
  },
  AddonInput: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 2, maxLength: 120, example: 'Extra LED lights' },
      description: { type: 'string', nullable: true, maxLength: 500 },
      price: { type: 'integer', minimum: 0, example: 1500 },
      kind: { type: 'string', enum: ['lighting', 'props', 'wallpaper', 'other'], default: 'other' },
      active: { type: 'boolean', default: true },
      sort_order: { type: 'integer', minimum: 0, maximum: 1000 },
    },
  },

  // ── Phase 2: partners ──
  PartnerCard: {
    type: 'object',
    description:
      'A partner in lists, search results and favourites. `type` freelancer = "Freelancer" (photographer / videographer) in the app.',
    properties: {
      id: uuid('8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f'),
      type: { type: 'string', enum: ['studio', 'freelancer', 'creator'], example: 'freelancer' },
      name: { type: 'string', example: 'Gurpreet Clicks' },
      tagline: { type: 'string', nullable: true, example: 'Candid weddings across Punjab' },
      area: { type: 'string', nullable: true, example: 'Model Town' },
      rating: { type: 'number', example: 4.8 },
      review_count: { type: 'integer', example: 37 },
      starting_price: {
        type: 'integer',
        nullable: true,
        example: 25000,
        description: 'Cheapest active package, else day rate; hourly rate for studios',
      },
      day_rate: { type: 'integer', nullable: true, example: 25000 },
      hourly_rate: { type: 'integer', nullable: true, example: 1200, description: 'Studios' },
      min_hours: { type: 'integer', nullable: true, example: 2, description: 'Studios' },
      cover: { type: 'string', nullable: true, example: 'https://api.artcrew.in/files/cover-1b2c.jpg' },
      avatar: { type: 'string', nullable: true },
      specialties: { type: 'array', items: { type: 'string' }, example: ['Wedding', 'Pre-wedding'] },
      verified: { type: 'boolean', example: true },
      experience_years: { type: 'integer', nullable: true, example: 6 },
      shoots_done: { type: 'integer', example: 120 },
      response_time: { type: 'string', nullable: true, example: 'within 1 hour' },
      handle: { type: 'string', nullable: true, example: 'ludhiana.eats', description: 'Creators' },
      followers: { type: 'integer', nullable: true, example: 48000, description: 'Creators' },
      distance_km: { type: 'number', nullable: true, example: 3.2, description: 'Search with lat/lng only' },
    },
  },
  PartnerDetail: {
    allOf: [
      { $ref: '#/components/schemas/PartnerCard' },
      {
        type: 'object',
        properties: {
          bio: { type: 'string', nullable: true },
          address: { type: 'string', nullable: true, example: '22 Ferozepur Road' },
          lat: { type: 'number', nullable: true, example: 30.9009 },
          lng: { type: 'number', nullable: true, example: 75.8573 },
          owner_name: { type: 'string', nullable: true, description: 'Studios' },
          size_sqft: { type: 'integer', nullable: true, description: 'Studios' },
          sets: { type: 'integer', nullable: true, description: 'Studios' },
          capacity: { type: 'integer', nullable: true, description: 'Studios' },
          portfolio: { type: 'array', items: { type: 'string' }, description: 'Image URLs in display order' },
          amenities: { type: 'array', items: { type: 'string' }, example: ['AC', 'Makeup room'] },
          equipment: { type: 'array', items: { type: 'string' }, example: ['Profoto B10'] },
          niches: { type: 'array', items: { type: 'string' }, example: ['Food', 'Lifestyle'] },
          studio_types: { type: 'array', items: { type: 'string' }, example: ['Product', 'Fashion'] },
          work_days: { type: 'array', items: { type: 'integer' }, example: [1, 2, 3, 4, 5, 6], description: '1 = Monday … 7 = Sunday' },
          open_hour: { type: 'integer', nullable: true, example: 9 },
          close_hour: { type: 'integer', nullable: true, example: 20 },
          packages: { type: 'array', items: { $ref: '#/components/schemas/Package' } },
          addons: { type: 'array', items: { $ref: '#/components/schemas/Addon' } },
          reviews: { type: 'array', items: { type: 'object' }, description: 'Filled once Reviews ship (Phase 3); empty for now' },
        },
      },
    ],
  },
  PartnerOwn: {
    description: "The partner's own profile (partner app). Includes inactive packages / add-ons and what is missing before submit.",
    allOf: [
      { $ref: '#/components/schemas/PartnerDetail' },
      {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['draft', 'pending_kyc', 'live', 'suspended'], example: 'draft' },
          search_keywords: { type: 'array', items: { type: 'string' } },
          submitted_at: { ...dateTime, nullable: true },
          live_at: { ...dateTime, nullable: true },
          created_at: dateTime,
          updated_at: dateTime,
          checklist: {
            type: 'object',
            properties: {
              ready: { type: 'boolean', example: false },
              missing: {
                type: 'array',
                items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } },
                example: [{ field: 'portfolio', message: 'Add at least 3 photos' }],
              },
            },
          },
        },
      },
    ],
  },
  PartnerProfileInput: {
    type: 'object',
    description:
      'Send only what changes. Lists (specialties, portfolio, ...) replace the whole list. Type-only fields are rejected for other types.',
    properties: {
      display_name: { type: 'string', minLength: 2, maxLength: 120, example: 'Gurpreet Clicks' },
      tagline: { type: 'string', nullable: true, maxLength: 160 },
      bio: { type: 'string', nullable: true, maxLength: 2000 },
      area: { type: 'string', minLength: 2, maxLength: 120, example: 'Model Town' },
      address: { type: 'string', nullable: true, maxLength: 300 },
      lat: { type: 'number', nullable: true },
      lng: { type: 'number', nullable: true },
      experience_years: { type: 'integer', nullable: true, minimum: 0, maximum: 80 },
      day_rate: { type: 'integer', nullable: true, example: 25000 },
      specialties: { type: 'array', maxItems: 30, items: { type: 'string' }, example: ['Wedding', 'Kids'] },
      search_keywords: { type: 'array', maxItems: 50, items: { type: 'string' }, description: 'Extra words to be found by' },
      cover_url: { type: 'string', format: 'uri', nullable: true },
      avatar_url: { type: 'string', format: 'uri', nullable: true },
      portfolio: {
        type: 'array',
        maxItems: 30,
        items: { type: 'string', format: 'uri' },
        description: 'Studios: first photo is the cover in lists',
      },
      owner_name: { type: 'string', nullable: true, description: 'Studio only' },
      hourly_rate: { type: 'integer', nullable: true, description: 'Studio only' },
      min_hours: { type: 'integer', nullable: true, minimum: 1, maximum: 24, description: 'Studio only' },
      size_sqft: { type: 'integer', nullable: true, description: 'Studio only' },
      sets: { type: 'integer', nullable: true, description: 'Studio only' },
      capacity: { type: 'integer', nullable: true, description: 'Studio only' },
      amenities: { type: 'array', items: { type: 'string' }, description: 'Studio only' },
      equipment: { type: 'array', items: { type: 'string' }, description: 'Studio only' },
      studio_types: { type: 'array', items: { type: 'string' }, description: 'Studio only' },
      handle: { type: 'string', nullable: true, example: 'ludhiana.eats', description: 'Creator only; Instagram username, @ optional' },
      followers: { type: 'integer', nullable: true, description: 'Creator only' },
      niches: { type: 'array', items: { type: 'string' }, description: 'Creator only' },
    },
  },
  Schedule: {
    type: 'object',
    required: ['work_days', 'open_hour', 'close_hour'],
    properties: {
      work_days: {
        type: 'array',
        items: { type: 'integer', minimum: 1, maximum: 7 },
        example: [1, 2, 3, 4, 5, 6],
        description: '1 = Monday … 7 = Sunday',
      },
      open_hour: { type: 'integer', minimum: 0, maximum: 23, example: 9 },
      close_hour: {
        type: 'integer',
        minimum: 1,
        maximum: 24,
        example: 20,
        description: 'Exclusive: 20 means the last slot is 19:00–20:00',
      },
    },
  },
  BlockedDay: {
    type: 'object',
    properties: {
      date: { type: 'string', format: 'date', example: '2027-01-14' },
      reason: { type: 'string', nullable: true, example: 'Lohri' },
    },
  },
  Availability: {
    type: 'object',
    properties: {
      partner_id: uuid(),
      type: { type: 'string', enum: ['studio', 'freelancer', 'creator'] },
      booking_unit: { type: 'string', enum: ['hour', 'day'], description: 'Studios are booked by the hour, others by the day' },
      open_hour: { type: 'integer', nullable: true, example: 9 },
      close_hour: { type: 'integer', nullable: true, example: 20 },
      min_hours: { type: 'integer', nullable: true, example: 2, description: 'Studios' },
      from: { type: 'string', format: 'date' },
      to: { type: 'string', format: 'date' },
      days: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            date: { type: 'string', format: 'date', example: '2027-01-15' },
            available: { type: 'boolean', example: true },
            reason: { type: 'string', nullable: true, enum: ['past', 'not_working', 'blocked', 'booked', null], example: null },
            busy_hours: {
              type: 'array',
              items: { type: 'integer' },
              example: [9, 10],
              description: 'Studios: hours (start of slot) that cannot be booked',
            },
          },
        },
      },
    },
  },
  PackageHit: {
    allOf: [
      { $ref: '#/components/schemas/Package' },
      {
        type: 'object',
        properties: {
          matched_part: {
            allOf: [{ $ref: '#/components/schemas/Part' }],
            nullable: true,
            description: 'The event that matched (e.g. "Haldi"), if any',
          },
          display_price: { type: 'integer', example: 15000, description: 'Price of the matched event, else of the package' },
          partner: {
            type: 'object',
            properties: {
              id: uuid(),
              type: { type: 'string' },
              name: { type: 'string' },
              area: { type: 'string', nullable: true },
              rating: { type: 'number' },
              cover: { type: 'string', nullable: true },
              avatar: { type: 'string', nullable: true },
              verified: { type: 'boolean' },
            },
          },
        },
      },
    ],
  },
  SearchResult: {
    type: 'object',
    properties: {
      query: { type: 'string', example: 'haldi photographer' },
      terms: {
        type: 'array',
        items: { type: 'string' },
        example: ['haldi'],
        description: 'Words actually searched (stop / type words removed)',
      },
      group_order: {
        type: 'array',
        items: { type: 'string', enum: ['packages', 'studios', 'freelancers', 'creators'] },
        example: ['freelancers', 'packages', 'studios', 'creators'],
        description: 'Show the groups in this order',
      },
      packages: { type: 'array', items: { $ref: '#/components/schemas/PackageHit' } },
      studios: { type: 'array', items: { $ref: '#/components/schemas/PartnerCard' } },
      freelancers: { type: 'array', items: { $ref: '#/components/schemas/PartnerCard' } },
      creators: { type: 'array', items: { $ref: '#/components/schemas/PartnerCard' } },
    },
  },
  UploadTicket: {
    type: 'object',
    properties: {
      upload_url: {
        type: 'string',
        example: 'https://artcrew-media.s3.ap-south-1.amazonaws.com/partners/0b6a...4a5b/portfolio/2026-12-17/6f1c...jpg?X-Amz-...',
      },
      method: { type: 'string', example: 'PUT' },
      headers: { type: 'object', additionalProperties: { type: 'string' }, example: { 'Content-Type': 'image/jpeg' } },
      key: {
        type: 'string',
        example: 'partners/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/portfolio/2026-12-17/6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f.jpg',
      },
      file_url: {
        type: 'string',
        example:
          'https://cdn.artcrew.in/partners/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/portfolio/2026-12-17/6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f.jpg',
      },
      expires_in: { type: 'integer', example: 900 },
    },
  },
  // ── Phase 4: KYC ──
  KycUploadTicket: {
    type: 'object',
    description: 'Private upload: no file_url. Send `key` in `documents` on POST /partners/me/kyc.',
    properties: {
      upload_url: {
        type: 'string',
        example: 'https://artcrew-media.s3.ap-south-1.amazonaws.com/kyc/0b6a...4a5b/pan/2026-12-17/8b3c...pdf?X-Amz-...',
      },
      method: { type: 'string', example: 'PUT' },
      headers: { type: 'object', additionalProperties: { type: 'string' }, example: { 'Content-Type': 'application/pdf' } },
      key: { type: 'string', example: 'kyc/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/pan/2026-12-17/8b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e.pdf' },
      expires_in: { type: 'integer', example: 900 },
    },
  },
  KycOwn: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['not_submitted', 'pending', 'approved', 'rejected'] },
      can_submit: { type: 'boolean', description: 'true when nothing is submitted yet or the last submission was rejected' },
      rejection_reason: { type: 'string', nullable: true },
      submitted_at: { type: 'string', format: 'date-time', nullable: true },
      reviewed_at: { type: 'string', format: 'date-time', nullable: true },
      details: {
        type: 'object',
        nullable: true,
        properties: {
          legal_name: { type: 'string', example: 'Harpreet Singh' },
          aadhaar: { type: 'string', example: 'XXXX XXXX 0124' },
          pan: { type: 'string', example: 'XXXXXX234F' },
          gstin: { type: 'string', nullable: true },
          payout_method: { type: 'string', enum: ['bank', 'upi'] },
          bank_account_name: { type: 'string', nullable: true },
          bank_account: { type: 'string', nullable: true, example: 'XXXXXXXX6789' },
          bank_ifsc: { type: 'string', nullable: true, example: 'HDFC0001234' },
          upi_id: { type: 'string', nullable: true },
        },
      },
      documents: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            doc_type: { type: 'string', example: 'pan' },
            label: { type: 'string', example: 'PAN card' },
            content_type: { type: 'string', example: 'application/pdf' },
            uploaded_at: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  },
  AdminKycRow: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
      legal_name: { type: 'string' },
      payout_method: { type: 'string', enum: ['bank', 'upi'] },
      has_gstin: { type: 'boolean' },
      submitted_at: { type: 'string', format: 'date-time' },
      reviewed_at: { type: 'string', format: 'date-time', nullable: true },
      rejection_reason: { type: 'string', nullable: true },
      partner: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          display_name: { type: 'string' },
          type: { type: 'string' },
          status: { type: 'string' },
          verified: { type: 'boolean' },
        },
      },
      owner: {
        type: 'object',
        properties: { id: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' } },
      },
    },
  },
  AdminKycDetail: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
      partner: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          display_name: { type: 'string' },
          type: { type: 'string' },
          status: { type: 'string' },
          verified: { type: 'boolean' },
        },
      },
      legal_name: { type: 'string' },
      aadhaar: { type: 'string', example: 'XXXX XXXX 0124', description: 'Only the last 4 digits are ever stored' },
      pan: { type: 'string', example: 'ABCPS1234F' },
      gstin: { type: 'string', nullable: true },
      payout_method: { type: 'string', enum: ['bank', 'upi'] },
      bank_account_name: { type: 'string', nullable: true },
      bank_account_number: { type: 'string', nullable: true, example: '50100123456789' },
      bank_ifsc: { type: 'string', nullable: true },
      upi_id: { type: 'string', nullable: true },
      rejection_reason: { type: 'string', nullable: true },
      submitted_at: { type: 'string', format: 'date-time' },
      reviewed_at: { type: 'string', format: 'date-time', nullable: true },
      reviewed_by: { type: 'string', format: 'uuid', nullable: true },
      documents: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            doc_type: { type: 'string', example: 'pan' },
            label: { type: 'string', example: 'PAN card' },
            content_type: { type: 'string', example: 'application/pdf' },
            key: { type: 'string' },
            view_url: { type: 'string', description: 'Signed link, valid view_expires_in seconds' },
            uploaded_at: { type: 'string', format: 'date-time' },
          },
        },
      },
      view_expires_in: { type: 'integer', example: 300 },
    },
  },
  // ── Phase 5: notifications + chat ──
  Notification: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      type: { type: 'string', example: 'booking_confirmed' },
      title: { type: 'string', example: 'Booking confirmed' },
      body: { type: 'string', example: 'Lens & Light confirmed your shoot on 14 Feb 2027.' },
      data: {
        type: 'object',
        description: 'Where a tap goes: screen booking (booking_id), chat (thread_id) or kyc',
        example: { screen: 'booking', booking_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', booking_code: 'AC1042' },
      },
      read: { type: 'boolean' },
      read_at: { type: 'string', format: 'date-time', nullable: true },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  ChatThread: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      booking: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          code: { type: 'string', example: 'AC1042' },
          status: { type: 'string' },
          dates: { type: 'array', items: { type: 'string' } },
        },
      },
      other: {
        type: 'object',
        description: 'The person you are chatting with',
        properties: {
          id: { type: 'string' },
          partner_id: { type: 'string', description: 'When the other side is the partner' },
          name: { type: 'string' },
          avatar: { type: 'string', nullable: true },
          role: { type: 'string', enum: ['client', 'partner'] },
        },
      },
      last_message: {
        type: 'object',
        nullable: true,
        properties: { preview: { type: 'string' }, at: { type: 'string', format: 'date-time' } },
      },
      unread_count: { type: 'integer' },
      can_send: { type: 'boolean', description: 'false once the booking is cancelled (read-only)' },
      image_url_ttl: { type: 'integer', example: 3600 },
    },
  },
  ChatMessage: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      thread_id: { type: 'string', format: 'uuid' },
      sender_id: { type: 'string', format: 'uuid' },
      is_mine: { type: 'boolean' },
      kind: { type: 'string', enum: ['text', 'image'] },
      text: { type: 'string', nullable: true, example: 'Call me on •••' },
      image_url: { type: 'string', nullable: true, description: 'Signed link, valid 1 hour' },
      masked: { type: 'boolean', description: 'A phone number / email / UPI ID was hidden' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  // ── Masters & home (Set 1) ──
  Category: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      slug: { type: 'string', example: 'wedding' },
      name: { type: 'string', example: 'Wedding', description: 'In the requested lang' },
      names: {
        type: 'object',
        properties: { en: { type: 'string' }, hi: { type: 'string', nullable: true }, pa: { type: 'string', nullable: true } },
      },
      icon_url: { type: 'string', nullable: true },
      image_url: { type: 'string', nullable: true },
      partner_types: { type: 'array', items: { type: 'string', enum: ['studio', 'freelancer', 'creator'] } },
      partner_count: { type: 'integer', description: 'Live partners in this category' },
      keywords: { type: 'array', items: { type: 'string' }, description: 'Admin only' },
      sort_order: { type: 'integer', description: 'Admin only' },
      is_active: { type: 'boolean', description: 'Admin only' },
    },
  },
  CategoryInput: {
    type: 'object',
    properties: {
      slug: { type: 'string', description: 'lowercase-with-dashes; required on create' },
      name: { type: 'string', description: 'English; required on create' },
      name_hi: { type: 'string', nullable: true },
      name_pa: { type: 'string', nullable: true },
      icon_url: { type: 'string', nullable: true },
      image_url: { type: 'string', nullable: true },
      partner_types: { type: 'array', items: { type: 'string', enum: ['studio', 'freelancer', 'creator'] } },
      keywords: { type: 'array', items: { type: 'string' } },
      sort_order: { type: 'integer' },
      is_active: { type: 'boolean' },
    },
  },
  City: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Ludhiana' },
      slug: { type: 'string', example: 'ludhiana' },
      state: { type: 'string', example: 'Punjab' },
      partner_count: { type: 'integer' },
      code: { type: 'string', example: 'LDH', description: 'Admin only' },
      is_active: { type: 'boolean', description: 'Admin only' },
      sort_order: { type: 'integer', description: 'Admin only' },
    },
  },
  HomeFeed: {
    type: 'object',
    properties: {
      city: { $ref: '#/components/schemas/City' },
      banners: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            subtitle: { type: 'string', nullable: true },
            image_url: { type: 'string' },
            link: {
              type: 'object',
              nullable: true,
              properties: { type: { type: 'string', enum: ['partner', 'category', 'search', 'url'] }, value: { type: 'string' } },
            },
          },
        },
      },
      categories: { type: 'array', items: { $ref: '#/components/schemas/Category' } },
      sections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            key: { type: 'string', enum: ['featured', 'top_rated', 'photographers', 'studios', 'creators', 'new'] },
            title: { type: 'string', example: 'Top rated' },
            type: { type: 'string', nullable: true, description: 'Partner type of the row (for "See all")' },
            partners: { type: 'array', items: { $ref: '#/components/schemas/PartnerCard' } },
          },
        },
      },
    },
  },
  BannerInput: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Required on create' },
      subtitle: { type: 'string', nullable: true },
      image_url: { type: 'string', description: 'Required on create' },
      link_type: { type: 'string', enum: ['none', 'partner', 'category', 'search', 'url'] },
      link_value: { type: 'string', nullable: true },
      city_id: { type: 'string', format: 'uuid', nullable: true, description: 'null = every city' },
      starts_at: { type: 'string', format: 'date-time', nullable: true },
      ends_at: { type: 'string', format: 'date-time', nullable: true },
      sort_order: { type: 'integer' },
      is_active: { type: 'boolean' },
    },
  },
  AdminBanner: {
    allOf: [
      { $ref: '#/components/schemas/BannerInput' },
      {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          link: { type: 'object', nullable: true, properties: { type: { type: 'string' }, value: { type: 'string' } } },
          updated_at: { type: 'string', format: 'date-time' },
        },
      },
    ],
  },
  // ── Enquiries & quotations (PRD 2.7) ──
  Enquiry: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      code: { type: 'string', example: 'E1001' },
      group_id: { type: 'string', format: 'uuid', description: 'Same for all partners of one request' },
      status: { type: 'string', enum: ['open', 'quoted', 'booked', 'declined', 'cancelled', 'closed', 'expired'] },
      shoot_type: { type: 'string', example: 'Wedding' },
      dates: { type: 'array', items: { type: 'string', format: 'date' } },
      start_hour: { type: 'integer', nullable: true },
      hours: { type: 'integer', nullable: true },
      location: { type: 'string', nullable: true },
      area: { type: 'string', nullable: true },
      guests: { type: 'integer', nullable: true },
      budget_min: { type: 'integer', nullable: true },
      budget_max: { type: 'integer', nullable: true },
      details: { type: 'string' },
      reference_images: { type: 'array', items: { type: 'string' } },
      decline_reason: { type: 'string', nullable: true },
      closed_reason: { type: 'string', nullable: true },
      booking_id: { type: 'string', nullable: true },
      quotation: {
        type: 'object',
        nullable: true,
        description: 'Latest quotation summary',
        properties: {
          id: { type: 'string' },
          code: { type: 'string', example: 'Q1001' },
          status: { type: 'string', enum: ['sent', 'accepted', 'rejected', 'withdrawn', 'expired'] },
          total: { type: 'integer' },
          advance: { type: 'integer' },
          valid_until: { type: 'string', format: 'date' },
          revision: { type: 'integer' },
          updated_at: { type: 'string', format: 'date-time' },
        },
      },
      partner: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          type: { type: 'string' },
          area: { type: 'string' },
          avatar: { type: 'string', nullable: true },
          rating: { type: 'number' },
          review_count: { type: 'integer' },
        },
      },
      quotations: { type: 'array', description: 'Detail view: every quotation received, newest first', items: { type: 'object' } },
      last_activity_at: { type: 'string', format: 'date-time' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  PartnerEnquiry: {
    type: 'object',
    description: 'Enquiry as the partner sees it: no partner block; a client block (phone only after booking) and the private CRM.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      code: { type: 'string', example: 'E1001' },
      status: { type: 'string', enum: ['open', 'quoted', 'booked', 'declined', 'cancelled', 'closed', 'expired'] },
      crm_status: { type: 'string', enum: ['new', 'contacted', 'follow_up', 'converted', 'lost'] },
      client: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          avatar: { type: 'string', nullable: true },
          phone: { type: 'string', nullable: true },
        },
      },
      shoot_type: { type: 'string' },
      dates: { type: 'array', items: { type: 'string', format: 'date' } },
      details: { type: 'string' },
      budget_min: { type: 'integer', nullable: true },
      budget_max: { type: 'integer', nullable: true },
      quotation: { type: 'object', nullable: true },
      notes: {
        type: 'array',
        description: 'Detail view',
        items: { type: 'object', properties: { id: { type: 'string' }, note: { type: 'string' }, created_at: { type: 'string' } } },
      },
      followups: {
        type: 'array',
        description: 'Detail view',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            due_at: { type: 'string' },
            note: { type: 'string', nullable: true },
            done_at: { type: 'string', nullable: true },
          },
        },
      },
      last_activity_at: { type: 'string', format: 'date-time' },
    },
  },
  QuotationInput: {
    type: 'object',
    properties: {
      enquiry_id: { type: 'string', format: 'uuid', description: 'POST only' },
      title: { type: 'string', maxLength: 120 },
      dates: { type: 'array', items: { type: 'string', format: 'date' }, description: "Default: the enquiry's" },
      start_hour: { type: 'integer', description: 'Studios' },
      hours: { type: 'integer', description: 'Studios' },
      full_day: { type: 'boolean', description: 'Studios: opening to closing' },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 30,
        items: {
          type: 'object',
          required: ['name', 'unit_price'],
          properties: {
            name: { type: 'string', maxLength: 120 },
            description: { type: 'string', maxLength: 300 },
            quantity: { type: 'integer', default: 1 },
            unit_price: { type: 'integer', description: 'Whole rupees' },
          },
        },
      },
      discount: { type: 'integer', default: 0 },
      advance_percent: { type: 'integer', default: 30 },
      valid_until: { type: 'string', format: 'date' },
      terms: { type: 'string', maxLength: 2000 },
    },
  },
  Quotation: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      code: { type: 'string', example: 'Q1001' },
      status: { type: 'string', enum: ['sent', 'accepted', 'rejected', 'withdrawn', 'expired'] },
      revision: { type: 'integer' },
      title: { type: 'string' },
      enquiry: {
        type: 'object',
        properties: { id: { type: 'string' }, code: { type: 'string' }, shoot_type: { type: 'string' }, location: { type: 'string' } },
      },
      partner: {
        type: 'object',
        properties: { id: { type: 'string' }, name: { type: 'string' }, rating: { type: 'number' }, verified: { type: 'boolean' } },
      },
      client: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
      dates: { type: 'array', items: { type: 'string', format: 'date' } },
      start_hour: { type: 'integer', nullable: true },
      hours: { type: 'integer', nullable: true },
      end_hour: { type: 'integer', nullable: true },
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string', nullable: true },
            quantity: { type: 'integer' },
            unit_price: { type: 'integer' },
            amount: { type: 'integer' },
          },
        },
      },
      subtotal: { type: 'integer', example: 110000 },
      discount: { type: 'integer', example: 10000 },
      total: { type: 'integer', example: 100000 },
      advance_percent: { type: 'integer', example: 30 },
      advance: { type: 'integer', example: 30000 },
      balance: { type: 'integer', example: 70000 },
      valid_until: { type: 'string', format: 'date' },
      terms: { type: 'string', nullable: true },
      reject_reason: { type: 'string', nullable: true },
      booking: {
        type: 'object',
        nullable: true,
        properties: { id: { type: 'string' }, code: { type: 'string' }, status: { type: 'string' } },
      },
      can_accept: { type: 'boolean', description: 'Client app: show the Accept button' },
      revisions: {
        type: 'array',
        description: 'Earlier versions, newest first',
        items: {
          type: 'object',
          properties: {
            revision: { type: 'integer' },
            total: { type: 'integer' },
            advance: { type: 'integer' },
            discount: { type: 'integer' },
            items: { type: 'array', items: { type: 'object' } },
            dates: { type: 'array', items: { type: 'string' } },
            valid_until: { type: 'string' },
            replaced_at: { type: 'string', format: 'date-time' },
          },
        },
      },
      created_at: { type: 'string', format: 'date-time' },
      updated_at: { type: 'string', format: 'date-time' },
    },
  },
  // ── Phase 6: admin ──
  AdminDashboard: {
    type: 'object',
    example: {
      range: { from: '2026-11-18', to: '2026-12-17' },
      bookings: { paid: 42, pending: 3, confirmed: 12, completed: 22, cancelled: 5 },
      money: { gmv: 910000, advance_collected: 281000, refunded: 18000, net_collected: 263000, commission: 85000 },
      users: { customers_total: 1250, partners_total: 96, new_customers: 210, new_partners: 14 },
      partners: { live: 61, pending_kyc: 6, draft: 25, suspended: 4 },
      queues: { kyc_pending: 4, disputes_open: 2, refunds_failed: 1, awaiting_partner: 3, payouts_due: 51300 },
      daily: [{ date: '2026-12-16', bookings: 3, gmv: 64000 }],
    },
  },
  AdminPayment: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      kind: { type: 'string', enum: ['advance', 'refund'] },
      status: { type: 'string', enum: ['created', 'paid', 'failed', 'pending', 'processed'] },
      gateway: { type: 'string', enum: ['razorpay', 'mock'] },
      amount: { type: 'integer' },
      method: { type: 'string', nullable: true, example: 'upi' },
      gateway_order_id: { type: 'string', nullable: true },
      gateway_payment_id: { type: 'string', nullable: true },
      gateway_refund_id: { type: 'string', nullable: true },
      failure_reason: { type: 'string', nullable: true },
      booking_id: { type: 'string' },
      booking_code: { type: 'string', example: 'AC1042' },
      booking_status: { type: 'string' },
      client_id: { type: 'string' },
      client_name: { type: 'string' },
      client_phone: { type: 'string' },
      partner_id: { type: 'string' },
      partner_name: { type: 'string' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  Payout: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      amount: { type: 'integer', example: 15300 },
      method: { type: 'string', enum: ['bank', 'upi', 'other'] },
      reference: { type: 'string', example: 'HDFCN52026121712345678' },
      note: { type: 'string', nullable: true },
      paid_at: { type: 'string', format: 'date-time' },
      partner: { type: 'object', properties: { id: { type: 'string' }, display_name: { type: 'string' } } },
      paid_by: { type: 'object', nullable: true, properties: { id: { type: 'string' }, name: { type: 'string' } } },
      bookings: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, code: { type: 'string' } } } },
    },
  },
  Dispute: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      code: { type: 'string', example: 'D1001' },
      status: { type: 'string', enum: ['open', 'in_review', 'resolved', 'rejected'] },
      category: { type: 'string', enum: ['no_show', 'late', 'quality', 'deliverables', 'payment', 'behaviour', 'other'] },
      description: { type: 'string' },
      raised_by_role: { type: 'string', enum: ['client', 'partner'] },
      raised_by_me: { type: 'boolean' },
      booking: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          code: { type: 'string' },
          status: { type: 'string' },
          dates: { type: 'array', items: { type: 'string' } },
        },
      },
      resolution: { type: 'string', nullable: true },
      refund_amount: { type: 'integer' },
      closed_at: { type: 'string', format: 'date-time', nullable: true },
      created_at: { type: 'string', format: 'date-time' },
      updated_at: { type: 'string', format: 'date-time' },
    },
  },
  AdminDispute: {
    allOf: [
      { $ref: '#/components/schemas/Dispute' },
      {
        type: 'object',
        properties: {
          raised_by: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
          client: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' } } },
          partner: {
            type: 'object',
            properties: { id: { type: 'string' }, user_id: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' } },
          },
          assigned_to: { type: 'object', nullable: true, properties: { id: { type: 'string' }, name: { type: 'string' } } },
          closed_by: { type: 'string', nullable: true },
          notes: {
            type: 'array',
            description: 'Staff only (detail view)',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                note: { type: 'string' },
                created_at: { type: 'string', format: 'date-time' },
                author: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
              },
            },
          },
        },
      },
    ],
  },
  AdminReview: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      rating: { type: 'integer', minimum: 1, maximum: 5 },
      text: { type: 'string', nullable: true },
      hidden: { type: 'boolean' },
      hidden_reason: { type: 'string', nullable: true },
      hidden_at: { type: 'string', format: 'date-time', nullable: true },
      created_at: { type: 'string', format: 'date-time' },
      booking: { type: 'object', properties: { id: { type: 'string' }, code: { type: 'string' } } },
      partner: { type: 'object', properties: { id: { type: 'string' }, display_name: { type: 'string' } } },
      client: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
    },
  },
  SearchTerm: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      kind: { type: 'string', enum: ['synonym', 'stopword', 'type_word'] },
      term: { type: 'string', example: 'wedding' },
      variants: { type: 'array', items: { type: 'string' }, example: ['shaadi', 'anand karaj'] },
      type_group: { type: 'string', nullable: true, enum: ['studio', 'freelancer', 'creator'] },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  // ── Phase 3: bookings + payments ──
  BookingInput: {
    type: 'object',
    required: ['partner_id', 'dates'],
    description:
      'Studios: one date + `start_hour` and `hours` (at least min_hours, inside opening hours), or `full_day: true`. ' +
      'Freelancers / creators: one or more `dates` + `package_id` (optionally `part_ids` to pick events), or no package to book at the day rate.',
    properties: {
      partner_id: uuid('8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f'),
      dates: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', format: 'date' }, example: ['2027-02-14'] },
      package_id: { ...uuid(), nullable: true },
      part_ids: { type: 'array', items: { type: 'string', format: 'uuid' }, description: 'Events chosen inside the package; omit for all' },
      addon_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
      start_hour: { type: 'integer', minimum: 0, maximum: 23, description: 'Studios, hourly' },
      hours: { type: 'integer', minimum: 1, maximum: 24, description: 'Studios, hourly' },
      full_day: { type: 'boolean', description: 'Studios: whole opening hours at the day rate' },
      shoot_type: { type: 'string', maxLength: 80, example: 'Birthday' },
      location: { type: 'string', maxLength: 300, example: 'Hotel Park Plaza, Ferozepur Road' },
      notes: { type: 'string', maxLength: 1000 },
    },
  },
  BookingItem: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['package', 'event', 'addon', 'hours', 'day'] },
      ref_id: { ...uuid(), nullable: true },
      name: { type: 'string', example: 'Haldi' },
      unit_price: { type: 'integer', example: 15000 },
      quantity: { type: 'integer', example: 1 },
      amount: { type: 'integer', example: 15000, description: '0 on the package line when its events are priced separately' },
    },
  },
  Quote: {
    type: 'object',
    properties: {
      partner_id: uuid(),
      kind: { type: 'string', enum: ['hourly', 'full_day', 'package', 'day'] },
      dates: { type: 'array', items: { type: 'string', format: 'date' } },
      start_hour: { type: 'integer', nullable: true },
      hours: { type: 'integer', nullable: true },
      end_hour: { type: 'integer', nullable: true },
      package: { type: 'object', nullable: true, properties: { id: uuid(), name: { type: 'string' } } },
      items: { type: 'array', items: { $ref: '#/components/schemas/BookingItem' } },
      subtotal: { type: 'integer', example: 30000 },
      addons_total: { type: 'integer', example: 1500 },
      total: { type: 'integer', example: 31500 },
      advance: { type: 'integer', example: 9450, description: 'ceil(30% of total), paid in the app' },
      balance: { type: 'integer', example: 22050, description: 'Paid to the partner directly' },
      advance_percent: { type: 'integer', example: 30 },
    },
  },
  Booking: {
    type: 'object',
    properties: {
      id: uuid('2c4e6a80-1b3d-4f5a-9c7e-0d1f2a3b4c5d'),
      code: { type: 'string', example: 'AC1042', description: 'Short reference to show and say on the phone' },
      status: { type: 'string', enum: ['held', 'expired', 'pending', 'confirmed', 'completed', 'cancelled'], example: 'pending' },
      kind: { type: 'string', enum: ['hourly', 'full_day', 'package', 'day'] },
      shoot_type: { type: 'string', nullable: true, example: 'Wedding' },
      partner: {
        type: 'object',
        properties: {
          id: uuid(),
          type: { type: 'string' },
          name: { type: 'string' },
          area: { type: 'string', nullable: true },
          avatar: { type: 'string', nullable: true },
          cover: { type: 'string', nullable: true },
        },
      },
      client: {
        type: 'object',
        description: 'Name and photo only; email and phone for staff',
        properties: { id: uuid(), name: { type: 'string' }, avatar: { type: 'string', nullable: true } },
      },
      package: { type: 'object', nullable: true, properties: { id: uuid(), name: { type: 'string' } } },
      dates: { type: 'array', items: { type: 'string', format: 'date' }, example: ['2027-02-14'] },
      start_hour: { type: 'integer', nullable: true },
      hours: { type: 'integer', nullable: true },
      end_hour: { type: 'integer', nullable: true },
      location: { type: 'string', nullable: true },
      notes: { type: 'string', nullable: true },
      items: { type: 'array', items: { $ref: '#/components/schemas/BookingItem' } },
      subtotal: { type: 'integer' },
      addons_total: { type: 'integer' },
      total: { type: 'integer' },
      advance: { type: 'integer' },
      balance: { type: 'integer' },
      refund_amount: { type: 'integer', example: 0 },
      hold_expires_at: { ...dateTime, nullable: true, description: 'Held: pay before this' },
      paid_at: { ...dateTime, nullable: true },
      respond_by: { ...dateTime, nullable: true, description: 'Pending: partner must answer before this, else auto-declined + refunded' },
      accepted_at: { ...dateTime, nullable: true },
      completed_at: { ...dateTime, nullable: true },
      cancelled_at: { ...dateTime, nullable: true },
      cancelled_by: { type: 'string', nullable: true, enum: ['client', 'partner', 'system', 'admin', null] },
      cancel_reason: { type: 'string', nullable: true },
      rescheduled_at: { ...dateTime, nullable: true },
      reviewed: { type: 'boolean' },
      created_at: dateTime,
      actions: {
        type: 'object',
        description: 'Which buttons to show this viewer',
        properties: {
          pay: { type: 'boolean' },
          cancel: { type: 'boolean' },
          reschedule: { type: 'boolean' },
          review: { type: 'boolean' },
          accept: { type: 'boolean' },
          decline: { type: 'boolean' },
          complete: { type: 'boolean' },
          invoice: { type: 'boolean' },
        },
      },
      cancel_preview: {
        type: 'object',
        description: 'Client, paid bookings: what a cancellation now would refund',
        properties: { refund_percent: { type: 'integer', example: 50 }, refund_amount: { type: 'integer', example: 4725 } },
      },
      earnings: {
        type: 'object',
        description: 'Partner and staff only',
        properties: {
          commission_percent: { type: 'number', example: 10 },
          commission: { type: 'integer', example: 3150 },
          payout_from_platform: { type: 'integer', example: 6300, description: 'Advance kept − commission' },
          balance_to_collect: { type: 'integer', example: 22050 },
        },
      },
      payments: {
        type: 'array',
        description: 'Detail only',
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['advance', 'refund'] },
            amount: { type: 'integer' },
            status: { type: 'string', enum: ['created', 'paid', 'failed', 'pending', 'processed'] },
            method: { type: 'string', nullable: true, example: 'upi' },
            gateway: { type: 'string', enum: ['razorpay', 'mock'] },
            created_at: dateTime,
          },
        },
      },
    },
  },
  Checkout: {
    type: 'object',
    description:
      'Open Razorpay Checkout with these (key_id, order_id, amount_paise, name, description, prefill). Mock mode: call POST /payments/mock/pay with order_id.',
    properties: {
      gateway: { type: 'string', enum: ['razorpay', 'mock'] },
      mode: { type: 'string', enum: ['razorpay', 'mock'] },
      key_id: { type: 'string', nullable: true, example: 'rzp_test_1DP5mmOlF5G5ag' },
      order_id: { type: 'string', example: 'order_NZ3sY1aB2cD3eF' },
      amount: { type: 'integer', example: 9450, description: 'Rupees' },
      amount_paise: { type: 'integer', example: 945000 },
      currency: { type: 'string', example: 'INR' },
      name: { type: 'string', example: 'Art Crew' },
      description: { type: 'string', example: 'Advance for booking AC1042' },
      prefill: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' }, contact: { type: 'string' } } },
    },
  },
  Review: {
    type: 'object',
    properties: {
      id: uuid(),
      name: { type: 'string', example: 'Harpreet', description: "Client's first name" },
      avatar: { type: 'string', nullable: true },
      rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
      text: { type: 'string', nullable: true, example: 'Lovely candid shots, delivered on time.' },
      when: dateTime,
    },
  },
  Earnings: {
    type: 'object',
    properties: {
      month: { type: 'string', example: '2027-02' },
      commission_percent: { type: 'number', example: 10 },
      bookings: { type: 'integer', example: 6, description: 'Paid this month and not cancelled' },
      completed: { type: 'integer', example: 2 },
      cancelled: { type: 'integer', example: 1 },
      booking_value: { type: 'integer', example: 180000 },
      advance_collected: { type: 'integer', example: 54000, description: 'Advances kept by the platform (after refunds)' },
      commission: { type: 'integer', example: 18000 },
      payout_from_platform: { type: 'integer', example: 36000 },
      balance_to_collect: { type: 'integer', example: 126000, description: 'Paid by clients to you directly' },
    },
  },
  AdminPartnerRow: {
    type: 'object',
    properties: {
      id: uuid(),
      type: { type: 'string', enum: ['studio', 'freelancer', 'creator'] },
      status: { type: 'string', enum: ['draft', 'pending_kyc', 'live', 'suspended'] },
      verified: { type: 'boolean' },
      display_name: { type: 'string', nullable: true },
      area: { type: 'string', nullable: true },
      submitted_at: { ...dateTime, nullable: true },
      live_at: { ...dateTime, nullable: true },
      created_at: dateTime,
      owner: {
        type: 'object',
        properties: {
          id: uuid(),
          name: { type: 'string' },
          email: { type: 'string' },
          phone: { type: 'string' },
          status: { type: 'string' },
        },
      },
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
  FromParam: { name: 'from', in: 'query', description: 'First day, YYYY-MM-DD (IST)', schema: { type: 'string', format: 'date' } },
  ToParam: { name: 'to', in: 'query', description: 'Last day, YYYY-MM-DD (IST), inclusive', schema: { type: 'string', format: 'date' } },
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
