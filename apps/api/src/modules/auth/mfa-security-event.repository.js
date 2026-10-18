'use strict';

const Event = require('./mfa-security-event.model');

function createRepository(model = Event) {
  return {
    async appendEvent(data, { session }) {
      if (!session || typeof session.inTransaction !== 'function' || session.inTransaction() !== true) {
        throw new TypeError('MFA security events require an active transaction.');
      }
      if (!data._id || !data.createdAt) throw new TypeError('MFA event identity and timestamp must be preallocated.');
      const [created] = await model.create([data], { session });
      return created;
    },
  };
}

// Deliberately append-only at the application layer. No read/update/delete or
// STAFF-AUDIT1 dependency. Operational access is separately authorized.
module.exports = { createRepository, ...createRepository() };
