const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');

const { loadEnv } = require('./config/env');
const { AppError } = require('./shared/errors/app-error');
const v1Routes = require('./routes/v1.routes');
const { createRateLimiter } = require('./middleware/rate-limiter');
const { CLIENT_IP_SOURCE_SETTING } = require('./middleware/client-ip');
const { notFoundMiddleware } = require('./middleware/not-found.middleware');
const { errorMiddleware } = require('./middleware/error.middleware');
const { deliveryPump, responseSignals } = require('./modules/notifications/notification-delivery.pump');
const { verifyEmailPage } = require('./modules/auth/verify-email-page');
const { resetPasswordPage } = require('./modules/auth/reset-password-page');
const { verifyEmailChangePage } = require('./modules/auth/verify-email-change-page');

function configureProxyTrust(app, nodeEnv) {
  // Render appends to X-Forwarded-For, so its leftmost entry is caller-controlled.
  // Keep Express from using that chain for req.ip or req.protocol.
  app.set('trust proxy', false);
  app.set(CLIENT_IP_SOURCE_SETTING, nodeEnv === 'production' ? 'cloudflare' : 'socket');
}

function isSameOrigin({ origin, host, protocol, nodeEnv }) {
  // Public Render traffic terminates TLS before reaching Express. With proxy
  // trust disabled, req.protocol is http inside the service even for HTTPS.
  const publicProtocol = nodeEnv === 'production' ? 'https' : protocol;
  return Boolean(origin && host) && origin.toLowerCase() === `${publicProtocol}://${host}`.toLowerCase();
}

/**
 * Builds and configures the Express application. Does not call
 * app.listen() and does not connect to MongoDB — safe to import and
 * invoke in tests without a running server or a live database.
 */
function createApp({ pump = deliveryPump } = {}) {
  const env = loadEnv();
  const app = express();

  configureProxyTrust(app, env.nodeEnv);

  // Security headers first.
  app.use(helmet());

  // History failures from CORS, the global limiter, and parsing are private too.
  // Express mount matching keeps this scoped to the history path and children.
  app.use('/api/v1/assistant/conversations', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // Allowlist-based CORS. Requests with no Origin header (native apps,
  // server-to-server calls, curl, tests) are always allowed through;
  // browser requests from unlisted origins are rejected.
  //
  // A page the API itself serves (the web verify-email and reset-password pages)
  // calls the API from the API's own origin, and browsers attach an Origin header
  // to that POST. A request from the server's own origin is same-origin, not
  // cross-site, so it is allowed without being listed. The match is exact on
  // scheme, host and port: any other origin still needs to be in CORS_ORIGINS.
  app.use(
    cors((req, callback) => {
      const origin = req.get('Origin');
      const host = req.get('Host');
      const sameOrigin = isSameOrigin({ origin, host, protocol: req.protocol, nodeEnv: env.nodeEnv });
      if (!origin || sameOrigin || env.corsOrigins.includes(origin)) {
        return callback(null, { origin: true, credentials: true });
      }
      return callback(
        new AppError('Origin not allowed by CORS policy.', {
          statusCode: 403,
          code: 'CORS_NOT_ALLOWED',
        })
      );
    })
  );

  if (env.nodeEnv === 'development') {
    app.use(morgan('dev'));
  }

  // Baseline rate limit, applied before body parsing to shed excess load early.
  app.use(
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      // Render's HTTP health probes run every few seconds. Counting them can
      // exhaust this shared IP budget and make the health check return 429.
      skip: (req) => req.method === 'GET' && /^\/api\/v1\/health\/?$/.test(req.path),
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use(responseSignals(pump));
  // Web landing page for the emailed verification link (works on any device, no app needed).
  app.get('/verify-email', verifyEmailPage);
  // Web page for the emailed password-reset link, for the same reason.
  app.get('/reset-password', resetPasswordPage);
  // Web page for the emailed email-change confirmation link.
  app.get('/verify-email-change', verifyEmailChangePage);
  app.use('/api/v1', v1Routes);

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}

module.exports = { createApp, configureProxyTrust, isSameOrigin };
