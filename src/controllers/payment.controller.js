const pool = require('../config/db');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { successResponse } = require('../utils/response');
const PaymentModel = require('../models/payment.model');
const Gateway = require('../services/paymentGateway.service');
const BookingService = require('../services/booking.service');

// POST /payments/verify — values from the Razorpay Checkout success callback.
const verify = async (req, res) => {
  const booking = await BookingService.verifyCheckout(req.user, {
    orderId: req.body.razorpay_order_id,
    paymentId: req.body.razorpay_payment_id,
    signature: req.body.razorpay_signature,
  });
  return successResponse(res, 200, 'Payment received. The partner has been asked to confirm.', booking);
};

// POST /payments/mock/pay — mock mode only.
const mockPay = async (req, res) => {
  const booking = await BookingService.mockPay(req.user, { orderId: req.body.order_id, outcome: req.body.outcome });
  return successResponse(res, 200, 'Payment received. The partner has been asked to confirm.', booking);
};

// POST /payments/webhook — Razorpay → us. Signed with RAZORPAY_WEBHOOK_SECRET over the raw body.
// Each event id is applied once; a processing error releases it so Razorpay's retry runs it again.
const webhook = async (req, res) => {
  if (!Gateway.webhookSignatureValid(req.rawBody, req.get('x-razorpay-signature'))) {
    throw new AppError(400, 'Invalid webhook signature', { code: 'INVALID_SIGNATURE' });
  }
  const event = req.body || {};
  const entity = event.payload?.payment?.entity || event.payload?.refund?.entity || {};
  const eventId = req.get('x-razorpay-event-id') || `${event.event}:${entity.id || 'unknown'}`;

  if (!(await PaymentModel.claimWebhookEvent(pool, eventId, String(event.event || 'unknown')))) {
    return successResponse(res, 200, 'Already processed');
  }
  try {
    await BookingService.handleWebhook(event);
  } catch (err) {
    await pool.query('DELETE FROM webhook_events WHERE id = $1', [eventId]);
    logger.error(`[webhook] ${event.event} failed:`, err.message);
    throw err;
  }
  return successResponse(res, 200, 'OK');
};

module.exports = { verify, mockPay, webhook };
