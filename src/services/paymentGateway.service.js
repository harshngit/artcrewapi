// One interface over the payment gateway: Razorpay in production, a mock while no keys exist (PAYMENTS_MODE).
// Amounts in and out of this module are whole rupees; Razorpay's paise are converted here only.
const crypto = require('crypto');
const env = require('../config/env');
const AppError = require('../utils/AppError');

let razorpay = null;
const client = () => {
  if (!razorpay) {
    const Razorpay = require('razorpay');
    razorpay = new Razorpay({ key_id: env.payments.razorpay.keyId, key_secret: env.payments.razorpay.keySecret });
  }
  return razorpay;
};

const mode = () => env.payments.mode;
const gatewayName = () => (mode() === 'razorpay' ? 'razorpay' : 'mock');

const assertEnabled = () => {
  if (mode() === 'off') {
    throw new AppError(503, 'Online payments are not available yet', { code: 'PAYMENTS_NOT_CONFIGURED' });
  }
};

const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const gatewayError = (err) => {
  const detail = err?.error?.description || err?.message || 'unknown error';
  return new AppError(502, `Payment gateway error: ${detail}`, { code: 'PAYMENT_GATEWAY_ERROR' });
};

// → { gateway, order_id }
const createOrder = async ({ amount, receipt, notes }) => {
  assertEnabled();
  if (mode() === 'mock') return { gateway: 'mock', order_id: `mock_order_${crypto.randomUUID().replace(/-/g, '')}` };
  try {
    const order = await client().orders.create({ amount: amount * 100, currency: 'INR', receipt, notes });
    return { gateway: 'razorpay', order_id: order.id };
  } catch (err) {
    throw gatewayError(err);
  }
};

// Signature the Razorpay checkout returns to the app: HMAC-SHA256(order_id|payment_id, key_secret).
const checkoutSignatureValid = ({ orderId, paymentId, signature }) =>
  !!env.payments.razorpay.keySecret && safeEqual(hmac(env.payments.razorpay.keySecret, `${orderId}|${paymentId}`), signature);

// Webhook header X-Razorpay-Signature: HMAC-SHA256(raw body, webhook secret).
const webhookSignatureValid = (rawBody, signature) =>
  !!env.payments.razorpay.webhookSecret && !!rawBody && safeEqual(hmac(env.payments.razorpay.webhookSecret, rawBody), signature);

// Payment method (upi / card / netbanking / wallet) for receipts; null if Razorpay cannot be reached.
const paymentMethod = async (paymentId) => {
  if (mode() !== 'razorpay') return 'upi';
  try {
    return (await client().payments.fetch(paymentId)).method || null;
  } catch {
    return null;
  }
};

// → { refund_id, status: 'pending' | 'processed' }
const refund = async ({ gateway, paymentId, amount, notes }) => {
  if (gateway === 'mock') return { refund_id: `mock_rfnd_${crypto.randomUUID().replace(/-/g, '')}`, status: 'processed' };
  const r = await client().payments.refund(paymentId, { amount: amount * 100, speed: 'normal', notes });
  return { refund_id: r.id, status: r.status === 'processed' ? 'processed' : 'pending' };
};

// What the app passes to the Razorpay Checkout SDK (or to POST /payments/mock/pay in mock mode).
const checkout = ({ orderId, amount, booking, user }) => ({
  gateway: gatewayName(),
  mode: mode(),
  key_id: mode() === 'razorpay' ? env.payments.razorpay.keyId : null,
  order_id: orderId,
  amount,
  amount_paise: amount * 100,
  currency: 'INR',
  name: env.payments.businessName,
  description: `Advance for booking ${booking.code}`,
  prefill: { name: user.name || '', email: user.email || '', contact: user.phone || '' },
});

module.exports = {
  mode,
  gatewayName,
  assertEnabled,
  createOrder,
  checkoutSignatureValid,
  webhookSignatureValid,
  paymentMethod,
  refund,
  checkout,
  hmac,
};
