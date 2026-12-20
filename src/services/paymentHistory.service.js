// The client's payment history: advances paid, refunds and where they are, and PDF receipts.
const AppError = require('../utils/AppError');
const { addDays, isoWeekday } = require('../utils/dates');
const HistoryModel = require('../models/paymentHistory.model');
const UserModel = require('../models/user.model');
const InvoiceService = require('./invoice.service');

const STAFF = ['admin', 'support', 'finance'];
// Razorpay "normal" refunds reach the bank in 5–7 working days.
const REFUND_WORKING_DAYS = 7;

const notFound = () => new AppError(404, 'Payment not found', { code: 'NOT_FOUND' });

const istDate = (ts) => new Date(new Date(ts).getTime() + 330 * 60000).toISOString().slice(0, 10);
const addWorkingDays = (day, n) => {
  let d = day;
  for (let left = n; left > 0;) {
    d = addDays(d, 1);
    if (isoWeekday(d) <= 5) left -= 1;
  }
  return d;
};

const LABELS = {
  advance: { paid: 'Paid', failed: 'Payment failed, no money was taken' },
  refund: { pending: 'Refund on the way', processed: 'Refunded', failed: 'Refund delayed, Art Crew is retrying it' },
};

const receiptAvailable = (p) => (p.kind === 'advance' ? p.status === 'paid' : p.status !== 'failed');

const view = (p) => ({
  id: p.id,
  kind: p.kind,
  amount: p.amount,
  status: p.status,
  status_label: LABELS[p.kind][p.status] || p.status,
  method: p.method,
  gateway_payment_id: p.gateway === 'mock' ? null : p.gateway_payment_id,
  gateway_refund_id: p.gateway === 'mock' ? null : p.gateway_refund_id,
  reason: p.kind === 'refund' ? p.reason : null,
  ...(p.kind === 'refund'
    ? {
        refunded_at: p.status === 'processed' ? p.updated_at : null,
        expected_by: p.status === 'processed' ? null : addWorkingDays(istDate(p.created_at), REFUND_WORKING_DAYS),
      }
    : {}),
  booking: {
    id: p.booking_id,
    code: p.booking_code,
    status: p.booking_status,
    dates: p.date_list,
    partner: { id: p.partner_id, name: p.partner_name, type: p.partner_type },
  },
  receipt_url: receiptAvailable(p) ? `/api/v1/payments/${p.id}/receipt` : null,
  created_at: p.created_at,
});

const list = async (user, filters) => {
  const { payments, total } = await HistoryModel.listForClient(user.id, filters);
  return { payments: payments.map(view), total };
};

const summary = async (user) => HistoryModel.summaryForClient(user.id);

// Loads a payment the caller may see: the booking's client, or staff.
const load = async (user, id) => {
  const p = await HistoryModel.findById(id);
  if (!p || p.status === 'created') throw notFound();
  if (p.client_id !== user.id && !STAFF.includes(user.role)) throw notFound();
  return p;
};

// One payment with its booking's money and the linked rows (an advance's refunds, or a refund's advance).
const detail = async (user, id) => {
  const p = await load(user, id);
  const rows = await HistoryModel.forBooking(p.booking_id);
  const related = rows.filter(
    (r) => r.id !== p.id && (p.kind === 'advance' ? r.kind === 'refund' : r.kind === 'advance' && r.status === 'paid')
  );
  return {
    ...view(p),
    booking: {
      ...view(p).booking,
      total: p.total,
      advance: p.advance,
      balance: p.balance,
      refund_amount: p.refund_amount,
    },
    related: related.map(view),
  };
};

// Receipt numbers: <booking code>-A for the advance (same as the invoice), <booking code>-R<n> for the n-th refund.
const receipt = async (user, id) => {
  const p = await load(user, id);
  if (!receiptAvailable(p)) {
    throw new AppError(409, p.kind === 'advance' ? 'No receipt for a failed payment' : 'This refund has not been sent yet', {
      code: 'INVALID_STATUS',
    });
  }
  const rows = await HistoryModel.forBooking(p.booking_id);
  const refunds = rows.filter((r) => r.kind === 'refund');
  const number = p.kind === 'advance' ? `${p.booking_code}-A` : `${p.booking_code}-R${refunds.findIndex((r) => r.id === p.id) + 1}`;
  const client = await UserModel.findById(p.client_id);
  const pdf = await InvoiceService.renderReceipt({ payment: p, number, client });
  return { pdf, filename: `receipt-${number}.pdf` };
};

module.exports = { list, summary, detail, receipt, addWorkingDays };
