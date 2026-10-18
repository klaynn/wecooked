const mongoose = require('mongoose');
const LegalAcceptance = require('./legal-acceptance.model');

// Mongoose 9 uses the MongoDB driver's ClientSession from mongoose.mongo.
// The driver binds a session to the MongoClient that created it, and rejects
// using it with another client. Mirror that check before any policy read or
// evidence write. An arbitrary object with inTransaction() is not a session.
function assertActiveTransactionSession(session) {
  const { ClientSession, MongoClient } = mongoose.mongo;
  let valid = false;
  try {
    const client = LegalAcceptance.db.getClient();
    valid = typeof ClientSession === 'function'
      && typeof MongoClient === 'function'
      && session instanceof ClientSession
      && client instanceof MongoClient
      && session.client === client
      && session.explicit === true
      && session.hasEnded === false
      && ClientSession.prototype.inTransaction.call(session) === true;
  } catch {
    // Missing connection or malformed session: never reach a persistence call.
  }
  if (!valid) throw new TypeError('Legal acceptance requires an active transaction session from its MongoDB connection.');
}

async function insertInTransaction(evidence, session) {
  assertActiveTransactionSession(session);
  const [created] = await LegalAcceptance.create([evidence], { session });
  return created;
}

module.exports = { assertActiveTransactionSession, insertInTransaction };
