const mongoose = require('mongoose');

// Creates the first administrator in a NEW deployment database. The API has no
// self-service way to become an admin, and a fresh database has none.
//
// Safety rules:
//   - dry-run by default; --apply needs --confirm-target=<database>
//   - refuses wecooked-dev and wecooked-production
//   - refuses to touch an email that already has an account (never promotes or
//     overwrites someone); re-running after success is a no-op report
//   - the password comes from ADMIN_PASSWORD, never argv, and is never printed;
//     it must pass the same policy as normal registration
//   - connection string from TARGET_MONGODB_URI, never printed
//   - autoIndex is off: run provision-staging-indexes.js first
//
//   ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD, TARGET_MONGODB_URI
//   node scripts/create-admin.js
//   node scripts/create-admin.js --apply --confirm-target=wecooked-staging
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const PROTECTED_DATABASES = Object.freeze(['wecooked-dev', 'wecooked-production']);

function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const confirms = argv.filter((arg) => arg.startsWith('--confirm-target='));
  const unknown = argv.filter((arg) => arg !== '--apply' && !arg.startsWith('--confirm-target='));
  if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown[0]}`);
  if (confirms.length > 1) throw new Error('Pass --confirm-target only once.');
  return { apply, confirmTarget: confirms[0] ? confirms[0].slice('--confirm-target='.length) : null };
}

function assertTargetAllowed({ targetName, apply, confirmTarget }) {
  if (!targetName) throw new Error('TARGET_MONGODB_URI must name a database in its path.');
  if (PROTECTED_DATABASES.includes(targetName)) {
    throw new Error(`Refusing: ${targetName} is a protected database.`);
  }
  if (apply && confirmTarget !== targetName) {
    throw new Error(`Apply requires --confirm-target=${targetName}.`);
  }
}

// Same name/email/password rules as POST /auth/register, so the admin account
// is no weaker than any other.
function validateAdminInput({ name, email, password }, registerSchema) {
  const result = registerSchema.safeParse({ body: { name, email, password } });
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.slice(1).join('.') || 'input'))];
    throw new Error(`Invalid admin ${fields.join(', ')}: ${result.error.issues.map((i) => i.message).join(' ')}`);
  }
  return result.data.body;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const { apply, confirmTarget } = parseArgs(argv);
  const targetUri = env.TARGET_MONGODB_URI;
  if (!targetUri) throw new Error('Set TARGET_MONGODB_URI.');
  if (!env.ADMIN_EMAIL || !env.ADMIN_NAME || !env.ADMIN_PASSWORD) {
    throw new Error('Set ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD.');
  }

  const { registerSchema } = require('../src/modules/auth/auth.validation');
  const input = validateAdminInput(
    { name: env.ADMIN_NAME, email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD }, registerSchema
  );

  await mongoose.connect(targetUri, { serverSelectionTimeoutMS: 15000 });
  try {
    const targetName = mongoose.connection.name;
    assertTargetAllowed({ targetName, apply, confirmTarget });

    const User = require('../src/modules/users/user.model');
    const userService = require('../src/modules/users/user.service');
    const email = input.email.trim().toLowerCase();
    const existing = await User.findOne({ email }).select('role emailVerified status').lean();
    const output = { mode: apply ? 'apply' : 'dry-run', target: targetName, email };

    if (existing) {
      output.result = existing.role === 'admin' && existing.emailVerified === true
        ? 'already-admin-no-change'
        : 'blocked-account-exists-not-modified';
      console.log(JSON.stringify(output, null, 2));
      if (output.result !== 'already-admin-no-change') process.exitCode = 1;
      return;
    }
    if (!apply) {
      output.result = 'would-create-admin';
      console.log(JSON.stringify(output, null, 2));
      return;
    }

    const created = await userService.registerUser({ name: input.name, email, password: input.password });
    await User.updateOne({ _id: created._id }, { $set: { role: 'admin', emailVerified: true } });
    output.result = 'created-admin';
    console.log(JSON.stringify(output, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

module.exports = { PROTECTED_DATABASES, parseArgs, assertTargetAllowed, validateAdminInput };

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  main().catch((error) => {
    console.error(`create-admin failed: ${error.message}`);
    process.exit(1);
  });
}
