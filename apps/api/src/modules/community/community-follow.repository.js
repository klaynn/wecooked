const CommunityFollow = require('./community-follow.model');

async function createFollow(data, session, remaining) {
  if (!remaining) return CommunityFollow.create(data);
  const row = new CommunityFollow({ ...data, createdAt: new Date() });
  await row.validate();
  await CommunityFollow.collection.insertOne(row.toObject(), { session, timeoutMS: remaining() });
  return row;
}

function findPair(followerId, followedUserId, session, remaining) {
  const query = CommunityFollow.findOne({ followerId, followedUserId }).session(session);
  if (!session) return query;
  const timeoutMS = remaining ? remaining() : 1500;
  return query.setOptions({ maxTimeMS: timeoutMS, timeoutMS });
}

function findById(id, timeoutMS) {
  const query = CommunityFollow.findById(id);
  return timeoutMS ? query.setOptions({ maxTimeMS: timeoutMS, timeoutMS }) : query;
}

function deleteFollow(followerId, followedUserId) {
  return CommunityFollow.findOneAndDelete({ followerId, followedUserId });
}

async function findFollowedUserIds(followerId) {
  const rows = await CommunityFollow.find({ followerId }).select('followedUserId');
  return rows.map((row) => row.followedUserId);
}

async function findFollowedUserIdsAmong(followerId, followedUserIds) {
  if (followedUserIds.length === 0) return [];
  const rows = await CommunityFollow.find({
    followerId,
    followedUserId: { $in: followedUserIds },
  }).select('followedUserId');
  return rows.map((row) => row.followedUserId);
}

module.exports = {
  createFollow,
  findPair,
  findById,
  deleteFollow,
  findFollowedUserIds,
  findFollowedUserIdsAmong,
};
