// Minimal logger. Kept as one module so it can be swapped for pino/winston later without touching callers.
const env = require('../config/env');

const logger = {
  info: (...args) => {
    if (!env.isTest) console.log(...args);
  },
  warn: (...args) => console.warn(...args),
  error: (...args) => console.error(...args),
};

module.exports = logger;
