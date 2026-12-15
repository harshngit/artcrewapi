// Gates a route behind a feature flag: when off, it answers exactly like a route that does not exist (404).
// The code behind it stays intact and documented (marked deprecated in Swagger).
const featureFlag = (isEnabled) => (req, res, next) => {
  if (isEnabled()) return next();
  return res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}`, code: 'NOT_FOUND' });
};

module.exports = featureFlag;
