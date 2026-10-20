export async function retryModeratorApplication({ apply, refresh }) {
  await apply();
  return refresh();
}
