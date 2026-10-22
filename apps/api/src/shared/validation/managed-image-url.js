const CLOUDINARY_HOST = 'res.cloudinary.com';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// True only for an image this API's own upload endpoint could have produced:
// https://res.cloudinary.com/<cloud>/image/upload/[v123/]<folder>/<opaque-id>[.ext]
// No credentials, port, query or fragment. The folder is the configured recipe
// folder, so avatar images and other Cloudinary accounts do not qualify.
function isManagedRecipeImageUrl(value, { cloudName, recipeFolder }) {
  if (typeof value !== 'string' || !cloudName || !recipeFolder) return false;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hostname !== CLOUDINARY_HOST) return false;
  if (url.username || url.password || url.port || url.search || url.hash) return false;
  const folder = recipeFolder.replace(/^\/+|\/+$/g, '');
  const pattern = new RegExp(
    `^/${escapeRegExp(cloudName)}/image/upload/(?:v\\d+/)?${escapeRegExp(folder)}/[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9]+)?$`
  );
  return pattern.test(url.pathname);
}

module.exports = { isManagedRecipeImageUrl };
