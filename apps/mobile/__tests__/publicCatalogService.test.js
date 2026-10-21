// The guest service must be incapable of acting as a signed-in client: no
// bearer token, no refresh attempt, no write verbs, and no trust in payloads.

const mockAdapter = { getAccessToken: jest.fn(() => 'a-real-looking-access-token'), refreshAccessToken: jest.fn(async () => true) };

import { setAuthAdapter } from '../src/api/client';
import * as service from '../src/api/publicCatalogService';

const OID = '507f1f77bcf86cd799439011';

function respond(body, { status = 200 } = {}) {
  global.fetch = jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
}

const card = (over = {}) => ({
  id: OID, title: 'Chicken Adobo', description: 'd', region: null, category: 'dinner', difficulty: 'easy',
  prepTimeMinutes: 10, cookTimeMinutes: 30, servings: 4, dietaryTags: [], imageUrl: null, ratingSummary: null, ...over,
});

beforeEach(() => {
  mockAdapter.getAccessToken.mockClear();
  mockAdapter.refreshAccessToken.mockClear();
  setAuthAdapter(mockAdapter);
});

describe('guest requests are anonymous', () => {
  it('never sends an Authorization header even while a session token exists', async () => {
    respond({ success: true, data: { recipes: [card()], pagination: { total: 1, totalPages: 1 } } });
    await service.listRecipes({ search: 'adobo' });

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toContain('/public/recipes');
    expect(init.method).toBe('GET');
    expect(init.headers.Authorization).toBeUndefined();
    expect(mockAdapter.getAccessToken).not.toHaveBeenCalled();
  });

  it('does not try to refresh a session on 401 or 429', async () => {
    respond({ success: false, error: { code: 'AUTH_REQUIRED', message: 'no' } }, { status: 401 });
    await expect(service.getOverview()).rejects.toMatchObject({ status: 401 });
    expect(mockAdapter.refreshAccessToken).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    respond({ success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'slow' } }, { status: 429 });
    await expect(service.listRecipes()).rejects.toMatchObject({ isRateLimited: true });
  });

  it('only ever issues GET requests', async () => {
    respond({ success: true, data: { overview: { counts: {}, featured: [], newest: [] } } });
    await service.getOverview();
    respond({ success: true, data: { recipe: { ...card(), ingredients: [], instructions: [] } } });
    await service.getRecipe(OID);
    respond({ success: true, data: { substitutions: [], pagination: { total: 0, totalPages: 0 } } });
    await service.listSubstitutions({ sourceIngredientId: OID });
    for (const [, init] of global.fetch.mock.calls) expect(init.method).toBe('GET');
  });
});

describe('request shaping', () => {
  it('sends only the supported filters and the fixed page size', async () => {
    respond({ success: true, data: { recipes: [], pagination: { total: 0, totalPages: 0 } } });
    await service.listRecipes({ search: '  adobo  ', difficulty: 'easy', page: 3 });
    const url = new URL(global.fetch.mock.calls[0][0]);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      search: 'adobo', difficulty: 'easy', page: '3', limit: String(service.GUEST_PAGE_SIZE),
    });
  });

  it('never forwards a non-canonical ingredient id to the server', async () => {
    respond({ success: true, data: {} });
    const result = await service.listSubstitutions({ sourceIngredientId: 'r4' });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.substitutions).toEqual([]);
  });

  it('url-encodes the recipe id path segment', async () => {
    respond({ success: true, data: { recipe: { ...card(), ingredients: [], instructions: [] } } });
    await service.getRecipe('a/b?c');
    expect(global.fetch.mock.calls[0][0]).toContain('/public/recipes/a%2Fb%3Fc');
  });
});

describe('response handling', () => {
  it('reduces a card to the fields the screens render', () => {
    const parsed = service.parseCard({ ...card(), createdBy: 'leak', review: { status: 'x' }, cooking: {} });
    expect(Object.keys(parsed).sort()).toEqual([
      'category', 'cookTimeMinutes', 'description', 'dietaryTags', 'difficulty', 'id', 'imageUrl',
      'prepTimeMinutes', 'ratingSummary', 'region', 'servings', 'title',
    ]);
  });

  it('drops substitution ratios and unknown fields', () => {
    const parsed = service.parseSubstitution({
      id: 's1',
      sourceIngredient: { id: OID, name: 'Butter' },
      substituteIngredient: { id: OID, name: 'Oil' },
      ratio: { sourceAmount: 1, substituteAmount: 2 },
      contexts: ['baking', 4],
      notes: 'ok',
      isActive: true,
    });
    expect(parsed).toEqual({
      id: 's1', source: { id: OID, name: 'Butter' }, substitute: { id: OID, name: 'Oil' },
      contexts: ['baking'], notes: 'ok',
    });
  });

  it('fails as an ApiError, not a crash, on a malformed payload', async () => {
    respond({ success: true, data: { recipes: [{ nope: true }], pagination: { total: 1, totalPages: 1 } } });
    await expect(service.listRecipes()).rejects.toMatchObject({ code: 'PUBLIC_CATALOG_MALFORMED' });
    respond({ success: true, data: { overview: null } });
    await expect(service.getOverview()).rejects.toMatchObject({ code: 'PUBLIC_CATALOG_MALFORMED' });
  });

  it('reports a network failure as a network ApiError', async () => {
    global.fetch = jest.fn(async () => { throw new Error('offline'); });
    await expect(service.getOverview()).rejects.toMatchObject({ isNetworkError: true });
  });
});

describe('module surface', () => {
  it('exposes no write operation', () => {
    const writeNames = Object.keys(service).filter((name) => /^(create|update|delete|remove|save|add|post|patch|submit|toggle)/i.test(name));
    expect(writeNames).toEqual([]);
  });
});
