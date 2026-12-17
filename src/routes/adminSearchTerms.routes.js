const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);

/**
 * @swagger
 * /admin/search-terms:
 *   get:
 *     tags: [Admin · Search]
 *     summary: Search vocabulary
 *     description: |
 *       What GET /search understands:
 *       - `synonym`: `term` + `variants` mean the same ("wedding" ⇄ shaadi, anand karaj…).
 *       - `stopword`: ignored words ("best", "near", "me"…).
 *       - `type_word`: words that pick a partner type (`type_group`: studio / freelancer / creator).
 *       Changes apply to search immediately.
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: kind, in: query, schema: { type: string, enum: [synonym, stopword, type_word] } }
 *       - { name: q, in: query, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Terms
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/SearchTerm' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Admin · Search]
 *     summary: Add a word
 *     description: Words are stored lowercase. `variants` only for synonyms; `type_group` only (and required) for type words.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [kind, term]
 *             properties:
 *               kind: { type: string, enum: [synonym, stopword, type_word] }
 *               term: { type: string, maxLength: 60 }
 *               variants: { type: array, items: { type: string } }
 *               type_group: { type: string, enum: [studio, freelancer, creator] }
 *           examples:
 *             synonym: { summary: Synonym, value: { kind: synonym, term: haldi, variants: [haldi ceremony, turmeric] } }
 *             stopword: { summary: Stop word, value: { kind: stopword, term: cheap } }
 *             type_word: { summary: Type word, value: { kind: type_word, term: influencer, type_group: creator } }
 *     responses:
 *       201:
 *         description: Added
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/SearchTerm' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409:
 *         description: TERM_EXISTS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', authorize('admin', 'support'), v.searchTerms, validate, ctrl.searchTerms);
router.post('/', authorize('admin'), v.createTerm, validate, ctrl.createTerm);

/**
 * @swagger
 * /admin/search-terms/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   patch:
 *     tags: [Admin · Search]
 *     summary: Edit a word
 *     description: Change `term`, `variants` (synonyms; replaces the list) or `type_group` (type words). `kind` cannot change.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               term: { type: string }
 *               variants: { type: array, items: { type: string } }
 *               type_group: { type: string, enum: [studio, freelancer, creator] }
 *           example: { variants: [shaadi, shadi, anand karaj, reception, marriage, vivah] }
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
 *                     data: { $ref: '#/components/schemas/SearchTerm' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: TERM_EXISTS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Admin · Search]
 *     summary: Remove a word
 *     description: Search stops using it immediately.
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
router.patch('/:id', authorize('admin'), v.updateTerm, validate, ctrl.updateTerm);
router.delete('/:id', authorize('admin'), v.byId, validate, ctrl.deleteTerm);

module.exports = router;
