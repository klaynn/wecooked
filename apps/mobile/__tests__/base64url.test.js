import { toBase64Url, fromBase64Url } from '../src/utils/base64url';

// "buffer/" (trailing slash) resolves the npm package React Native bundles, not Node's built-in.
const deviceBuffer = require('buffer/').Buffer;

describe('base64url helper', () => {
  it('matches Node base64url for every length and for + / bytes', () => {
    for (let length = 0; length <= 40; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 251) % 256);
      expect(toBase64Url(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    }
    const edge = Uint8Array.from([0xfb, 0xff, 0xbf, 0xfe, 0xff]);
    expect(toBase64Url(edge)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('yields the 43-char credential shape the API requires for 32 bytes', () => {
    expect(toBase64Url(new Uint8Array(32).fill(255))).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('round-trips and decodes an unpadded JWT payload', () => {
    const payload = JSON.stringify({ sessionId: '0123456789abcdef01234567', note: '??>>~~' });
    const encoded = Buffer.from(payload).toString('base64url');
    expect(fromBase64Url(encoded).toString('utf8')).toBe(payload);
    const bytes = Uint8Array.from([1, 2, 250, 251, 252, 253]);
    expect(Uint8Array.from(fromBase64Url(toBase64Url(bytes)))).toEqual(bytes);
  });

  it('documents why the helper exists: the device Buffer rejects the base64url encoding', () => {
    expect(() => deviceBuffer.from([1, 2, 3]).toString('base64url')).toThrow(/Unknown encoding/);
  });
});
