import { api } from './apiClient.js';

export function listStaffNotifications({ limit = 30 } = {}) {
  return api.get('/staff/notifications', { query: { limit } });
}

export function markStaffNotificationRead(notificationId) {
  return api.patch(`/staff/notifications/${encodeURIComponent(notificationId)}/read`, { body: {} });
}

export function markAllStaffNotificationsRead() {
  return api.patch('/staff/notifications/read-all', { body: {} });
}
