// Runs once before the whole suite: empty the test database, apply every migration, seed the minimum.
const { applyTestEnv } = require('./testEnv');

module.exports = async () => {
  applyTestEnv();
  const pool = require('../../src/config/db');
  const runMigrations = require('../../src/config/migrate');

  try {
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
    await pool.query('CREATE SCHEMA public');
    const silent = console.log;
    console.log = () => {};
    try {
      await runMigrations(); // also seeds the Ludhiana city (001)
    } finally {
      console.log = silent;
    }
  } finally {
    await pool.end();
  }
};
