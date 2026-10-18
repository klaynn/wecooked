export async function updateStaffName({ requestUpdate, refreshUser }, name) {
  await requestUpdate(name);
  return refreshUser();
}

export async function completeStaffPasswordChange(
  { requestChange, clearSession },
  { currentPassword, newPassword },
) {
  await requestChange(currentPassword, newPassword);
  // The REST success means all backend sessions are already revoked. Discard
  // local credentials synchronously so the next action requires fresh sign-in.
  clearSession();
}
