// Partner money: per-booking transactions, the earnings dashboard, one payout, and monthly statements (JSON / PDF / Excel).
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const AppError = require('../utils/AppError');
const { todayIst } = require('../utils/dates');
const EarningsModel = require('../models/earnings.model');
const { header, rupees } = require('./invoice.service');

const currentMonth = () => todayIst().slice(0, 7);
const istDay = (ts) => (ts ? new Date(new Date(ts).getTime() + 330 * 60000).toISOString().slice(0, 10) : null);

const transactionView = (t) => ({
  id: t.id,
  code: t.code,
  status: t.status,
  kind: t.kind,
  shoot_type: t.shoot_type,
  dates: t.date_list,
  client_name: t.client_name,
  total: t.total,
  advance: t.advance,
  refund_amount: t.refund_amount,
  commission: t.commission,
  commission_percent: t.commission_percent,
  net_payable: t.net_payable,
  balance: t.balance,
  your_total: t.your_total,
  payout_status: t.payout_status,
  payout: t.payout,
  paid_at: t.paid_at,
  completed_at: t.completed_at,
  cancelled_at: t.cancelled_at,
});

const transactions = async (partnerId, filters) => {
  const { transactions: rows, total } = await EarningsModel.transactions(partnerId, filters);
  return { transactions: rows.map(transactionView), total };
};

const earnings = async (partnerId) => {
  const month = currentMonth();
  const [s, months] = await Promise.all([EarningsModel.summary(partnerId, month), EarningsModel.monthly(partnerId, month)]);
  return {
    month,
    this_month: s.this_month,
    all_time: s.all_time,
    due_now: s.due_now,
    upcoming: s.upcoming,
    paid_out: { ...s.paid_out, last_payout: s.last_payout },
    monthly: months,
  };
};

const payout = async (partnerId, id) => {
  const p = await EarningsModel.findPayout(partnerId, id);
  if (!p) throw new AppError(404, 'Payout not found', { code: 'NOT_FOUND' });
  return p;
};

// ─────────────────────────── Statements ───────────────────────────

const statementData = async (partner, month) => {
  if (month > currentMonth()) {
    throw new AppError(422, 'That month has not started yet', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'month', message: 'Pick this month or an earlier one' }],
    });
  }
  const { bookings, payouts, dueAtMonthEnd } = await EarningsModel.statement(partner.id, month);
  const sum = (key) => bookings.reduce((s, b) => s + b[key], 0);
  return {
    month,
    partner: { id: partner.id, name: partner.display_name, type: partner.type },
    generated_at: new Date().toISOString(),
    totals: {
      bookings: bookings.length,
      business_value: sum('total'),
      refunded: sum('refund_amount'),
      commission: sum('commission'),
      from_art_crew: sum('net_payable'),
      collected_directly: sum('balance'),
      your_total: sum('your_total'),
      payouts_received: payouts.reduce((s, p) => s + p.amount, 0),
      due_at_month_end: dueAtMonthEnd,
    },
    bookings: bookings.map(transactionView),
    payouts,
  };
};

const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const TOTAL_LINES = [
  ['Bookings completed', 'bookings', false],
  ['Booking value', 'business_value'],
  ['Refunded to clients', 'refunded'],
  ['Art Crew commission', 'commission'],
  ['Payable by Art Crew (advance - refunds - commission)', 'from_art_crew'],
  ['Collected by you from clients (balance)', 'collected_directly'],
  ['Your total earnings', 'your_total'],
  ['Payouts received this month', 'payouts_received'],
  ['Still due from Art Crew at month end', 'due_at_month_end'],
];

