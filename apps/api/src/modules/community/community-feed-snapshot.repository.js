const CommunityFeedSnapshot = require('./community-feed-snapshot.model');

function create({ viewerId, feedType, postIds, expiresAt }) {
  return CommunityFeedSnapshot.create({ viewerId, feedType, postIds, expiresAt });
}

function findByIdForViewer(id, viewerId, feedType) {
  return CommunityFeedSnapshot.findOne({ _id: id, viewerId, feedType });
}

// One live snapshot per viewer and feed: a fresh first page supersedes the old
// one, so refresh spam cannot accumulate rows. Uses the viewer/feed index.
function deleteForViewerFeed(viewerId, feedType) {
  return CommunityFeedSnapshot.deleteMany({ viewerId, feedType });
}

module.exports = { create, findByIdForViewer, deleteForViewerFeed };
