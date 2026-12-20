// Notifications, booking chat and masked calls.
const AppError = require('../utils/AppError');
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const NotificationModel = require('../models/notification.model');
const NotificationService = require('../services/notification.service');
const ChatService = require('../services/chat.service');
const CallService = require('../services/call.service');

// ── Notifications ──

// GET /notifications?unread=true&page=&limit=
const listNotifications = async (req, res) => {
  const pg = getPagination(req.query);
  const { notifications, total, unread } = await NotificationService.list(req.user.id, {
    unreadOnly: req.query.unread === 'true',
    limit: pg.limit,
    offset: pg.offset,
  });
  return successResponse(res, 200, 'Notifications fetched', notifications, { ...paginationMeta(pg, total), unread });
};

// POST /notifications/:id/read
const readNotification = async (req, res) => {
  const n = await NotificationModel.markRead(req.user.id, req.params.id);
  if (!n) throw new AppError(404, 'Notification not found', { code: 'NOT_FOUND' });
  return successResponse(res, 200, 'Marked as read', NotificationService.serialize(n));
};

// POST /notifications/read-all
const readAllNotifications = async (req, res) =>
  successResponse(res, 200, 'All marked as read', { updated: await NotificationModel.markAllRead(req.user.id) });

// ── Chat ──

// GET /threads
const listThreads = async (req, res) => {
  const pg = getPagination(req.query);
  const { threads, total, unread_total: unreadTotal } = await ChatService.list(req.user, { limit: pg.limit, offset: pg.offset });
  return successResponse(res, 200, 'Chats fetched', threads, { ...paginationMeta(pg, total), unread_total: unreadTotal });
};

// GET /threads/:id
const getThread = async (req, res) => successResponse(res, 200, 'Chat fetched', await ChatService.getThread(req.user, req.params.id));

// GET /bookings/:id/thread
const bookingThread = async (req, res) =>
  successResponse(res, 200, 'Chat fetched', await ChatService.threadForBooking(req.user, req.params.id));

// GET /threads/:id/messages?before=&limit=
const listMessages = async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 30, 100);
  const data = await ChatService.messages(req.user, req.params.id, { before: req.query.before, limit });
  return successResponse(res, 200, 'Messages fetched', data, { limit, has_more: data.length === limit });
};

// POST /threads/:id/messages
const sendMessage = async (req, res) =>
  successResponse(
    res,
    201,
    'Message sent',
    await ChatService.send(req.user, req.params.id, { text: req.body.text, imageKey: req.body.image_key })
  );

// POST /threads/:id/read
const readThread = async (req, res) => successResponse(res, 200, 'Marked as read', await ChatService.markRead(req.user, req.params.id));

// POST /threads/:id/uploads
const chatUpload = async (req, res) =>
  successResponse(
    res,
    201,
    'Upload URL created',
    await ChatService.createUpload(req.user, req.params.id, { contentType: req.body.content_type, sizeBytes: req.body.size_bytes })
  );

// GET /admin/bookings/:id/messages
const adminMessages = async (req, res) =>
  successResponse(res, 200, 'Messages fetched', await ChatService.adminMessages(req.user.id, req.params.id, req.ip));

// GET /enquiries/:id/thread — chat before booking
const enquiryThread = async (req, res) =>
  successResponse(res, 200, 'Chat fetched', await ChatService.threadForEnquiry(req.user, req.params.id));

// GET /admin/enquiries/:id/messages
const adminEnquiryMessages = async (req, res) =>
  successResponse(res, 200, 'Messages fetched', await ChatService.adminMessages(req.user.id, req.params.id, req.ip, { entity: 'enquiry' }));

// ── Calls ──

// POST /bookings/:id/call
const call = async (req, res) => successResponse(res, 200, 'Connecting your call', await CallService.connect(req.user, req.params.id));

module.exports = {
  listNotifications,
  readNotification,
  readAllNotifications,
  listThreads,
  getThread,
  bookingThread,
  enquiryThread,
  adminEnquiryMessages,
  listMessages,
  sendMessage,
  readThread,
  chatUpload,
  adminMessages,
  call,
};
