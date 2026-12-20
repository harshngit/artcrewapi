const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin', 'support', 'finance'));

/**
 * @swagger
 * /admin/dashboard:
 *   get:
 *     tags: [Admin · Dashboard]
 *     summary: Home screen numbers
 *     description: |
 *       For an IST date range (default: the last 30 days; at most a year):
 *       - `bookings`: paid in the range, by current status.
 *       - `money` (₹): `gmv` (value of paid bookings not cancelled), `advance_collected`, `refunded`,
 *         `net_collected` (advance − refunds), `commission` (Art Crew's earnings).
 *       - `users`, `partners`: totals and new sign-ups in the range; partners by status.
 *       - `queues` (right now, not range-bound): KYC to review, open disputes, failed refunds, bookings waiting for the
 *         partner, open support tickets, tickets past their first-reply deadline, payouts due (₹).
 *       - `daily`: bookings and GMV per day, for the chart.
 *     x-roles: [admin, support, finance]
 *     parameters:
 *       - { name: from, in: query, schema: { type: string, format: date }, example: '2026-11-18' }
 *       - { name: to, in: query, schema: { type: string, format: date }, example: '2026-12-17' }
 *     responses:
 *       200:
 *         description: Dashboard
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminDashboard' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.dashboard, validate, ctrl.dashboard);

module.exports = router;
