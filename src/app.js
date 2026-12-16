const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const swaggerUi = require('swagger-ui-express');

const env = require('./config/env');
const { router: routes } = require('./routes');
const { apiLimiter } = require('./middleware/rateLimit.middleware');
const { notFound, errorHandler } = require('./middleware/errorHandler.middleware');

const app = express();

// Behind a load balancer / reverse proxy: trust the first hop so req.ip is the real client.
app.set('trust proxy', 1);

// ─── Swagger UI ── mounted before helmet, whose default CSP blocks Swagger UI's assets.
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// HTTP basic auth for the docs in production (env.js refuses to start without the credentials).
const docsAuth = (req, res, next) => {
  if (!env.isProd) return next();
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString();
    const sep = decoded.indexOf(':');
    if (sep > -1 && safeEqual(decoded.slice(0, sep), env.swagger.user) && safeEqual(decoded.slice(sep + 1), env.swagger.password)) {
      return next();
    }
  }
  res.set('WWW-Authenticate', 'Basic realm="Art Crew API docs"');
  return res.status(401).send('Authentication required');
};

if (env.swagger.enabled) {
  const swaggerSpec = require('./config/swagger');
  app.get('/api-docs.json', docsAuth, (req, res) => res.json(swaggerSpec));
  app.use(
    '/api-docs',
    docsAuth,
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec, {
      customSiteTitle: 'Art Crew API Docs',
      customCss: `
        .swagger-ui .topbar { background-color: #111827; }
        .swagger-ui .topbar .download-url-wrapper { display: none; }
        .swagger-ui .info .title { color: #111827; }
        .swagger-ui .btn.authorize { background-color: #2563eb; border-color: #2563eb; color: #fff !important; }
        .swagger-ui .btn.authorize svg { fill: #fff; }
      `,
      swaggerOptions: {
        persistAuthorization: true, // keep the pasted token across page reloads
        docExpansion: 'list',
        filter: true,
        displayRequestDuration: true,
        tryItOutEnabled: true,
      },
    })
  );
  app.get('/api/docs', (req, res) => res.redirect(301, '/api-docs'));
}

// ─── Uploaded images (STORAGE_DRIVER=local). Before helmet: images must load cross-origin.
// File names are random and never reused, so they can be cached forever.
if (env.storage.driver === 'local') {
  app.use(
    '/files',
    express.static(env.storage.localDir, {
      index: false,
      dotfiles: 'deny',
      immutable: true,
      maxAge: '365d',
      setHeaders: (res) => {
        res.set('X-Content-Type-Options', 'nosniff');
        res.set('Cross-Origin-Resource-Policy', 'cross-origin');
        res.set('Content-Security-Policy', "default-src 'none'");
      },
    })
  );
}

app.use(helmet());
app.use(
  cors({
    // Dev: allow any origin. Production with no CORS_ORIGINS: deny all cross-origin requests (never '*').
    origin: env.corsOrigins.length ? env.corsOrigins : !env.isProd,
    credentials: true,
  })
);
// Keep the raw bytes too: payment webhooks are signed over the exact body.
app.use(
  express.json({
    limit: '1mb',
    verify: (req, res, buf) => {
      if (req.originalUrl.startsWith('/api/v1/payments/webhook')) req.rawBody = buf.toString('utf8');
    },
  })
);
// Express 5 leaves req.body undefined when a request has no body (e.g. POST /bookings/{id}/cancel with no reason).
app.use((req, res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});
if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));

app.get('/health', (req, res) => res.json({ success: true, message: 'OK', time: new Date().toISOString() }));

app.use('/api/v1', apiLimiter, routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
