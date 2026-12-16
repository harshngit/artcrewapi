const { verifyAccessToken } = require('../utils/tokens');
const { errorResponse } = require('../utils/response');
const SessionModel = require('../models/session.model');

// Verifies the Bearer access token AND that its session is still live, so logout,
// "log out everywhere", blocking and account deletion take effect immediately.
const authenticate = async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return errorResponse(res, 401, 'Access token required', null, 'UNAUTHORIZED');
  }

  let decoded;
  try {
    decoded = verifyAccessToken(header.slice(7));
  } catch (err) {
    if (err.name === 'TokenExpiredError') return errorResponse(res, 401, 'Access token expired', null, 'TOKEN_EXPIRED');
    return errorResponse(res, 401, 'Invalid access token', null, 'UNAUTHORIZED');
  }

  const session = await SessionModel.findActiveWithUser(decoded.sid, decoded.sub);
  if (!session) return errorResponse(res, 401, 'Session expired — please log in again', null, 'SESSION_EXPIRED');
  if (session.status === 'blocked') return errorResponse(res, 403, 'Your account has been blocked', null, 'ACCOUNT_BLOCKED');

  // role comes from the DB, not the token, so a role change applies without re-login.
  req.user = { id: session.id, role: session.role, sessionId: session.session_id, app: session.app };
  next();
};

// Public endpoints that behave slightly differently for a signed-in caller: authenticate only when a token is sent.
const optionalAuth = (req, res, next) => (req.headers.authorization ? authenticate(req, res, next) : next());

const authorize =
  (...roles) =>
  (req, res, next) => {
    if (!req.user) return errorResponse(res, 401, 'Not authenticated');
    if (!roles.includes(req.user.role)) {
      return errorResponse(res, 403, 'You do not have permission to perform this action');
    }
    next();
  };

module.exports = { authenticate, optionalAuth, authorize };
