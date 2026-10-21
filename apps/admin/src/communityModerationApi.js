import { api } from './apiClient.js';

const base = '/admin/community';
const post = (id) => encodeURIComponent(id);

export function listModerationPosts({ status = 'reported', page = 1, limit = 20 } = {}) {
  return api.get(`${base}/posts`, { query: { status, page, limit } });
}

export function getModerationPost(postId) {
  return api.get(`${base}/posts/${post(postId)}`);
}

export function removePost(postId, reason) {
  return api.post(`${base}/posts/${post(postId)}/remove`, { body: { reason } });
}

export function restorePost(postId) {
  return api.post(`${base}/posts/${post(postId)}/restore`, { body: {} });
}

export function dismissReports(postId) {
  return api.post(`${base}/posts/${post(postId)}/dismiss-reports`, { body: {} });
}

export function removeComment(commentId, reason) {
  return api.post(`${base}/comments/${post(commentId)}/remove`, { body: { reason } });
}

export function restoreComment(commentId) {
  return api.post(`${base}/comments/${post(commentId)}/restore`, { body: {} });
}

export const REPORT_REASON_LABELS = Object.freeze({
  spam: 'Spam',
  harassment: 'Harassment',
  inappropriate: 'Inappropriate',
  misinformation: 'Misinformation',
  other: 'Other',
});

export const MODERATION_FILTERS = Object.freeze([
  ['reported', 'Reported'],
  ['all', 'All posts'],
  ['removed', 'Removed'],
]);
