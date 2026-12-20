const router = require('express').Router();

// Every module router and the path it is mounted at under /api/v1.
// The Swagger route-coverage test reads this list, so register new modules HERE (not with a bare router.use).
const mounts = [
  ['/auth', require('./auth.routes')],
  ['/me', require('./me.routes')],
  ['/me', require('./enquiries.routes').me],
  ['/me', require('./tickets.routes').me],
  ['/partners', require('./partners.routes')],
  ['/partners/me/kyc', require('./kyc.routes')],
  ['/partners/me/payouts', require('./payouts.routes')],
  ['/partners/me', require('./partnerEnquiries.routes')],
  ['/search', require('./search.routes')],
  ['/search', require('./masters.routes').suggest],
  ['/categories', require('./masters.routes').categories],
  ['/cities', require('./masters.routes').cities],
  ['/home', require('./masters.routes').home],
  ['/uploads', require('./uploads.routes')],
  ['/enquiries', require('./enquiries.routes').enquiries],
  ['/quotations', require('./quotations.routes')],
  ['/bookings', require('./bookings.routes')],
  ['/bookings', require('./galleries.routes').bookingRoutes],
  ['/galleries', require('./galleries.routes').galleries],
  ['/public/g', require('./galleries.routes').publicG],
  ['/albums', require('./galleries.routes').albums],
  ['/payments', require('./payments.routes')],
  ['/notifications', require('./notifications.routes')],
  ['/threads', require('./threads.routes')],
  ['/disputes', require('./disputes.routes')],
  ['/tickets', require('./tickets.routes').tickets],
  ['/admin/dashboard', require('./adminDashboard.routes')],
  ['/admin/users', require('./adminUser.routes')],
  ['/admin/partners', require('./adminPartner.routes')],
  ['/admin/kyc', require('./adminKyc.routes')],
  ['/admin/bookings', require('./adminBooking.routes')],
  ['/admin/enquiries', require('./adminEnquiries.routes')],
  ['/admin/galleries', require('./galleries.routes').admin],
  ['/admin/payments', require('./adminPayments.routes')],
  ['/admin/payouts', require('./adminPayouts.routes')],
  ['/admin/disputes', require('./adminDisputes.routes')],
  ['/admin/tickets', require('./tickets.routes').admin],
  ['/admin/reviews', require('./adminReviews.routes')],
  ['/admin/search-terms', require('./adminSearchTerms.routes')],
  ['/admin/categories', require('./adminMasters.routes').categories],
  ['/admin/cities', require('./adminMasters.routes').cities],
  ['/admin/banners', require('./adminMasters.routes').banners],
  ['/admin/audit-logs', require('./adminAudit.routes')],
];

for (const [path, moduleRouter] of mounts) router.use(path, moduleRouter);

module.exports = { router, mounts };
