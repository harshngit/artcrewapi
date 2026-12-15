const env = require('./config/env');
const pool = require('./config/db');
const app = require('./app');

const start = async () => {
  await pool.query('SELECT 1');
  console.log('✅ PostgreSQL connected');

  const server = app.listen(env.port, () => {
    console.log(`🚀 API running on http://localhost:${env.port}/api/v1  (docs: /api/docs)`);
  });

  const shutdown = (signal) => {
    console.log(`${signal} received — shutting down`);
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

start().catch((err) => {
  console.error('❌ Failed to start:', err.message);
  process.exit(1);
});
