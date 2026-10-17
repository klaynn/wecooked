function isNotif3QaTarget(env) {
  if (env?.nodeEnv !== 'test' || typeof env.mongodbUri !== 'string') return false;
  try {
    const uri = new URL(env.mongodbUri);
    return decodeURIComponent(uri.pathname.replace(/^\//, '')) === 'wecooked_notif3_test';
  } catch {
    return false;
  }
}

function configureMongooseForEnvironment(mongoose, env) {
  if (!isNotif3QaTarget(env)) return false;
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  return true;
}

module.exports = { isNotif3QaTarget, configureMongooseForEnvironment };
