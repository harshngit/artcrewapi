const { codeForStatus } = require('./errorCodes');

const successResponse = (res, statusCode = 200, message = 'Success', data = null, meta = null) => {
  const payload = { success: true, message };
  if (data !== null) payload.data = data;
  if (meta !== null) payload.meta = meta;
  return res.status(statusCode).json(payload);
};

const errorResponse = (res, statusCode = 500, message = 'Internal server error', errors = null, code = null) => {
  const payload = { success: false, message, code: code || codeForStatus(statusCode) };
  if (errors) payload.errors = errors;
  return res.status(statusCode).json(payload);
};

module.exports = { successResponse, errorResponse };
