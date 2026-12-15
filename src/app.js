const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const swaggerUi = require('swagger-ui-express');

const env = require('./config/env');
const routes = require('./routes');
const { apiLimiter } = require('./middleware/rateLimit.middleware');
const { notFound, errorHandler } = require('./middleware/errorHandler.middleware');

const app = express();

// Behind a load balancer / reverse proxy: trust the first hop so req.ip is the real client.
app.set('trust proxy', 1);

// ─── Swagger UI ── mounted before helmet, whose default CSP blocks Swagger UI's assets.
if (env.swaggerEnabled) {
  const swaggerSpec = require('./config/swagger');
  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec, {
      customSiteTitle: 'ArtCrew API Docs',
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
  app.get('/api-docs.json', (req, res) => res.json(swaggerSpec));
  app.get('/api/docs', (req, res) => res.redirect(301, '/api-docs'));
}

app.use(helmet());
app.use(
  cors({
    origin: env.corsOrigins.length ? env.corsOrigins : true,
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(morgan(env.isProd ? 'combined' : 'dev'));

app.get('/health', (req, res) => res.json({ success: true, message: 'OK', time: new Date().toISOString() }));

app.use('/api/v1', apiLimiter, routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
