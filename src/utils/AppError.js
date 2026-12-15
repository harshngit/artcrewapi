const { codeForStatus } = require('./errorCodes');

// Throw from anywhere in a request; the error handler turns it into { success: false, message, code }.
//   throw new AppError(409, 'This email is already registered', { code: 'EMAIL_TAKEN' });
class AppError extends Error {
  constructor(statusCode, message, extra = null) {
    super(message);
    this.statusCode = statusCode;
    const { code, ...rest } = extra || {};
    this.code = code || codeForStatus(statusCode);
    this.extra = Object.keys(rest).length ? rest : null; // merged into the error payload (e.g. retry_after, attempts_left)
  }
}

module.exports = AppError;
