// Public master data and the home feed. Mounted at /categories, /cities, /home and /search (suggest).
const express = require('express');
const ctrl = require('../controllers/master.controller');
const v = require('../validations/master.validation');
const validate = require('../middleware/validate.middleware');

const categories = express.Router();
const cities = express.Router();
const home = express.Router();
const suggest = express.Router();

/**
 * @swagger
 * /categories:
 *   get:
 *     tags: [Discovery]
 *     summary: Photography categories
 *     description: |
 *       Active categories in display order, with icon, image and `partner_count` (live partners in it; in `city` if
 *       given). `lang` (en, hi, pa) picks `name`; `names` always has all three. `type` limits to categories for one
 *       partner type. List partners of a category with **GET /partners?category={slug}**.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: lang, in: query, schema: { type: string, enum: [en, hi, pa] } }
 *       - { name: type, in: query, schema: { type: string, enum: [studio, freelancer, photographer, creator] } }
 *       - { name: city, in: query, description: City slug or id, schema: { type: string, example: ludhiana } }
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
 *       404:
 *         description: CITY_NOT_FOUND
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
categories.get('/', v.categories, validate, ctrl.categories);

/**
 * @swagger
 * /cities:
 *   get:
 *     tags: [Discovery]
 *     summary: Active cities
 *     description: For the city picker (Ludhiana at launch). Pass `slug` as `city` to /home, /categories and /partners.
 *     security: []
 *     x-roles: [public]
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
 *       500: { $ref: '#/components/responses/ServerError' }
 */
cities.get('/', ctrl.cities);

/**
 * @swagger
 * /home:
 *   get:
 *     tags: [Discovery]
 *     summary: Home screen feed
 *     description: |
 *       Everything the client home screen needs in one call, for a city (default: the first active city):
 *       - `banners`: live now (schedule + city). `link` says where a tap goes: `partner` (id), `category` (slug),
 *         `search` (text for GET /search), `url` (https), or null.
 *       - `categories`: as GET /categories.
 *       - `sections`: partner card rows, in order: featured, top_rated, photographers, studios, creators, new.
 *         Empty sections are left out. "See all" → GET /partners with `type` / `sort`.
 *       Cached for up to a minute.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: city, in: query, schema: { type: string, example: ludhiana } }
 *       - { name: lang, in: query, schema: { type: string, enum: [en, hi, pa] } }
 *     responses:
 *       200:
 *         description: Home feed
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/HomeFeed' }
 *       404:
 *         description: CITY_NOT_FOUND
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
home.get('/', v.home, validate, ctrl.home);

/**
 * @swagger
 * /search/suggest:
 *   get:
 *     tags: [Discovery]
 *     summary: Autocomplete while typing
 *     description: |
 *       Up to 5 each of matching live partners (name or Instagram handle), categories (name or keywords) and areas
 *       (with partner counts). Call after 2+ characters, debounced (~250 ms). Tapping a partner opens its profile,
 *       a category → GET /partners?category={slug}, an area → GET /partners?area=…, Enter → GET /search?q=.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: q, in: query, required: true, schema: { type: string, example: wed } }
 *       - { name: city, in: query, schema: { type: string } }
 *       - { name: lang, in: query, schema: { type: string, enum: [en, hi, pa] } }
 *     responses:
 *       200:
 *         description: Suggestions
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Suggestions fetched, data: { partners: [{ id: '…', name: 'Wedding Tales Studio', type: studio, area: 'Model Town', verified: true, avatar: null }], categories: [{ slug: wedding, name: Wedding, icon_url: null }], areas: [{ area: 'Model Town', partner_count: 12 }] } }
 *       404:
 *         description: CITY_NOT_FOUND
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
suggest.get('/suggest', v.suggest, validate, ctrl.suggest);

module.exports = { categories, cities, home, suggest };
