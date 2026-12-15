const router = require('express').Router();

router.use('/auth', require('./auth.routes'));
router.use('/me', require('./me.routes'));
router.use('/admin/users', require('./adminUser.routes'));

module.exports = router;
