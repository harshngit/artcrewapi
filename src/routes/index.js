const router = require('express').Router();

// Every module router and the path it is mounted at under /api/v1.
// The Swagger route-coverage test reads this list, so register new modules HERE (not with a bare router.use).
const mounts = [
  ['/auth', require('./auth.routes')],
  ['/me', require('./me.routes')],
  ['/partners', require('./partners.routes')],
  ['/partners/me/kyc', require('./kyc.routes')],
  ['/search', require('./search.routes')],
  ['/uploads', require('./uploads.routes')],
  ['/bookings', require('./bookings.routes')],
  ['/payments', require('./payments.routes')],
  ['/notifications', require('./notifications.routes')],
  ['/threads', require('./threads.routes')],
  ['/admin/users', require('./adminUser.routes')],
  ['/admin/partners', require('./adminPartner.routes')],
  ['/admin/kyc', require('./adminKyc.routes')],
  ['/admin/bookings', require('./adminBooking.routes')],
];

for (const [path, moduleRouter] of mounts) router.use(path, moduleRouter);

module.exports = { router, mounts };
