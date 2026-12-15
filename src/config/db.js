const { Pool, types } = require('pg');
require('./env');

// Keep DATE columns as plain 'YYYY-MM-DD' strings instead of local-midnight JS Dates
// (which shift a day when serialised to UTC). TIMESTAMPTZ is unaffected.
types.setTypeParser(1082, (val) => val);
// NUMERIC -> JS number (amounts/coordinates fit comfortably in a double).
types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));

const useSSL = process.env.DB_SSL === 'true';

const baseOptions = {
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: useSSL ? { rejectUnauthorized: false } : false,
};

const pool = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL, ...baseOptions }
    : {
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT, 10) || 5432,
        database: process.env.DB_NAME || 'artcrew',
        user: process.env.DB_USER || 'postgres',
        password: process.env.DB_PASSWORD || '',
        ...baseOptions,
      }
);

pool.on('error', (err) => {
  console.error('❌ PostgreSQL pool error:', err.message);
});

// Run `fn(client)` inside BEGIN/COMMIT; rolls back on any thrown error.
const withTransaction = async (fn) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

module.exports = pool;
module.exports.withTransaction = withTransaction;
