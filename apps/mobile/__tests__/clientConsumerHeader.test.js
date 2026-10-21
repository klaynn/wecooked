import { api, setAuthAdapter } from '../src/api/client';

const originalFetch = global.fetch;
const response = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => ({ success: true, data }) });

afterEach(() => { global.fetch = originalFetch; });

// Staff accounts (moderator/admin) must see the published-only catalog on the
// phone; the server narrows the view when it sees this header.
it('marks every request as coming from the mobile consumer app', async () => {
  setAuthAdapter({ getAccessToken: () => 'access-token', refreshAccessToken: async () => false });
  global.fetch = jest.fn(async () => response(200, { recipes: [] }));
  await api.get('/recipes');
  await api.post('/favorites/abc', { body: {} });
  for (const call of global.fetch.mock.calls) {
    expect(call[1].headers['X-WeCooked-Client']).toBe('mobile');
  }
});

it('also marks signed-out requests', async () => {
  setAuthAdapter({ getAccessToken: () => null, refreshAccessToken: async () => false });
  global.fetch = jest.fn(async () => response(200, {}));
  await api.get('/public/recipes', { auth: false });
  expect(global.fetch.mock.calls[0][1].headers['X-WeCooked-Client']).toBe('mobile');
});
