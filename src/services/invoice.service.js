// Booking invoice / payment receipt as a PDF (A4). GST lines arrive with KYC (Phase 4: GSTIN on file).
const PDFDocument = require('pdfkit');
const env = require('../config/env');

const rupees = (n) => `Rs. ${Number(n).toLocaleString('en-IN')}`;
const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '-');
const slot = (b) => {
  const days = b.dates.join(', ');
  if (b.start_hour === null) return days;
  return `${days}, ${String(b.start_hour).padStart(2, '0')}:00 - ${String(b.end_hour).padStart(2, '0')}:00`;
};

// `b` = the booking as BookingService.detail() returns it (admin view: includes client contact).
const render = (b) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 48;
    const right = doc.page.width - 48;

    doc.fontSize(20).font('Helvetica-Bold').text(env.payments.businessName, left, 48);
    doc.fontSize(10).font('Helvetica').fillColor('#555').text('Booking invoice and advance receipt');
    doc.moveDown(1.5).fillColor('#000');

    const meta = [
      ['Invoice no.', `${b.code}-A`],
      ['Booking', b.code],
      ['Booked on', when(b.created_at)],
      ['Advance paid on', when(b.paid_at)],
      ['Status', b.status],
    ];
    for (const [k, v] of meta) doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
    doc.moveDown();

    doc.font('Helvetica-Bold').text('Billed to');
    doc.font('Helvetica').text(b.client.name || '-');
    if (b.client.email) doc.text(b.client.email);
    if (b.client.phone) doc.text(b.client.phone);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').text('Partner');
    doc.font('Helvetica').text(`${b.partner.name || '-'} (${b.partner.type})`);
    doc.text(`Shoot: ${slot(b)}`);
    if (b.location) doc.text(`Location: ${b.location}`);
    doc.moveDown();

    // Items
    const y0 = doc.y;
    doc.font('Helvetica-Bold').text('Item', left, y0).text('Qty', 330, y0, { width: 40, align: 'right' });
    doc.text('Rate', 380, y0, { width: 70, align: 'right' }).text('Amount', 460, y0, { width: right - 460, align: 'right' });
    doc
      .moveTo(left, doc.y + 4)
      .lineTo(right, doc.y + 4)
      .strokeColor('#ccc')
      .stroke();
    doc.moveDown(0.6).font('Helvetica');
    for (const it of b.items) {
      const y = doc.y;
      doc.text(it.name, left, y, { width: 270 });
      const end = doc.y;
      doc.text(String(it.quantity), 330, y, { width: 40, align: 'right' });
      doc.text(it.unit_price ? rupees(it.unit_price) : '', 380, y, { width: 70, align: 'right' });
      doc.text(it.amount ? rupees(it.amount) : 'included', 460, y, { width: right - 460, align: 'right' });
      doc.y = Math.max(doc.y, end) + 4;
    }
    doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor('#ccc').stroke();
    doc.moveDown(0.6);

    const totals = [
      ['Subtotal', b.subtotal],
      ['Add-ons', b.addons_total],
      ['Total', b.total],
      [`Advance paid online`, b.advance],
      ['Balance, payable to the partner', b.balance],
    ];
    if (b.refund_amount) totals.push(['Refunded', b.refund_amount]);
    for (const [k, v] of totals) {
      const y = doc.y;
      doc.font(k === 'Total' ? 'Helvetica-Bold' : 'Helvetica').text(k, 300, y, { width: 150 });
      doc.text(rupees(v), 460, y, { width: right - 460, align: 'right' });
      doc.moveDown(0.3);
    }

    doc.moveDown(2).fontSize(8).fillColor('#777');
    doc.text('The advance is collected by Art Crew. The balance is paid to the partner directly. Amounts in Indian rupees.', left, doc.y, {
      width: right - left,
    });
    doc.end();
  });

// Art Crew's name / address / GSTIN / email block, top left.
const header = (doc, subtitle) => {
  const p = env.payments;
  doc.fontSize(20).font('Helvetica-Bold').fillColor('#000').text(p.businessName, 48, 48);
  doc.fontSize(9).font('Helvetica').fillColor('#555');
  if (p.businessAddress) doc.text(p.businessAddress);
  if (p.businessGstin) doc.text(`GSTIN: ${p.businessGstin}`);
  if (p.businessEmail) doc.text(p.businessEmail);
  doc.moveDown(0.5).fontSize(12).font('Helvetica-Bold').fillColor('#000').text(subtitle);
  doc.moveDown(1).fontSize(10);
};

const METHODS = { upi: 'UPI', card: 'Card', netbanking: 'Net banking', wallet: 'Wallet', emi: 'EMI' };

// One payment (advance) or refund. `payment` = a PaymentHistoryModel row; `client` = the user.
const renderReceipt = ({ payment: p, number, client }) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const left = 48;
    const right = doc.page.width - 48;
    const refund = p.kind === 'refund';

    header(doc, refund ? 'Refund receipt' : 'Payment receipt');
    const meta = [
      ['Receipt no.', number],
      ['Date', when(p.created_at)],
      ['Booking', p.booking_code],
      ['Shoot', slot({ dates: p.date_list, start_hour: p.start_hour, end_hour: p.start_hour === null ? null : p.start_hour + p.hours })],
      ['Partner', `${p.partner_name || '-'} (${p.partner_type})`],
    ];
    if (refund) {
      meta.push([
        'Status',
        p.status === 'processed' ? `Refunded on ${when(p.updated_at)}` : 'Refund initiated, on its way to your account',
      ]);
      if (p.reason) meta.push(['Reason', p.reason]);
      if (p.gateway === 'razorpay' && p.gateway_refund_id) meta.push(['Refund reference', p.gateway_refund_id]);
    } else {
      meta.push(['Paid by', METHODS[p.method] || p.method || 'Online']);
      if (p.gateway === 'razorpay' && p.gateway_payment_id) meta.push(['Payment reference', p.gateway_payment_id]);
    }
    for (const [k, v] of meta) doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
    doc.moveDown();

    doc.font('Helvetica-Bold').text(refund ? 'Refunded to' : 'Received from');
    doc.font('Helvetica').text(client.name || '-');
    if (client.email) doc.text(client.email);
    if (client.phone) doc.text(client.phone);
    doc.moveDown();

    doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor('#ccc').stroke();
    doc.moveDown(0.6);
    const lines = refund
      ? [['Amount refunded', p.amount, true]]
      : [
          ['Booking total', p.total],
          ['Advance received (this payment)', p.amount, true],
          ['Balance, payable to the partner', p.balance],
        ];
    for (const [k, v, bold] of lines) {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(k, left, y, { width: 300 });
      doc.text(rupees(v), 360, y, { width: right - 360, align: 'right' });
      doc.moveDown(0.4);
    }

    doc.moveDown(2).fontSize(8).font('Helvetica').fillColor('#777');
    doc.text(
      refund
        ? 'Refunds go back to the original payment method and usually reach your account in 5-7 working days.'
        : 'The advance is collected by Art Crew. The balance is paid to the partner directly. Amounts in Indian rupees.',
      left,
      doc.y,
      { width: right - left }
    );
    doc.end();
  });

module.exports = { render, renderReceipt, header, rupees };
