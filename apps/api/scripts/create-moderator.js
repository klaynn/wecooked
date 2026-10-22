const mongoose = require('mongoose');
const { parseArgs, assertTargetAllowed, validateAdminInput } = require('./create-admin');

// Creates a verified, full (non-probation) moderator in a deployment database.
// A moderator without `moderatorProbation` is never on probation, so none is set.
//
// Same safety rules as create-admin.js: dry-run by default; --apply needs
// --confirm-target=<database>; refuses wecooked-dev and wecooked-production; refuses an
// email that already has an account (never promotes or overwrites); the password comes
// from MODERATOR_PASSWORD, never argv, and is never printed; connection string from
// TARGET_MONGODB_URI. autoIndex is off: run provision-staging-indexes.js first.
//
//   MODERATOR_EMAIL, MODERATOR_NAME, MODERATOR_PASSWORD, TARGET_MONGODB_URI
//   node scripts/create-moderator.js
//   node scripts/create-moderator.js --apply --confirm-target=wecooked-staging
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

async function main(argv = process.argv.slice(2), env = process.env) {
  const { apply, confirmTarget } = parseArgs(argv);
  const targetUri = env.TARGET_MONGODB_URI;
  if (!targetUri) throw new Error('Set TARGET_MONGODB_URI.');
  if (!env.MODERATOR_EMAIL || !env.MODERATOR_NAME || !env.MODERATOR_PASSWORD) {
    throw new Error('Set MODERATOR_EMAIL, MODERATOR_NAME and MODERATOR_PASSWORD.');
  }

  const { registerSchema } = require('../src/modules/auth/auth.validation');
  const input = validateAdminInput(
    { name: env.MODERATOR_NAME, email: env.MODERATOR_EMAIL, password: env.MODERATOR_PASSWORD }, registerSchema
  );

  await mongoose.connect(targetUri, { serverSelectionTimeoutMS: 15000 });
  try {
    const targetName = mongoose.connection.name;
    assertTargetAllowed({ targetName, apply, confirmTarget });

    const User = require('../src/modules/users/user.model');
    const userService = require('../src/modules/users/user.service');
    const email = input.email.trim().toLowerCase();
    const existing = await User.findOne({ email }).select('role emailVerified').lean();
    const output = { mode: apply ? 'apply' : 'dry-run', target: targetName, email };

    if (existing) {
      output.result = 'blocked-account-exists-not-modified';
      console.log(JSON.stringify(output, null, 2));
      process.exitCode = 1;
      return;
    }
    if (!apply) {
      output.result = 'would-create-moderator';
      console.log(JSON.stringify(output, null, 2));
      return;
    }

    const created = await userService.registerUser({ name: input.name, email, password: input.password });
    await User.updateOne(
      { _id: created._id },
      { $set: { role: 'moderator', emailVerified: true }, $unset: { moderatorProbation: '' } }
    );
    output.result = 'created-moderator';
    console.log(JSON.stringify(output, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  main().catch((error) => {
    console.error(`create-moderator failed: ${error.message}`);
    process.exit(1);
  });
}
