const { validationResult } = require('express-validator');
const { errorResponse } = require('../utils/response');

// Runs after an express-validator chain; responds 422 with field errors if any failed.
const validate = (req, res, next) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    const errors = result.array().map((e) => ({ field: e.path, message: e.msg }));
    return errorResponse(res, 422, 'Validation failed', errors);
  }
  next();
};

module.exports = validate;