const renderPdf = (s) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const left = 40;
    const right = doc.page.width - 40;

    header(doc, `Partner statement: ${monthName(s.month)}`);
    doc.font('Helvetica-Bold').text(`${s.partner.name} (${s.partner.type})`);
    doc
      .font('Helvetica')
      .fillColor('#555')
      .text(`Generated ${new Date(s.generated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`);
    doc.fillColor('#000').moveDown();

    for (const [label, key, money = true] of TOTAL_LINES) {
      const y = doc.y;
      doc.font(key === 'your_total' ? 'Helvetica-Bold' : 'Helvetica').text(label, left, y, { width: 360 });
      doc.text(money ? rupees(s.totals[key]) : String(s.totals[key]), 400, y, { width: 120, align: 'right' });
      doc.moveDown(0.25);
    }
    doc.moveDown();

    const table = (title, cols, rows) => {
      doc.font('Helvetica-Bold').fontSize(11).text(title, left);
      doc.moveDown(0.3).fontSize(8);
      const line = (cells, bold) => {
        if (doc.y > doc.page.height - 60) doc.addPage();
        const y = doc.y;
        let x = left;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
        cells.forEach((c, i) => {
          doc.text(String(c ?? ''), x, y, {
            width: cols[i].w - 4,
            align: cols[i].money ? 'right' : 'left',
            height: 10, // one line per cell; long text ends with …
            ellipsis: true,
          });
          x += cols[i].w;
        });
        doc.y = y + 13;
      };
      line(
        cols.map((c) => c.h),
        true
      );
      doc
        .moveTo(left, doc.y - 2)
        .lineTo(right, doc.y - 2)
        .strokeColor('#ccc')
        .stroke();
      if (!rows.length) line(['None']);
      rows.forEach((r) => line(r));
      doc.moveDown().fontSize(10);
    };

    table(
      'Bookings completed',
      [
        { h: 'Booking', w: 62 },
        { h: 'Client', w: 100 },
        { h: 'Shoot', w: 120 },
        { h: 'Completed', w: 62 },
        { h: 'Value', w: 62, money: true },
        { h: 'Advance', w: 58, money: true },
        { h: 'Refunded', w: 58, money: true },
        { h: 'Commission', w: 62, money: true },
        { h: 'From Art Crew', w: 70, money: true },
        { h: 'Balance', w: 58, money: true },
        { h: 'Payout', w: 50 },
      ],
      s.bookings.map((b) => [
        b.code,
        b.client_name,
        b.dates.join(', '),
        istDay(b.completed_at),
        rupees(b.total),
        rupees(b.advance),
        rupees(b.refund_amount),
        rupees(b.commission),
        rupees(b.net_payable),
        rupees(b.balance),
        b.payout_status,
      ])
    );
    table(
      'Payouts received',
      [
        { h: 'Date', w: 70 },
        { h: 'Method', w: 60 },
        { h: 'Reference (UTR)', w: 180 },
        { h: 'Bookings', w: 360 },
        { h: 'Amount', w: 90, money: true },
      ],
      s.payouts.map((p) => [istDay(p.paid_at), p.method, p.reference, p.booking_codes.join(', '), rupees(p.amount)])
    );

    doc.fontSize(8).fillColor('#777').text('Amounts in Indian rupees. Dates in IST.', left);
    doc.end();
  });

const renderXlsx = async (s) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Art Crew';
  wb.created = new Date(s.generated_at);
  const money = '#,##0';

  const summary = wb.addWorksheet('Summary');
  summary.columns = [{ width: 52 }, { width: 18 }];
  summary.addRow([`Partner statement: ${monthName(s.month)}`]).font = { bold: true, size: 14 };
  summary.addRow([`${s.partner.name} (${s.partner.type})`]);
  summary.addRow([]);
  for (const [label, key, isMoney = true] of TOTAL_LINES) {
    const row = summary.addRow([label, s.totals[key]]);
    if (isMoney) row.getCell(2).numFmt = money;
    if (key === 'your_total') row.font = { bold: true };
  }

  const sheet = (name, columns, rows) => {
    const ws = wb.addWorksheet(name);
    ws.columns = columns.map((c) => ({ header: c.h, key: c.k, width: c.w || 14, style: c.money ? { numFmt: money } : {} }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    rows.forEach((r) => ws.addRow(r));
  };
  sheet(
    'Bookings',
    [
      { h: 'Booking', k: 'code' },
      { h: 'Client', k: 'client_name', w: 24 },
      { h: 'Shoot dates', k: 'dates', w: 24 },
      { h: 'Completed', k: 'completed' },
      { h: 'Booking value', k: 'total', money: true },
      { h: 'Advance', k: 'advance', money: true },
      { h: 'Refunded', k: 'refund_amount', money: true },
      { h: 'Commission', k: 'commission', money: true },
      { h: 'From Art Crew', k: 'net_payable', money: true },
      { h: 'Balance (collected by you)', k: 'balance', money: true, w: 24 },
      { h: 'Your total', k: 'your_total', money: true },
      { h: 'Payout', k: 'payout_status' },
      { h: 'Payout reference', k: 'payout_ref', w: 24 },
    ],
    s.bookings.map((b) => ({ ...b, dates: b.dates.join(', '), completed: istDay(b.completed_at), payout_ref: b.payout?.reference || '' }))
  );
  sheet(
    'Payouts',
    [
      { h: 'Date', k: 'date' },
      { h: 'Method', k: 'method' },
      { h: 'Reference (UTR)', k: 'reference', w: 28 },
      { h: 'Bookings', k: 'bookings', w: 40 },
      { h: 'Amount', k: 'amount', money: true },
    ],
    s.payouts.map((p) => ({ ...p, date: istDay(p.paid_at), bookings: p.booking_codes.join(', ') }))
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
};

const statement = async (partner, month, format) => {
  const data = await statementData(partner, month);
  if (format === 'json') return { data };
  const base = `statement-${month}`;
  if (format === 'xlsx') {
    return {
      file: await renderXlsx(data),
      filename: `${base}.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
  return { file: await renderPdf(data), filename: `${base}.pdf`, contentType: 'application/pdf' };
};

module.exports = { transactions, earnings, payout, statement };
