process.env.NODE_ENV = 'test';
process.env.PORT = '4043';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wecooked_test';
process.env.JWT_ACCESS_SECRET = 'test-suite-access-secret-at-least-32-chars-long';

const test = require('node:test');
const assert = require('node:assert/strict');

const { isManagedRecipeImageUrl } = require('../src/shared/validation/managed-image-url');
const envConfig = require('../src/config/env');
const recipeService = require('../src/modules/recipes/recipe.service');
const userService = require('../src/modules/users/user.service');

const cfg = { cloudName: 'democloud', recipeFolder: 'wecooked/recipes' };
const GOOD = 'https://res.cloudinary.com/democloud/image/upload/v1700000000/wecooked/recipes/3f2b8c1e-aaaa-bbbb-cccc-1234567890ab.webp';

test('accepts a URL the upload endpoint could have produced', () => {
  assert.equal(isManagedRecipeImageUrl(GOOD, cfg), true);
  assert.equal(isManagedRecipeImageUrl(GOOD.replace('v1700000000/', ''), cfg), true);
});

test('rejects other hosts, clouds, folders and decorated URLs', () => {
  for (const bad of [
    'https://example.com/a.webp',
    'https://res.cloudinary.com.evil.test/democloud/image/upload/wecooked/recipes/x.webp',
    'https://res.cloudinary.com/othercloud/image/upload/wecooked/recipes/x.webp',
    'https://res.cloudinary.com/democloud/image/upload/wecooked/avatars/x.webp',
    'https://res.cloudinary.com/democloud/image/upload/wecooked/recipes/../avatars/x.webp',
    'https://res.cloudinary.com/democloud/image/upload/wecooked/recipes/x.webp?track=1',
    'https://res.cloudinary.com/democloud/image/upload/wecooked/recipes/x.webp#f',
    'https://user:pw@res.cloudinary.com/democloud/image/upload/wecooked/recipes/x.webp',
    'https://res.cloudinary.com:444/democloud/image/upload/wecooked/recipes/x.webp',
    'http://res.cloudinary.com/democloud/image/upload/wecooked/recipes/x.webp',
    'https://res.cloudinary.com/democloud/image/fetch/https://evil.test/x.webp',
    'not a url',
  ]) assert.equal(isManagedRecipeImageUrl(bad, cfg), false, bad);
  assert.equal(isManagedRecipeImageUrl(GOOD, { cloudName: '', recipeFolder: 'wecooked/recipes' }), false);
});

const recipeRepository = require('../src/modules/recipes/recipe.repository');
const imageProvider = require('../src/modules/uploads/cloudinary-image.provider');

const RECIPE_ID = '507f1f77bcf86cd799439099';
const LEGACY = 'https://legacy.example.com/old.jpg';
const existing = (overrides = {}) => ({
  _id: RECIPE_ID, isActive: true, imageUrl: LEGACY, imageAssetId: null, ingredients: [], ...overrides,
});

test('production: draft and update reject external photos, allow managed and unchanged legacy URLs', async (t) => {
  t.mock.method(userService, 'runPrivilegedAuditTransaction', async ({ mutate }) => mutate({}));
  t.mock.method(envConfig, 'loadEnv', () => ({ nodeEnv: 'production', cloudinary: cfg }));
  t.mock.method(recipeRepository, 'findRawById', async () => existing());
  t.mock.method(recipeRepository, 'updateById', async (id, ops) => existing({ ...ops.$set }));
  t.mock.method(imageProvider, 'deleteByAssetId', async () => {});
  const blocked = (e) => e.code === 'IMAGE_URL_NOT_MANAGED' && e.statusCode === 400;

  await assert.rejects(
    () => recipeService.createDraft({ title: 'Adobo', imageUrl: 'https://example.com/a.webp' }, { actorId: null }),
    blocked
  );
  await assert.rejects(
    () => recipeService.updateRecipe(RECIPE_ID, { imageUrl: 'https://example.com/other.jpg' }),
    blocked
  );
  await recipeService.updateRecipe(RECIPE_ID, { imageUrl: LEGACY });
  await recipeService.updateRecipe(RECIPE_ID, { imageUrl: GOOD, imageAssetId: 'a1' });
});

test('non-production keeps accepting any public HTTPS photo URL', async (t) => {
  t.mock.method(userService, 'runPrivilegedAuditTransaction', async ({ mutate }) => mutate({}));
  t.mock.method(recipeRepository, 'findRawById', async () => existing());
  t.mock.method(recipeRepository, 'updateById', async (id, ops) => existing({ ...ops.$set }));
  t.mock.method(imageProvider, 'deleteByAssetId', async () => {});
  await recipeService.updateRecipe(RECIPE_ID, { imageUrl: 'https://example.com/other.jpg' });
});
