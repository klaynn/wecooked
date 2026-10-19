const mongoose = require('mongoose');
const Draft = require('./recipe-spice-draft.model');

const identity = (recipeId, id, actorId) => ({ _id: id, recipeId, createdBy: actorId });
function get(recipeId, id, actorId, session) {
  const query = Draft.findOne(identity(recipeId, id, actorId)).lean();
  return session ? query.session(session) : query;
}
function list(recipeId, actorId) {
  return Draft.find({ recipeId, createdBy: actorId }).sort({ updatedAt: -1, _id: -1 }).limit(50).lean();
}
async function create(data) { return (await Draft.create(data)).toObject(); }
function replace(recipeId, id, actorId, version, fields, session) {
  return Draft.findOneAndUpdate({ ...identity(recipeId, id, actorId), version, status: { $ne: 'published' } },
    { $set: fields, $inc: { version: 1 } },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }).lean();
}
async function transaction(work) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session), {
      readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary',
    });
  } finally { await session.endSession(); }
}
module.exports = { get, list, create, replace, transaction };
