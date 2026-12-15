// Throw from anywhere in a request; the error handler turns it into { success: false, message }.
class AppError extends Error {
  constructor(statusCode, message, extra = null) {
    super(message);
    this.statusCode = statusCode;
    this.extra = extra; // merged into the error payload (e.g. retry_after, attempts_left)
  }
}

module.exports = AppError;
