// Support tickets (app users) and the support queue (staff).
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const TicketService = require('../services/ticket.service');

const ok = (res, message, data, status = 200, meta) => successResponse(res, status, message, data, meta);

// ── App users ──
const uploads = async (req, res) => ok(res, 'Upload URLs created', await TicketService.createUploads(req.user, req.body.files), 201);

const create = async (req, res) =>
  ok(
    res,
    'Ticket raised',
    await TicketService.create(
      req.user,
      {
        category: req.body.category,
        subject: req.body.subject,
        description: req.body.description,
        bookingId: req.body.booking_id,
        attachments: req.body.attachments,
      },
      req.ip
    ),
    201
  );

const listMine = async (req, res) => {
  const pg = getPagination(req.query);
  const { tickets, total } = await TicketService.listMine(req.user, { status: req.query.status, ...pg });
  return ok(res, 'Tickets fetched', tickets, 200, paginationMeta(pg, total));
};

const getMine = async (req, res) => ok(res, 'Ticket fetched', await TicketService.getMine(req.user, req.params.id));
const reply = async (req, res) =>
  ok(
    res,
    'Reply sent',
    await TicketService.reply(req.user, req.params.id, { body: req.body.body, attachments: req.body.attachments }, req.ip),
    201
  );
const close = async (req, res) => ok(res, 'Ticket closed', await TicketService.close(req.user, req.params.id, req.ip));
const reopen = async (req, res) =>
  ok(res, 'Ticket reopened', await TicketService.reopen(req.user, req.params.id, { reason: req.body.reason }, req.ip));
const rate = async (req, res) =>
  ok(
    res,
    'Thanks for your feedback',
    await TicketService.rate(req.user, req.params.id, { rating: req.body.rating, comment: req.body.comment }, req.ip)
  );

// ── Staff ──
const adminList = async (req, res) => {
  const pg = getPagination(req.query);
  const { tickets, total } = await TicketService.adminList(req.user, {
    status: req.query.status,
    priority: req.query.priority,
    category: req.query.category,
    assigned: req.query.assigned,
    overdue: req.query.overdue === 'true',
    q: req.query.q ? String(req.query.q).trim() : undefined,
    ...pg,
  });
  return ok(res, 'Tickets fetched', tickets, 200, paginationMeta(pg, total));
};

const adminGet = async (req, res) => ok(res, 'Ticket fetched', await TicketService.adminGet(req.params.id));
const staffMessage = async (req, res) =>
  ok(
    res,
    req.body.internal ? 'Note added' : 'Reply sent',
    await TicketService.staffMessage(
      req.user,
      req.params.id,
      { body: req.body.body, attachments: req.body.attachments, internal: req.body.internal },
      req.ip
    ),
    201
  );
const adminUpdate = async (req, res) =>
  ok(
    res,
    'Ticket updated',
    await TicketService.adminUpdate(
      req.user,
      req.params.id,
      { status: req.body.status, priority: req.body.priority, assignedTo: req.body.assigned_to },
      req.ip
    )
  );
const stats = async (req, res) => ok(res, 'Ticket stats fetched', await TicketService.stats());

module.exports = { uploads, create, listMine, getMine, reply, close, reopen, rate, adminList, adminGet, staffMessage, adminUpdate, stats };
