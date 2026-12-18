// Admin: categories, cities and home banners. Mounted at /admin/categories, /admin/cities, /admin/banners.
// Reading: admin + support. Changing: admin. Every change is audit-logged and refreshes the home feed.
const express = require('express');
const ctrl = require('../controllers/master.controller');
const v = require('../validations/master.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const read = [authenticate, authorize('admin', 'support')];
const write = [authenticate, authorize('admin')];

const categories = express.Router();
const cities = express.Router();
const banners = express.Router();

/**
 * @swagger
 * /admin/categories:
 *   get:
 *     tags: [Admin · Masters]
 *     summary: All categories (incl. inactive)
 *     description: With `keywords` (partner tags that count as this category), order and active flag.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: Categories
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Category' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Admin · Masters]
 *     summary: Add a category
 *     description: |
 *       Icon / image: upload with **POST /uploads** (`kind: cms`) and use the `file_url`. `keywords` are lowercase
 *       partner specialty words that place a partner in this category (the name always counts).
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/CategoryInput' }
 *           example: { slug: newborn, name: Newborn, name_hi: 'नवजात', name_pa: 'ਨਵਜੰਮੇ', partner_types: [freelancer, studio], keywords: [newborn, infant], sort_order: 13 }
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
 *                     data: { $ref: '#/components/schemas/Category' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409:
 *         description: SLUG_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
categories.get('/', read, ctrl.adminCategories);
categories.post('/', write, v.createCategory, validate, ctrl.createCategory);

/**
 * @swagger
 * /admin/categories/{id}:
 *   parameters:
 *     - { name: id, in: path, required: true, description: Category id or slug, schema: { type: string } }
 *   patch:
 *     tags: [Admin · Masters]
 *     summary: Edit a category
 *     description: Send only what changes. Hide it from the apps with `{ is_active false }` instead of deleting.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/CategoryInput' }
 *           example: { icon_url: 'https://cdn.example.com/cms/2026-12-18/….png', sort_order: 2 }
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
 *                     data: { $ref: '#/components/schemas/Category' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: SLUG_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Admin · Masters]
 *     summary: Delete a category
 *     description: Removes it for good (partners keep their tags). Prefer `is_active false` to hide it.
 *     x-roles: [admin]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
categories.patch('/:id', write, v.updateCategory, validate, ctrl.updateCategory);
categories.delete('/:id', write, v.byId, validate, ctrl.deleteCategory);

/**
 * @swagger
 * /admin/cities:
 *   get:
 *     tags: [Admin · Masters]
 *     summary: All cities (incl. inactive)
 *     description: With `code` (used in reports), order, active flag and live partner count.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: Cities
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/City' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Admin · Masters]
 *     summary: Add a city
 *     description: 'Multi-city rollout: add the city (start with is_active false), then activate it when partners are live there.'
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, slug, code]
 *             properties:
 *               name: { type: string }
 *               slug: { type: string }
 *               state: { type: string }
 *               code: { type: string, description: '2–5 letters' }
 *               sort_order: { type: integer }
 *               is_active: { type: boolean }
 *           example: { name: Jalandhar, slug: jalandhar, state: Punjab, code: JAL, is_active: false }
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
 *                     data: { $ref: '#/components/schemas/City' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409:
 *         description: SLUG_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
cities.get('/', read, ctrl.adminCities);
cities.post('/', write, v.createCity, validate, ctrl.createCity);

/**
 * @swagger
 * /admin/cities/{id}:
 *   patch:
 *     tags: [Admin · Masters]
 *     summary: Edit or (de)activate a city
 *     description: The last active city cannot be deactivated (409 LAST_CITY).
 *     x-roles: [admin]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               slug: { type: string }
 *               state: { type: string }
 *               code: { type: string }
 *               sort_order: { type: integer }
 *               is_active: { type: boolean }
 *           example: { is_active: true }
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
 *                     data: { $ref: '#/components/schemas/City' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: SLUG_TAKEN or LAST_CITY
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
cities.patch('/:id', write, v.updateCity, validate, ctrl.updateCity);

/**
 * @swagger
 * /admin/banners:
 *   get:
 *     tags: [Admin · Masters]
 *     summary: Home banners
 *     description: All banners (active or not, any schedule). `city_id` shows that city's banners plus the all-city ones.
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: city_id, in: query, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Banners
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminBanner' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Admin · Masters]
 *     summary: Add a banner
 *     description: |
 *       Image: **POST /uploads** with `kind: cms`, then use its `file_url`. `link_type` / `link_value`:
 *       `partner` + partner id (must be live), `category` + slug, `search` + text, `url` + https URL, or `none`.
 *       `city_id` null = every city. Optional schedule `starts_at` / `ends_at`.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/BannerInput' }
 *           example: { title: 'Wedding season offers', subtitle: 'Book now, up to 20% off', image_url: 'https://cdn.example.com/cms/2026-12-18/….jpg', link_type: category, link_value: wedding, starts_at: '2026-12-20T00:00:00+05:30', ends_at: '2027-02-28T23:59:59+05:30' }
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
 *                     data: { $ref: '#/components/schemas/AdminBanner' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
banners.get('/', read, v.listBanners, validate, ctrl.adminBanners);
banners.post('/', write, v.createBanner, validate, ctrl.createBanner);

/**
 * @swagger
 * /admin/banners/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   patch:
 *     tags: [Admin · Masters]
 *     summary: Edit a banner
 *     description: Send only what changes, e.g. `{ is_active false }` to take it down.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/BannerInput' }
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
 *                     data: { $ref: '#/components/schemas/AdminBanner' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Admin · Masters]
 *     summary: Delete a banner
 *     description: Removes it from the app at once.
 *     x-roles: [admin]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
banners.patch('/:id', write, v.updateBanner, validate, ctrl.updateBanner);
banners.delete('/:id', write, v.uuidParam, validate, ctrl.deleteBanner);

module.exports = { categories, cities, banners };
