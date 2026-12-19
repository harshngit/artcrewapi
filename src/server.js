const env = require('./config/env');
const pool = require('./config/db');
const app = require('./app');
const logger = require('./utils/logger');
const bookingSweeper = require('./jobs/bookingSweeper');
const reminders = require('./jobs/reminders');
const faceIndexer = require('./jobs/faceIndexer');
const hub = require('./realtime/hub');

const start = async () => {
  await pool.query('SELECT 1');
  console.log('✅ PostgreSQL connected');

  const server = app.listen(env.port, () => {
    console.log(`🚀 API running on http://localhost:${env.port}/api/v1  (docs: /api-docs, live: ${hub.PATH})`);
  });
  hub.attach(server);
  bookingSweeper.start();
  reminders.start();
  faceIndexer.start();
  if (env.payments.mode !== 'razorpay') logger.warn(`⚠️  PAYMENTS_MODE=${env.payments.mode}: no real payments are taken`);
  if (env.push.mode !== 'fcm') logger.warn(`⚠️  PUSH_MODE=${env.push.mode}: no push notifications are sent to phones`);
  if (env.face.mode !== 'rekognition')
    logger.warn(`⚠️  FACE_MODE=${env.face.mode}: gallery face search is ${env.face.mode === 'off' ? 'off' : 'simulated'}`);
  if (env.calls.mode !== 'exotel') logger.warn(`⚠️  CALLS_MODE=${env.calls.mode}: masked calls are not connected`);

  const shutdown = (signal) => {
    console.log(`${signal} received — shutting down`);
    bookingSweeper.stop();
    reminders.stop();
    faceIndexer.stop();
    hub.close();
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

start().catch((err) => {
  console.error('❌ Failed to start:', err.message);
  process.exit(1);
});
