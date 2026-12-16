// Machine-readable `code` sent with every error response. The app should branch on `code`,
// never on `message` (messages are for display and may change).
const DEFAULT_CODE_BY_STATUS = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_ERROR',
  413: 'FILE_TOO_LARGE',
  429: 'RATE_LIMITED',
  500: 'SERVER_ERROR',
  501: 'NOT_IMPLEMENTED',
  502: 'UPSTREAM_ERROR',
};

const codeForStatus = (status) => DEFAULT_CODE_BY_STATUS[status] || (status >= 500 ? 'SERVER_ERROR' : 'BAD_REQUEST');

module.exports = { DEFAULT_CODE_BY_STATUS, codeForStatus };
