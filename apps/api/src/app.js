const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');

const { loadEnv } = require('./config/env');
const { AppError } = require('./shared/errors/app-error');
const v1Routes = require('./routes/v1.routes');
const { createRateLimiter } = require('./middleware/rate-limiter');
const { notFoundMiddleware } = require('./middleware/not-found.middleware');
const { errorMiddleware } = require('./middleware/error.middleware');
const { deliveryPump, responseSignals } = require('./modules/notifications/notification-delivery.pump');
const { verifyEmailPage } = require('./modules/auth/verify-email-page');
const { resetPasswordPage } = require('./modules/auth/reset-password-page');
const { verifyEmailChangePage } = require('./modules/auth/verify-email-change-page');

// Render can route a request through more than one edge/load-balancer hop and
// guarantees that the first X-Forwarded-For entry is the real client address.
// Trust that complete chain only in production, where the service is reachable
// through Render's ingress. Local and test traffic continues to ignore client-
// supplied forwarding headers.
function trustRenderProxyChain() {
  return true;
}

function configureProxyTrust(app, nodeEnv) {
  app.set('trust proxy', nodeEnv === 'production' ? trustRenderProxyChain : false);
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
      const sameOrigin = Boolean(origin && host) && origin.toLowerCase() === `${req.protocol}://${host}`.toLowerCase();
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

module.exports = { createApp, configureProxyTrust };
