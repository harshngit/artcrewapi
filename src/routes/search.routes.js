const router = require('express').Router();
const ctrl = require('../controllers/discovery.controller');
const v = require('../validations/partner.validation');
const validate = require('../middleware/validate.middleware');

/**
 * @swagger
 * /search:
 *   get:
 *     tags: [Discovery]
 *     summary: Search packages, studios, freelancers and creators
 *     description: |
 *       What a client types ("kids photographer", "haldi", "mehndi reels", "product studio").
 *
 *       - **Stop words** are ignored (near, me, best, shoot, photo, package, book, Ludhiana…).
 *       - **Type words** (studio, photographer, freelancer, videographer, creator, influencer, blogger) never filter;
 *         they move their group to the front of `group_order`.
 *       - **Synonyms** expand each term (kids ⇄ child, toddler, baby, cake smash · mehendi ⇄ mehndi, henna ·
 *         wedding ⇄ shaadi, anand karaj, reception · birthday ⇄ bday, party · product ⇄ catalogue, ecommerce).
 *         The list is editable by ops (search_terms table).
 *       - **Every term must match** the partner somewhere (name, tagline, bio, specialties, amenities, keywords,
 *         package names, occasions, inclusions or event names). Small typos are tolerated for longer words.
 *       - **Ranking:** matches in name / tagline / specialties first, then rating, then distance (send `lat` + `lng`).
 *       - **Package hits:** when a term matches an event inside a package (Haldi in "Wedding Functions"), the hit has
 *         `matched_part` and `display_price` = that event's price.
 *
 *       Show the groups in `group_order`. Up to 60 partners and 30 package hits.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: q, in: query, required: true, schema: { type: string, maxLength: 100, example: 'haldi photographer' } }
 *       - { name: area, in: query, description: 'Limit to a locality', schema: { type: string, example: 'Model Town' } }
 *       - { name: lat, in: query, description: 'With lng: rank nearer partners higher and return distance_km', schema: { type: number, example: 30.9009 } }
 *       - { name: lng, in: query, schema: { type: number, example: 75.8573 } }
 *     responses:
 *       200:
 *         description: Results grouped by kind
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/SearchResult' }
 *             example:
 *               success: true
 *               message: Search results
 *               data:
 *                 query: 'haldi photographer'
 *                 terms: [haldi]
 *                 group_order: [freelancers, packages, studios, creators]
 *                 packages: [{ id: '5d7e9f10-2a3b-4c5d-8e9f-0a1b2c3d4e5f', name: 'Wedding Functions', occasion: Wedding, price: 55000, matched_part: { id: '6e8f0a21-3b4c-4d5e-9f0a-1b2c3d4e5f60', name: Haldi, price: 15000 }, display_price: 15000, partner: { id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', type: freelancer, name: 'Gurpreet Clicks', rating: 4.8 } }]
 *                 studios: []
 *                 freelancers: [{ id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', type: freelancer, name: 'Gurpreet Clicks', area: 'Model Town', rating: 4.8, starting_price: 12000 }]
 *                 creators: []
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.search, validate, ctrl.search);

module.exports = router;
