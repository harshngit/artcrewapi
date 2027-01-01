const router = require('express').Router();
const ctrl = require('../controllers/partner.controller');
const bookingCtrl = require('../controllers/booking.controller');
const v = require('../validations/partner.validation');
const bv = require('../validations/booking.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const owner = [authenticate, authorize('vendor_owner')];

// ─────────────────────────── Own profile (partner app) ───────────────────────────

/**
 * @swagger
 * /partners:
 *   post:
 *     tags: [Partners]
 *     summary: Create my partner profile
 *     description: |
 *       Only needed when a partner account has no profile yet (e.g. signed up with Google without `partner_type`).
 *       **POST /auth/register** with `role: partner` already creates one: use **PATCH /partners/me** then.
 *       Accepts the same fields as PATCH /partners/me plus `type`.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - type: object
 *                 required: [type]
 *                 properties:
 *                   type: { type: string, enum: [studio, freelancer, creator] }
 *               - $ref: '#/components/schemas/PartnerProfileInput'
 *           example: { type: creator, display_name: 'Ludhiana Eats', area: 'Sarabha Nagar', handle: '@ludhiana.eats', niches: ['Food'] }
 *     responses:
 *       201:
 *         description: Created (status draft)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PartnerOwn' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409:
 *         description: PARTNER_EXISTS or HANDLE_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'You already have a partner profile. Use PATCH /partners/me.', code: PARTNER_EXISTS }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   get:
 *     tags: [Discovery]
 *     summary: List live partners
 *     description: |
 *       Explore tabs (Studios / Freelancers / Creators) with category chips. Only live partners are returned.
 *       `type=photographer` is accepted as an alias of `freelancer`. `category` matches a specialty, niche or studio type
 *       (case-insensitive). Prices are whole rupees and filter on `starting_price`.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: type, in: query, schema: { type: string, enum: [studio, freelancer, creator, photographer] } }
 *       - { name: area, in: query, description: 'Locality contains', schema: { type: string, example: 'Model Town' } }
 *       - { name: category, in: query, description: 'A category slug from GET /categories (matches its name and keywords), or any specialty text', schema: { type: string, example: wedding } }
 *       - { name: city, in: query, description: 'City slug or id from GET /cities', schema: { type: string, example: ludhiana } }
 *       - { name: price_min, in: query, schema: { type: integer } }
 *       - { name: price_max, in: query, schema: { type: integer } }
 *       - { name: sort, in: query, schema: { type: string, enum: [rating, reviews, price_asc, price_desc, newest], default: rating } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Partners (meta has page, limit, total, total_pages)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/PartnerCard' } }
 *                     meta: { $ref: '#/components/schemas/PaginationMeta' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/', owner, v.createPartner, validate, ctrl.createMe);
router.get('/', v.listPartners, validate, ctrl.list);

/**
 * @swagger
 * /partners/me:
 *   get:
 *     tags: [Partners]
 *     summary: My partner profile
 *     description: |
 *       Everything the partner app shows, including inactive packages / add-ons, `status` and `checklist`
 *       (what is still missing before **POST /partners/me/submit**).
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Profile
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PartnerOwn' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404:
 *         description: PARTNER_NOT_FOUND (create one with POST /partners)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'You have no partner profile yet', code: PARTNER_NOT_FOUND }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Partners]
 *     summary: Edit my partner profile
 *     description: |
 *       Every sign-up step saves through this call ("About you", "Studio details", "Your work", "Pricing").
 *       Send only what changes; lists replace the whole list. Images are URLs from **POST /uploads**.
 *       Fields for another partner type → 422 (e.g. `hourly_rate` on a freelancer).
 *       Our image URLs from another user's or partner's folder → 422 `FOREIGN_IMAGE`.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/PartnerProfileInput' }
 *           examples:
 *             freelancer:
 *               summary: Freelancer — about you, your work, pricing
 *               value: { display_name: 'Gurpreet Clicks', area: 'Model Town', tagline: 'Candid weddings across Punjab', experience_years: 6, specialties: ['Wedding', 'Pre-wedding', 'Kids'], day_rate: 25000, portfolio: ['https://api.artcrew.in/files/portfolio-a.jpg', 'https://api.artcrew.in/files/portfolio-b.jpg', 'https://api.artcrew.in/files/portfolio-c.jpg'] }
 *             studio:
 *               summary: Studio — studio details and pricing
 *               value: { display_name: 'Frame Factory Studio', owner_name: 'Aman Gill', area: 'Ferozepur Road', address: '22 Ferozepur Road, Ludhiana', size_sqft: 1800, sets: 4, capacity: 15, studio_types: ['Product', 'Fashion'], amenities: ['AC', 'Makeup room'], equipment: ['Profoto B10'], hourly_rate: 1200, min_hours: 2, day_rate: 9000 }
 *     responses:
 *       200:
 *         description: Updated profile
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PartnerOwn' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: HANDLE_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This Instagram handle is already used by another partner', code: HANDLE_TAKEN }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/me', owner, ctrl.getMe);
router.patch('/me', owner, v.updatePartner, validate, ctrl.updateMe);

/**
 * @swagger
 * /partners/me/submit:
 *   post:
 *     tags: [Partners]
 *     summary: Submit my profile ("Review → Submit")
 *     description: |
 *       Checks the profile is complete for the partner type (see `checklist` on GET /partners/me).
 *       - **Creator** → `live` immediately (no KYC).
 *       - **Freelancer / studio** → `pending_kyc`; goes `live` when an admin approves the documents.
 *
 *       Requirements: name, area, 3+ portfolio photos, day rate, schedule; plus freelancer: 1+ specialty and 1+ package;
 *       studio: owner name, address, hourly rate, minimum hours; creator: Instagram handle, 1+ niche, 1+ package.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Submitted (or live, for creators)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PartnerOwn' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: ALREADY_SUBMITTED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Your profile has already been submitted', code: ALREADY_SUBMITTED }
 *       422:
 *         description: PROFILE_INCOMPLETE — `errors` lists each missing item
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *             example: { success: false, message: 'Complete your profile before submitting', code: PROFILE_INCOMPLETE, errors: [{ field: portfolio, message: 'Add at least 3 photos' }, { field: schedule, message: 'Set your working days and hours' }] }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/me/submit', owner, ctrl.submitMe);

// ─────────────────────────── Schedule + days off ───────────────────────────

/**
 * @swagger
 * /partners/me/schedule:
 *   put:
 *     tags: [Partners]
 *     summary: Set my working days and hours
 *     description: |
 *       "Availability" sign-up step. `work_days` uses 1 = Monday … 7 = Sunday (Dart `DateTime.weekday`).
 *       Hours are IST, 0–24; `close_hour` is exclusive. Studios are bookable per hour inside these hours.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Schedule' }
 *           example: { work_days: [1, 2, 3, 4, 5, 6], open_hour: 9, close_hour: 20 }
 *     responses:
 *       200:
 *         description: Saved
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Schedule' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.put('/me/schedule', owner, v.putSchedule, validate, ctrl.putSchedule);

/**
 * @swagger
 * /partners/me/blocks:
 *   get:
 *     tags: [Partners]
 *     summary: My days off
 *     description: Blocked days between `from` (default today) and `to` (default one year later).
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/FromParam'
 *       - $ref: '#/components/parameters/ToParam'
 *     responses:
 *       200:
 *         description: Days off
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/BlockedDay' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Partners]
 *     summary: Block days off
 *     description: Blocks one or more days (up to 60 per call). Re-blocking a day just updates its reason. Past dates are rejected.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [dates]
 *             properties:
 *               dates: { type: array, minItems: 1, maxItems: 60, items: { type: string, format: date } }
 *               reason: { type: string, maxLength: 160, nullable: true }
 *           example: { dates: ['2027-01-13', '2027-01-14'], reason: 'Lohri' }
 *     responses:
 *       201:
 *         description: Blocked
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/BlockedDay' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/me/blocks', owner, v.dateRangeQuery, validate, ctrl.listBlocks);
router.post('/me/blocks', owner, v.addBlocks, validate, ctrl.addBlocks);

/**
 * @swagger
 * /partners/me/blocks/{date}:
 *   delete:
 *     tags: [Partners]
 *     summary: Unblock a day
 *     description: Makes a blocked day bookable again.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - { name: date, in: path, required: true, schema: { type: string, format: date, example: '2027-01-14' } }
 *     responses:
 *       200:
 *         description: Unblocked
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Day unblocked' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.delete('/me/blocks/:date', owner, v.removeBlock, validate, ctrl.removeBlock);

// ─────────────────────────── Catalogue ───────────────────────────

/**
 * @swagger
 * /partners/me/package-groups:
 *   get:
 *     tags: [Catalogue]
 *     summary: My main packages
 *     description: |
 *       Main packages (e.g. "Maternity Photography Package 2026-27"), each with its sub packages (`packages`, each with
 *       its own `addons`), the add-ons for the whole main package, facilities, terms and booking amount. Put a sub
 *       package in a main package with `group_id` on POST/PATCH /partners/me/packages.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Main packages
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/PackageGroup' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Catalogue]
 *     summary: Create a main package
 *     description: Freelancers and creators (not studios). Up to 20. `category` must be a slug from GET /categories.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/PackageGroupInput' }
 *           example: { name: 'Maternity Photography Package 2026-27', category: maternity, booking_amount: 5000, facilities: [{ name: 'Designer maternity gowns' }, { name: 'Professional hair & makeup', optional: true }], terms: [{ title: Delivery, points: ['Final edited photographs within 15 working days.'] }] }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PackageGroup' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/me/package-groups', owner, ctrl.listGroups);
router.post('/me/package-groups', owner, v.createGroup, validate, ctrl.createGroup);

/**
 * @swagger
 * /partners/me/package-groups/{id}:
 *   get:
 *     tags: [Catalogue]
 *     summary: One main package
 *     x-roles: [vendor_owner]
 *     description: With its sub packages and add-ons.
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Main package
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PackageGroup' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Catalogue]
 *     summary: Edit a main package
 *     description: Send only what changes. `facilities` / `terms`, when sent, replace the whole list.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/PackageGroupInput' }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PackageGroup' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Catalogue]
 *     summary: Delete a main package
 *     description: Only when empty; 409 GROUP_NOT_EMPTY while sub packages or add-ons are still in it.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/me/package-groups/:id', owner, v.partnerId, validate, ctrl.getGroup);
router.patch('/me/package-groups/:id', owner, v.updateGroup, validate, ctrl.updateGroup);
router.delete('/me/package-groups/:id', owner, v.partnerId, validate, ctrl.deleteGroup);

/**
 * @swagger
 * /partners/me/packages:
 *   get:
 *     tags: [Catalogue]
 *     summary: My packages
 *     description: All my packages including inactive ones, with their events (`parts`) and computed `price`.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Packages
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Package' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Catalogue]
 *     summary: Create a package
 *     description: |
 *       Freelancers and creators only (studios are booked by the hour: `422 PACKAGES_NOT_FOR_STUDIOS`). Up to 30 packages.
 *       Either a fixed `price`, or `parts` (events like Haldi, Mehendi) whose prices add up to the package price.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - $ref: '#/components/schemas/PackageInput'
 *               - type: object
 *                 required: [name]
 *           examples:
 *             fixed:
 *               summary: Fixed price
 *               value: { name: 'Birthday Party', occasion: Birthday, price: 12000, duration: '4 hours', deliverables: [{ count: 150, label: 'edited photos' }], inclusions: ['Candid photography'] }
 *             events:
 *               summary: With events (price = sum of events)
 *               value: { name: 'Wedding Functions', occasion: Wedding, duration: '2 days', inclusions: ['Drone'], parts: [{ name: Haldi, price: 15000, duration: '3 hours' }, { name: Mehendi, price: 15000 }, { name: Reception, price: 25000, deliverables: [{ count: 300, label: 'edited photos' }] }] }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Package' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422:
 *         description: Validation, PACKAGES_NOT_FOR_STUDIOS or LIMIT_REACHED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *             example: { success: false, message: 'Set a price, or add events with their own prices', code: VALIDATION_ERROR, errors: [{ field: price, message: 'Set a price, or add events with their own prices' }] }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/me/packages', owner, ctrl.listPackages);
router.post('/me/packages', owner, v.createPackage, validate, ctrl.createPackage);

/**
 * @swagger
 * /partners/me/packages/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   patch:
 *     tags: [Catalogue]
 *     summary: Edit a package
 *     description: Send only what changes. `parts`, when sent, replaces every event. `active false` hides it from clients.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/PackageInput' }
 *           example: { price: 14000, active: true }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Package' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Catalogue]
 *     summary: Delete a package
 *     description: Removes the package from the profile. Past bookings keep their own copy of what was bought.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Package deleted' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.patch('/me/packages/:id', owner, v.updatePackage, validate, ctrl.updatePackage);
router.delete('/me/packages/:id', owner, v.partnerId, validate, ctrl.deletePackage);

/**
 * @swagger
 * /partners/me/addons:
 *   get:
 *     tags: [Catalogue]
 *     summary: My add-ons
 *     description: All my add-ons including inactive ones.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Add-ons
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Addon' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Catalogue]
 *     summary: Create an add-on
 *     description: An extra charged once per booking (lighting, props, wallpaper, other). Up to 30.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - $ref: '#/components/schemas/AddonInput'
 *               - type: object
 *                 required: [name, price]
 *           example: { name: 'Extra LED lights', description: 'Two 200W panels', price: 1500, kind: lighting }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Addon' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/me/addons', owner, ctrl.listAddons);
router.post('/me/addons', owner, v.createAddon, validate, ctrl.createAddon);

/**
 * @swagger
 * /partners/me/addons/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   patch:
 *     tags: [Catalogue]
 *     summary: Edit an add-on
 *     description: Send only what changes.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/AddonInput' }
 *           example: { price: 1800 }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Addon' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Catalogue]
 *     summary: Delete an add-on
 *     description: Removes the add-on from the profile.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Add-on deleted' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.patch('/me/addons/:id', owner, v.updateAddon, validate, ctrl.updateAddon);
router.delete('/me/addons/:id', owner, v.partnerId, validate, ctrl.deleteAddon);

/**
 * @swagger
 * /partners/me/earnings:
 *   get:
 *     tags: [Partners]
 *     summary: My earnings for a month
 *     description: |
 *       Bookings whose advance was paid in `month` (IST; default this month). The platform keeps the advance and pays
 *       out `payout_from_platform` (advance kept − commission); `balance_to_collect` is paid to you directly by clients.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - { name: month, in: query, schema: { type: string, example: '2027-02' } }
 *     responses:
 *       200:
 *         description: Earnings
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Earnings' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/me/earnings', owner, bv.earnings, validate, bookingCtrl.earnings);

// ─────────────────────────── Public (after /me so "me" is never read as an id) ───────────────────────────

/**
 * @swagger
 * /partners/{id}/reviews:
 *   get:
 *     tags: [Discovery]
 *     summary: A partner's reviews
 *     description: Newest first. Only clients with a completed booking can review, so every review is from a real booking.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - $ref: '#/components/parameters/PageParam'
 *       - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 50, default: 20 } }
 *     responses:
 *       200:
 *         description: Reviews (meta has page, limit, total, total_pages)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Review' } }
 *                     meta: { $ref: '#/components/schemas/PaginationMeta' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id/reviews', bv.partnerReviews, validate, bookingCtrl.partnerReviews);

/**
 * @swagger
 * /partners/{id}:
 *   get:
 *     tags: [Discovery]
 *     summary: Partner profile
 *     description: Cover, gallery, bio, stats, packages (active), add-ons (active), amenities, schedule. 404 unless live.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Partner
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PartnerDetail' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', v.partnerId, validate, ctrl.getOne);

/**
 * @swagger
 * /partners/{id}/availability:
 *   get:
 *     tags: [Discovery]
 *     summary: Bookable days (and hours, for studios)
 *     description: |
 *       One entry per day from `from` (default today, IST) to `to` (default 30 days), at most 92 days.
 *       A day is unavailable when it is in the past, not a working day, blocked, or booked.
 *       Studios also get `busy_hours` (slot start hours that cannot be booked, including hours already started today);
 *       a studio day is `booked` when fewer than `min_hours` free hours remain.
 *       Bookings start counting once the Bookings module ships (Phase 3).
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - $ref: '#/components/parameters/FromParam'
 *       - $ref: '#/components/parameters/ToParam'
 *     responses:
 *       200:
 *         description: Availability
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Availability' }
 *             example:
 *               success: true
 *               message: Availability fetched
 *               data: { partner_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', type: studio, booking_unit: hour, open_hour: 9, close_hour: 20, min_hours: 2, from: '2027-01-12', to: '2027-01-14', days: [{ date: '2027-01-12', available: true, reason: null, busy_hours: [9, 10] }, { date: '2027-01-13', available: false, reason: blocked, busy_hours: [] }, { date: '2027-01-14', available: false, reason: not_working, busy_hours: [] }] }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id/availability', v.availability, validate, ctrl.availability);

module.exports = router;
