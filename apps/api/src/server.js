const mongoose = require('mongoose');
const { loadEnv } = require('./config/env');
const { configureMongooseForEnvironment } = require('./config/mongoose-safety');
const { connectDatabase, disconnectDatabase } = require('./config/database');

async function start() {
  const env = loadEnv();

  // Isolated NOTIF3 QA startup verifies explicitly provisioned indexes below.
  // Disable schema automation for that exact test database before importing
  // app models. Other API startup modes keep their existing behavior.
  configureMongooseForEnvironment(mongoose, env);
  const { createApp } = require('./app');
  const { verifyRequiredIndexes } = require('./config/required-indexes');
  const { deliveryPump } = require('./modules/notifications/notification-delivery.pump');

  await connectDatabase(env.mongodbUri, env.nodeEnv);

  // The AI2 history indexes are schema-declared. Mongoose builds them in the
  // background after connect, so wait for that (a no-op when automation is
  // disabled) before the read-only verification below can race the build.
  await Promise.all(['AssistantConversation', 'AssistantMessage', 'AssistantRequest']
    .map((name) => mongoose.model(name).init()));

  // Read-only. Refuses to serve traffic when the unique auth-identity index is
  // missing or has drifted. This check never creates or repairs THAT index —
  // the auth-identity migration is its only creator. It says nothing about the
  // other schema-declared indexes Mongoose still manages on its own.
  await verifyRequiredIndexes({ mfaRolloutEnabled: env.mfa.rolloutEnabled });

  // MFA keys arrive as one secret (MFA_KEYS) from the deployment secret store.
  // A malformed secret throws here, at startup, never during a login.
  if (process.env.MFA_KEYS) {
    const { createMfaKeyResolver } = require('./modules/auth/mfa-key-resolver');
    require('./modules/auth/auth.service').configureMfaKeyResolver(
      createMfaKeyResolver(process.env.MFA_KEYS, { forbiddenSecrets: [process.env.JWT_ACCESS_SECRET] })
    );
  }

  // Fail closed: new enrollment needs the key custody adapter. Without it an
  // enrolled account could never complete login, so refuse to serve instead.
  if (env.mfa.enrollmentEnabled && !require('./modules/auth/auth.service').hasMfaKeyResolver()) {
    throw new Error('MFA enrollment is enabled but no MFA key resolver is configured.');
  }

  const app = createApp();
  // Erases decided Moderator application answers after the retention period (daily, idempotent).
  const statementRetention = require('./modules/moderator-applications/statement-retention')
    .startStatementRetentionJob();
  const server = app.listen(env.port, () => {
    console.log(`[server] listening on port ${env.port} (${env.nodeEnv})`);
    deliveryPump.signal('startup');
  });

  let shuttingDown = false;

  async function shutdown(signal) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[server] received ${signal}, shutting down...`);
    statementRetention.stop();

    const drain = deliveryPump.stopAndDrain(22000);
    const httpClosed = new Promise((resolve) => server.close(resolve));
    try {
      const drained = await drain;
      if (!drained) console.warn('[notification-delivery] shutdown drain deadline reached');
      let timer;
      const closed = await Promise.race([httpClosed.then(() => true),
        new Promise((resolve) => { timer = setTimeout(() => resolve(false), 2000); })]);
      clearTimeout(timer);
      if (!closed) console.warn('[server] HTTP shutdown deadline reached');
      await disconnectDatabase();
      process.exit(0);
    } catch (error) {
      console.error('[server] shutdown failed:', error?.code || 'SHUTDOWN_FAILED');
      process.exit(1);
    }
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((error) => {
  console.error('[server] failed to start:', error.message);
  process.exit(1);
});
